/**
 * Ephemeral notifications — a tiny framework-agnostic store so any surface can
 * confirm an action without prop-drilling a callback down to it. Components
 * subscribe via <Toaster/>; anything (even non-React modules) can `toast(...)`.
 */
export type ToastTone = 'info' | 'ok' | 'warn'
export type Toast = { id: number; text: string; tone: ToastTone; accent?: string }

type Listener = (toasts: Toast[]) => void

let toasts: Toast[] = []
const listeners = new Set<Listener>()
let seq = 0

const emit = () => {
  for (const l of listeners) l(toasts)
}

export function toast(text: string, opts: { tone?: ToastTone; accent?: string; ttl?: number } = {}) {
  const id = ++seq
  toasts = [...toasts, { id, text, tone: opts.tone ?? 'info', accent: opts.accent }]
  // Cap the stack so a burst never buries the console.
  if (toasts.length > 4) toasts = toasts.slice(-4)
  emit()
  setTimeout(() => dismiss(id), opts.ttl ?? 3200)
  return id
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

export function subscribe(listener: Listener) {
  listeners.add(listener)
  listener(toasts)
  return () => {
    listeners.delete(listener)
  }
}

export function getToasts() {
  return toasts
}
