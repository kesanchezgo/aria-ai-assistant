import { useSyncExternalStore } from 'react'

/**
 * Proactive log — KIVA's stream of unbidden observations.
 *
 * The AmbientMurmur surfaces one thought at a time and lets it go; but a copilot
 * that forgets what it noticed isn't much of a mind. This tiny external store
 * keeps the running record: every observation KIVA has raised this session, when,
 * and whether you acted on it.
 */

export type Murmur = { id: string; text: string; seed?: string }

/** The pool KIVA draws from when the console sits idle. */
export const MURMURS: Murmur[] = [
  { id: 'threads', text: 'Tienes 3 hilos sin cerrar de esta semana. ¿Te preparo un resumen?', seed: 'Resume los hilos que dejé abiertos esta semana.' },
  { id: 'decision', text: 'Detecté una decisión sin sellar en el grafo causal.', seed: '¿Qué decisión quedó sin sellar y por qué importa?' },
  { id: 'interview', text: 'Podría repasar contigo la entrevista antes de que llegue.', seed: 'Prepárame para la entrevista: hazme preguntas difíciles.' },
  { id: 'pattern', text: 'Hay un patrón nuevo en tus notas de reunión. ¿Lo exploramos?', seed: '¿Qué patrón viste en mis últimas reuniones?' },
  { id: 'english', text: 'Tu inglés mejoró esta semana. ¿Practicamos un registro formal?', seed: 'Practiquemos inglés formal — corrígeme sobre la marcha.' },
  { id: 'resume', text: 'Guardo contexto de nuestra última sesión, listo cuando quieras.', seed: 'Retoma el hilo de nuestra última sesión.' },
]

export type LogEntry = {
  key: string // unique per surfacing (id + timestamp)
  murmur: Murmur
  at: number // epoch ms
  acted: boolean // did the operator turn it into a query?
}

const STORE_KEY = 'kiva-proactive-log'

/** Load a persisted log so KIVA remembers what it flagged across sessions. */
function load(): LogEntry[] {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as LogEntry[]
    if (!Array.isArray(parsed)) return []
    // Keep only well-formed entries (schema may drift between builds).
    return parsed.filter((e) => e && e.key && e.murmur && typeof e.at === 'number').slice(0, 40)
  } catch {
    return []
  }
}

let log: LogEntry[] = load()
const listeners = new Set<() => void>()
const persist = () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(log))
  } catch {
    /* storage unavailable */
  }
}
const emit = () => {
  persist()
  listeners.forEach((l) => l())
}

/** Record that KIVA surfaced an observation. Returns the entry key. */
export function recordMurmur(m: Murmur): string {
  const key = `${m.id}-${Date.now()}`
  log = [{ key, murmur: m, at: Date.now(), acted: false }, ...log].slice(0, 40)
  emit()
  return key
}

/** Mark a logged observation as acted on (seeded into the composer). */
export function markActed(key: string) {
  let changed = false
  log = log.map((e) => {
    if (e.key === key && !e.acted) {
      changed = true
      return { ...e, acted: true }
    }
    return e
  })
  if (changed) emit()
}

export function clearProactiveLog() {
  if (log.length === 0) return
  log = []
  emit()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  // El log se comparte entre ventanas (consola ↔ HUD overlay, mismo origen):
  // un StorageEvent de otra ventana re-sincroniza el snapshot para que el
  // badge del radar del HUD cuente pendientes REALES.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORE_KEY || event.key === null) {
      log = load()
      listeners.forEach((l) => l())
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

const EMPTY: LogEntry[] = []
function snapshot() {
  return log
}
function serverSnapshot() {
  return EMPTY
}

/** Subscribe a component to the proactive log. */
export function useProactiveLog(): LogEntry[] {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot)
}


/**
 * Real-state murmur composition — KIVA observes what's actually true about
 * the system, not fabricated demo data. Each observation derives from the
 * runtime state the console already tracks.
 */
export type RealState = {
  hasLastConversation: boolean
  lastConversationTitle?: string
  operatorLabel: string
  apiConnection: 'online' | 'connecting' | 'offline'
  backendSessionId: string
  proactiveCount: number
}

export function composeMurmurs(state: RealState): Murmur[] {
  const murmurs: Murmur[] = []
  if (state.hasLastConversation && state.lastConversationTitle) {
    murmurs.push({
      id: 'resume',
      text: `Guardo contexto de «${state.lastConversationTitle}». ¿Retomamos donde lo dejamos?`,
      seed: `Retoma el hilo de «${state.lastConversationTitle}».`,
    })
  }
  if (state.apiConnection === 'online') {
    murmurs.push({
      id: 'link',
      text: 'El enlace con el backend está nominal. Todo operativo.',
    })
  }
  if (state.operatorLabel === 'owner') {
    murmurs.push({
      id: 'owner',
      text: 'Tienes acceso total al sistema — memoria, grafo causal y configuración.',
    })
  }
  if (state.proactiveCount > 0) {
    murmurs.push({
      id: 'pending',
      text: `Tienes ${state.proactiveCount} observación${state.proactiveCount > 1 ? 'es' : ''} sin accionar. Ábrelas cuando quieras.`,
    })
  }
  murmurs.push({
    id: 'present',
    text: 'Estoy aquí cuando me necesites. Piensa en voz alta conmigo.',
  })
  return murmurs
}
