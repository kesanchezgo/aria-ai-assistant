# -*- coding: utf-8 -*-
# A4 wiring: operador en la clave del historial + clear en nueva sesión/reset.
import io

# ── useWorkspaceSessions: NUEVA LÍNEA DE TIEMPO vacía el L0 del proveedor ──
p = 'src/app/hooks/useWorkspaceSessions.ts'
s = io.open(p, encoding='utf-8').read()
old = "import { toast } from '../../lib/toast'"
if old not in s:
    # localizar import ancla
    anchor = None
    for candidate in ["import { toast", "from '../../lib/"]:
        if candidate in s:
            anchor = candidate
            break
    assert anchor, 'workspace import anchor'
idx = s.index("from '../../lib/toast'") if "from '../../lib/toast'" in s else None
if "clearChatHistory" not in s:
    old_imp = "import { toast } from '../../lib/toast'"
    assert old_imp in s, 'ws toast import'
    s = s.replace(old_imp, "import { toast } from '../../lib/toast'\nimport { clearChatHistory } from '../../lib/chatProvider'", 1)

old = """    const current = paramsRef.current
    toast('Nueva línea de tiempo', { tone: 'ok' })
    const client = current.apiClientRef.current
    const sessionId = current.sessionIdRef.current
    if (!client || !sessionId) {
      // sin backend: L0/L1 locales también se limpian — el contrato de
      // 'Nueva línea de tiempo' no queda a medias
      current.setMessages([])
      void clearTaskContext({ operatorId: current.operatorLabel })
      current.setApiStatusText('Nueva sesión local lista · L1 limpiado')
      return
    }"""
new = """    const current = paramsRef.current
    toast('Nueva línea de tiempo', { tone: 'ok' })
    // El L0 que el proveedor ve también se vacía (revisión A4): sin esto,
    // los últimos 24 turnos crudos del operador viajaban como contexto del
    // nuevo turno aunque la UI mostrara una línea de tiempo limpia.
    clearChatHistory({ operator: current.operatorLabel })
    const client = current.apiClientRef.current
    const sessionId = current.sessionIdRef.current
    if (!client || !sessionId) {
      // sin backend: L0/L1 locales también se limpian — el contrato de
      // 'Nueva línea de tiempo' no queda a medias
      current.setMessages([])
      void clearTaskContext({ operatorId: current.operatorLabel })
      current.setApiStatusText('Nueva sesión local lista · L1 limpiado')
      return
    }"""
assert old in s, 'handleNewSession'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('workspace sessions ok')

# ── MainWindow: autoridad del operador en el historial (arranque + transiciones) ──
p = 'src/app/components/MainWindow.tsx'
s = io.open(p, encoding='utf-8').read()
old = "import { configureProactiveTenant } from '../../lib/proactive'"
assert old in s, 'mw proactive import'
s = s.replace(old, old + "\nimport { configureChatHistoryOperator } from '../../lib/chatProvider'")

# en applyConfirmedOperator
old = """    setOperatorLabel(confirmed)
    setCapture(null)
    // El log proactivo también es por-tenant: los murmullos y recordatorios
    // del planner del operador saliente no cruzan al nuevo.
    configureProactiveTenant(confirmed)"""
new = """    setOperatorLabel(confirmed)
    setCapture(null)
    // El log proactivo también es por-tenant: los murmullos y recordatorios
    // del planner del operador saliente no cruzan al nuevo.
    configureProactiveTenant(confirmed)
    // El historial L0 del proveedor también es por-operador (revisión A4).
    configureChatHistoryOperator(confirmed)"""
assert old in s, 'applyConfirmed operator history'
s = s.replace(old, new)

# arranque: los dos puntos donde operatorLabel se carga del runtime de main
old = """      setOperatorLabel(runtime.memory.active_operator)
      configureProactiveTenant(runtime.memory.active_operator)"""
new = """      setOperatorLabel(runtime.memory.active_operator)
      configureProactiveTenant(runtime.memory.active_operator)
      configureChatHistoryOperator(runtime.memory.active_operator)"""
assert old in s, 'boot 1 history'
s = s.replace(old, new)

old = """      setOperatorLabel(backend.runtime.memory.active_operator)
      configureProactiveTenant(backend.runtime.memory.active_operator)"""
new = """      setOperatorLabel(backend.runtime.memory.active_operator)
      configureProactiveTenant(backend.runtime.memory.active_operator)
      configureChatHistoryOperator(backend.runtime.memory.active_operator)"""
assert old in s, 'boot 2 history'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('MainWindow history operator ok')

# ── SettingsPanel: factory reset vacía TODO el historial L0 ──
p = 'src/app/components/SettingsPanel.tsx'
s = io.open(p, encoding='utf-8').read()
old = """    setMemoryResetState('resetting')
    setMemoryResetMessage('Borrando memoria y verificando índices...')
    const result = await window.ariaDesktop.memoryFactoryReset({ confirmed: true })"""
new = """    setMemoryResetState('resetting')
    setMemoryResetMessage('Borrando memoria y verificando índices...')
    // El reset de fábrica también vacía el L0 del proveedor para TODOS los
    // operadores y claves legadas (revisión A4).
    clearChatHistory()
    const result = await window.ariaDesktop.memoryFactoryReset({ confirmed: true })"""
assert old in s, 'factory reset'
s = s.replace(old, new)
if "clearChatHistory" in s and "from '../../lib/chatProvider'" not in s:
    anchor = "import { ConsentDialog } from './ConsentDialog'"
    assert anchor in s, 'sp import'
    s = s.replace(anchor, anchor + "\nimport { clearChatHistory } from '../../lib/chatProvider'", 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('SettingsPanel reset clear ok')
