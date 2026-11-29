/**
 * Verificación real del propietario (auditoría FASE 1.1 + revisión A2).
 * El dueño define un PIN la primera vez; la credencial vive como hash
 * PBKDF2-SHA512 salado en userData (nunca el PIN en claro; nunca en
 * appsettings). La elevación a OWNER pasa SIEMPRE por aquí, salvo el bypass
 * exclusivo del acceptance (KIVA_ACCEPTANCE=1 y no empaquetado).
 *
 * Todo el hashing es pbkdf2 ASÍNCRONO y el IO es fs/promises con mode 0o600:
 * una verificación de 210k iteraciones sincrónica congelaría el main process
 * de Electron en pleno turno. Módulo libre de Electron: el path de la
 * credencial lo inyecta main (app.getPath('userData') o el sandbox).
 */
import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { promisify } from 'node:util'

const pbkdf2Async = promisify(pbkdf2) as (
  password: string | Buffer,
  salt: string | Buffer,
  iterations: number,
  keylen: number,
  digest: string,
) => Promise<Buffer>

export interface OwnerCredential {
  v: 1
  saltHex: string
  hashHex: string
  iterations: number
  createdAt: string
}

export const PBKDF2_ITERATIONS = 210_000
export const PIN_MIN_LENGTH = 4
export const PIN_MAX_LENGTH = 64

/** Normalización ÚNICA del PIN: el mismo recorte en validar, crear y
 *  verificar — jamás recortar al crear y dejar sin recortar al verificar
 *  (desajuste reproducido por la revisión: ' 4242 ' fallaba el verify). */
function normalizePin(pin: string): string {
  return typeof pin === 'string' ? pin.trim() : ''
}

export function validatePin(pin: string): { ok: boolean; error?: string } {
  const normalized = normalizePin(pin)
  if (normalized.length < PIN_MIN_LENGTH) {
    return { ok: false, error: `El PIN del dueño necesita al menos ${PIN_MIN_LENGTH} caracteres.` }
  }
  if (normalized.length > PIN_MAX_LENGTH) {
    return { ok: false, error: `El PIN del dueño no puede superar ${PIN_MAX_LENGTH} caracteres.` }
  }
  return { ok: true }
}

export async function hashPin(pin: string, saltHex: string, iterations: number = PBKDF2_ITERATIONS): Promise<string> {
  const derived = await pbkdf2Async(normalizePin(pin), Buffer.from(saltHex, 'hex'), iterations, 32, 'sha512')
  return derived.toString('hex')
}

export async function createCredential(pin: string): Promise<OwnerCredential> {
  const saltHex = randomBytes(16).toString('hex')
  return {
    v: 1,
    saltHex,
    hashHex: await hashPin(pin, saltHex),
    iterations: PBKDF2_ITERATIONS,
    createdAt: new Date().toISOString(),
  }
}

export async function verifyPin(credential: OwnerCredential, pin: string): Promise<boolean> {
  const candidate = Buffer.from(await hashPin(pin, credential.saltHex, credential.iterations), 'hex')
  const stored = Buffer.from(credential.hashHex, 'hex')
  if (candidate.length !== stored.length) return false
  return timingSafeEqual(candidate, stored)
}

export function credentialPath(userDataDir: string): string {
  // userData puede venir del sandbox de acceptance (KIVA_USER_DATA_DIR): la
  // credencial del dueño vive y muere con el perfil de ese run.
  return `${userDataDir}/owner-credential.json`
}

export async function loadCredential(userDataDir: string): Promise<OwnerCredential | null> {
  const path = credentialPath(userDataDir)
  if (!existsSync(path)) return null
  try {
    const raw = JSON.parse(await readFile(path, 'utf-8')) as OwnerCredential
    if (raw?.v !== 1 || typeof raw.saltHex !== 'string' || typeof raw.hashHex !== 'string') return null
    return raw
  } catch {
    return null
  }
}

/** Escritura atómica (tmp+rename) con permisos de dueño únicamente (0o600). */
async function saveCredential(userDataDir: string, credential: OwnerCredential): Promise<void> {
  const path = credentialPath(userDataDir)
  const tmpPath = `${path}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(credential, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 })
  await rename(tmpPath, path)
}

export async function ensureCredential(userDataDir: string, pin: string): Promise<{ ok: boolean; error?: string }> {
  const check = validatePin(pin)
  if (!check.ok) return { ok: false, error: check.error }
  try {
    const path = credentialPath(userDataDir)
    const dir = dirname(path)
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true })
    }
    await saveCredential(userDataDir, await createCredential(pin))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// ── Máquina de decisión de operador (pura, testeada) ────────────────────────
// La política de elevación/abandono de OWNER vive aquí como función pura; los
// handlers de main SOLO ejecutan la decisión (hash, escritura atómica,
// broadcast). Revisión PASO 0: el estado intermedio (credencial no definida,
// sesión no-owner) jamás ofrece una vía para quedarse con la sesión owner.

export interface OwnerAuthState {
  currentOperator: string
  /** La credencial EXISTE en disco (loadCredential !== null). */
  credentialConfigured: boolean
  /** Bypass exclusivo del acceptance (KIVA_ACCEPTANCE=1 y no empaquetado). */
  acceptanceSandbox: boolean
}

export type OperatorDecision =
  | { kind: 'commit'; operator: string }
  /** Pedir verificación del PIN al dueño (sin ofrecer setup). */
  | { kind: 'need-verify' }
  /** Pedir DEFINIR el PIN antes de continuar (solo saliendo de owner). */
  | { kind: 'need-setup'; pendingOperator: string }
  | { kind: 'reject'; error: string }

/** Decisión para aria:set-operator(target). */
export function decideSetOperator(state: OwnerAuthState, target: string): OperatorDecision {
  const targetOperator = (target || '').trim() || 'owner'
  if (targetOperator === state.currentOperator) {
    return { kind: 'commit', operator: state.currentOperator }
  }
  if (state.acceptanceSandbox) {
    return { kind: 'commit', operator: targetOperator }
  }
  if (targetOperator === 'owner') {
    // Sin credencial en disco jamás se ofrece setup desde una sesión no
    // owner (secuestro): la elevación exige verificación de un PIN que
    // necesariamente existe.
    if (!state.credentialConfigured) {
      return {
        kind: 'reject',
        error: 'No hay PIN de dueño configurado; el dueño real debe definirlo desde su sesión OWNER.',
      }
    }
    return { kind: 'need-verify' }
  }
  // Salir de owner: el dueño NO abandona la sesión sin credencial — si lo
  // hiciera, un secundario podría quedarse el equipo y el dueño real quedaría
  // sin forma de volver (no habría PIN contra el que verificar).
  if (state.currentOperator === 'owner' && !state.credentialConfigured) {
    return { kind: 'need-setup', pendingOperator: targetOperator }
  }
  return { kind: 'commit', operator: targetOperator }
}

export type VerifyDecision =
  | { kind: 'commit'; operator: string }
  | { kind: 'create-pin' }
  | { kind: 'need-setup' }
  | { kind: 'reject'; error: string; retryable?: boolean }

/** Decisión para aria:owner-verify({ pin, setup }). pinVerified ya computado
 *  por el llamador (hash timing-safe); aquí solo vive la POLÍTICA. */
export function decideOwnerVerify(
  state: OwnerAuthState,
  payload: { setup?: boolean; pinVerified?: boolean },
): VerifyDecision {
  if (payload.setup === true) {
    // Definir el PIN exige sesión OWNER vigente: un secundario jamás crea la
    // credencial del dueño (secuestro de cuenta, revisión A2).
    if (state.currentOperator !== 'owner') {
      return { kind: 'reject', error: 'Definir el PIN del dueño exige la sesión OWNER vigente.' }
    }
    if (state.credentialConfigured) {
      return { kind: 'reject', error: 'Ya existe un PIN de dueño; verifícalo en lugar de definir uno nuevo.' }
    }
    return { kind: 'create-pin' }
  }
  if (!state.credentialConfigured) {
    // Sin credencial y sin setup: si la sesión es owner, el flujo correcto es
    // DEFINIR (need-setup); si no lo es, elevación imposible por diseño.
    if (state.currentOperator === 'owner') return { kind: 'need-setup' }
    return { kind: 'reject', error: 'No hay PIN de dueño configurado; el dueño real debe definirlo desde su sesión OWNER.' }
  }
  if (!payload.pinVerified) {
    return { kind: 'reject', error: 'PIN del dueño incorrecto.', retryable: true }
  }
  return { kind: 'commit', operator: 'owner' }
}

/** Lectura ASÍNCRONA real de la existencia de credencial: la forma síncrona
 *  `loadCredential(dir) !== null` comparaba una Promise contra null y devolvía
 *  true al 100% (deadlock del dueño reproducido por la revisión PASO 0). */
export async function hasCredential(userDataDir: string): Promise<boolean> {
  return (await loadCredential(userDataDir)) !== null
}
