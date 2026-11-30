# -*- coding: utf-8 -*-
# PASO 0.1 (main): configured async, handlers vía la máquina pura, owner-set-pin.
import io

p = 'electron/main/index.ts'
s = io.open(p, encoding='utf-8').read()

# import de la máquina
old = "import { ensureCredential, loadCredential, verifyPin } from './ownerAuth'"
new = "import { decideOwnerVerify, decideSetOperator, ensureCredential, loadCredential, validatePin, verifyPin } from './ownerAuth'"
assert old in s, 'ownerAuth import'
s = s.replace(old, new)

# configured ASYNC (el bug crítico: Promise !== null era siempre true)
old = "  const ownerCredentialConfigured = () => loadCredential(activeUserDataDir()) !== null"
new = """  // ASÍNCRONO y con await SIEMPRE: la forma síncrona comparaba una Promise
  // contra null y devolvía configured:true al 100% — el dueño salía de owner
  // sin PIN y quedaba bloqueado para siempre (deadlock reproducido PASO 0).
  const ownerCredentialConfigured = async (): Promise<boolean> =>
    (await loadCredential(activeUserDataDir())) !== null"""
assert old in s, 'configured async'
s = s.replace(old, new)

# owner-auth-status: async + await
old = """  ipcMain.handle('aria:owner-auth-status', (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    return { ok: true, configured: ownerCredentialConfigured() }
  })"""
new = """  ipcMain.handle('aria:owner-auth-status', async (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    return { ok: true, configured: await ownerCredentialConfigured() }
  })"""
assert old in s, 'auth status'
s = s.replace(old, new)

# owner-verify: política vía decideOwnerVerify
old = """    const pin = typeof payload?.pin === 'string' ? payload.pin : ''
    const userDataDir = activeUserDataDir()
    const credential = await loadCredential(userDataDir)

    if (payload?.setup === true) {
      // BRECHA DE SECUESTRO (revisión A2): un operador secundario NO puede
      // definir el PIN del dueño. La definición exige sesión OWNER vigante;
      // si la sesión no es owner y no hay credencial, la elevación es
      // imposible por diseño (el dueño real define su PIN estando en owner).
      if (currentOperator !== 'owner') {
        return { ok: false, error: 'Definir el PIN del dueño exige la sesión OWNER vigante.' }
      }
      if (credential) {
        return { ok: false, error: 'Ya existe un PIN de dueño; verifícalo en lugar de definir uno nuevo.' }
      }
      const created = await ensureCredential(userDataDir, pin)
      if (!created.ok) {
        return { ok: false, error: created.error }
      }
      ownerPinFailures = 0
      return commitOperator('owner')
    }

    if (!credential) {
      return { ok: false, error: 'No hay PIN de dueño configurado; define uno primero.', needsSetup: true }
    }
    if (!(await verifyPin(credential, pin))) {
      // Fricción creciente por intentos fallidos (análogo server-side del
      // rate limit): 0.5s por fallo acumulado, techo 5s.
      ownerPinFailures += 1
      const delay = Math.min(5_000, 400 * ownerPinFailures)
      await new Promise((r) => setTimeout(r, delay))
      return { ok: false, error: 'PIN del dueño incorrecto.' }
    }
    ownerPinFailures = 0
    return commitOperator('owner')
  })"""
new = """    const pin = typeof payload?.pin === 'string' ? payload.pin : ''
    const userDataDir = activeUserDataDir()
    const credential = await loadCredential(userDataDir)
    const state = {
      currentOperator,
      credentialConfigured: credential !== null,
      acceptanceSandbox: process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged,
    }
    // POLÍTICA pura (testeada): el handler solo ejecuta la decisión.
    let pinVerified = false
    if (credential && payload?.setup !== true) {
      pinVerified = await verifyPin(credential, pin)
    }
    const decision = decideOwnerVerify(state, { setup: payload?.setup === true, pinVerified })

    if (decision.kind === 'create-pin') {
      const created = await ensureCredential(userDataDir, pin)
      if (!created.ok) {
        return { ok: false, error: created.error }
      }
      ownerPinFailures = 0
      return commitOperator('owner')
    }
    if (decision.kind === 'reject') {
      if (decision.retryable) {
        // Fricción creciente por intentos fallidos: 0.4s por fallo, techo 5s.
        ownerPinFailures += 1
        const delay = Math.min(5_000, 400 * ownerPinFailures)
        await new Promise((r) => setTimeout(r, delay))
      }
      return { ok: false, error: decision.error, needsSetup: decision.kind === 'need-setup' ? undefined : undefined }
    }
    if (decision.kind === 'need-setup') {
      return { ok: false, error: 'No hay PIN de dueño configurado; define uno primero.', needsSetup: true }
    }
    ownerPinFailures = 0
    return commitOperator(decision.operator)
  })

  ipcMain.handle('aria:owner-set-pin', async (event, payload: { currentPin?: string; newPin?: string }) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    // Definir/rotar el PIN solo desde la sesión OWNER (Settings › MEMORY).
    if (currentOperator !== 'owner' && !(process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged)) {
      return { ok: false, error: 'El PIN del dueño se gestiona solo desde la sesión OWNER.' }
    }
    const newPin = typeof payload?.newPin === 'string' ? payload.newPin : ''
    const check = validatePin(newPin)
    if (!check.ok) return { ok: false, error: check.error }
    const userDataDir = activeUserDataDir()
    const credential = await loadCredential(userDataDir)
    if (credential) {
      // Rotación: el PIN VIGENTE se verifica antes de reemplazar el hash.
      const currentPin = typeof payload?.currentPin === 'string' ? payload.currentPin : ''
      if (!(await verifyPin(credential, currentPin))) {
        ownerPinFailures += 1
        return { ok: false, error: 'El PIN actual no coincide.' }
      }
    }
    const created = await ensureCredential(userDataDir, newPin)
    if (!created.ok) return { ok: false, error: created.error }
    ownerPinFailures = 0
    return { ok: true }
  })"""
assert old in s, 'owner-verify rewire'
s = s.replace(old, new)

# set-operator: política vía decideSetOperator
old = """    const acceptanceSandbox = process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged
    if (nextOperator === 'owner') {
      // Elevación a OWNER: el bypass EXCLUSIVO es el sandbox desatendido del
      // acceptance. Fuera de él, la verificación es real (PIN del dueño con
      // hash PBKDF2 en userData) — el botón "Soy el dueño" que cualquier
      // operador podía pulsar NO es verificación y se eliminó.
      if (acceptanceSandbox) {
        return commitOperator(nextOperator)
      }
      if (!ownerCredentialConfigured()) {
        // Sin credencial en disco jamás se ofrece setup desde una sesión no
        // owner (secuestro, revisión A2): la elevación es imposible por diseño.
        return {
          ok: false,
          needsOwnerAuth: true,
          setup: false,
          error: 'No hay PIN de dueño configurado; el dueño real debe definirlo desde su sesión OWNER.',
        }
      }
      return { ok: false, needsOwnerAuth: true, setup: false, error: 'Verificación del dueño requerida.' }
    }
    if (currentOperator === 'owner' && !acceptanceSandbox && !ownerCredentialConfigured()) {
      // El dueño NO abandona la sesión OWNER sin credencial: si la abandona,
      // un secundario podría quedarse el equipo y el dueño real quedaría
      // fuera (no habría forma de verificar). Define el PIN primero.
      return {
        ok: false,
        needsOwnerSetup: true,
        error: 'Define tu PIN de dueño antes de abandonar la sesión OWNER.',
      }
    }
    return commitOperator(nextOperator)
  })"""
new = """    const decision = decideSetOperator(
      {
        currentOperator,
        credentialConfigured: await ownerCredentialConfigured(),
        acceptanceSandbox: process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged,
      },
      nextOperator,
    )
    if (decision.kind === 'commit') {
      return commitOperator(decision.operator)
    }
    if (decision.kind === 'need-verify') {
      return { ok: false, needsOwnerAuth: true, setup: false, error: 'Verificación del dueño requerida.' }
    }
    if (decision.kind === 'need-setup') {
      return {
        ok: false,
        needsOwnerSetup: true,
        error: 'Define tu PIN de dueño antes de abandonar la sesión OWNER.',
      }
    }
    return { ok: false, error: decision.error }
  })"""
assert old in s, 'set-operator rewire'
s = s.replace(old, new)

# PASO 0.3: eliminar la reasignación duplicada en el prewarm
old = """      const { settings } = await loadSettings()
      // Boot: currentOperator se inicializa UNA VEZ desde appsettings; a
      // partir de aquí la autoridad es de sesión (aria:set-operator) y
      // buildRuntimeConfig solo la reporta.
      currentOperator = settings?.Memory?.ActiveOperator?.trim() || 'owner'
      const runtime = buildRuntimeConfig(settings)"""
new = """      const { settings } = await loadSettings()
      // La hidratación de currentOperator ocurre ANTES de este prewarm (en
      // whenReady, revisión PASO 0): aquí ya no se reasigna — un prewarm
      // lento jamás pisa un cambio de operador confirmado.
      const runtime = buildRuntimeConfig(settings)"""
assert old in s, 'prewarm dedup'
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('PASO 0.1 main ok')
