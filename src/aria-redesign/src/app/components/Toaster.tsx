import { useSyncExternalStore } from 'react'
import { dismiss, getToasts, subscribe, type Toast, type ToastTone } from '../../lib/toast'

const TONE: Record<ToastTone, string> = {
  info: 'var(--color-sky-core)',
  ok: 'var(--color-emerald-ok)',
  warn: 'var(--color-amber-tac)',
}

/** Bespoke tone glyphs — no icon library. */
function ToneGlyph({ tone }: { tone: ToastTone }) {
  const p = { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  if (tone === 'ok') return (<svg {...p}><circle cx="12" cy="12" r="9" strokeOpacity="0.4" /><path d="M8 12.5l2.5 2.5L16 9" /></svg>)
  if (tone === 'warn') return (<svg {...p}><path d="M12 4l8.5 15h-17L12 4Z" strokeOpacity="0.5" /><path d="M12 10v4M12 17h.01" /></svg>)
  // info — a settled spark
  return (<svg {...p}><path d="M12 5l1.6 4.4L18 11l-4.4 1.6L12 17l-1.6-4.4L6 11l4.4-1.6L12 5Z" /></svg>)
}

function Row({ t }: { t: Toast }) {
  const color = t.accent ?? TONE[t.tone]
  return (
    <div
      role="status"
      className="pointer-events-auto flex items-center gap-2.5 rounded-xl border bg-surface/85 py-2 pr-2.5 pl-3 shadow-e2 backdrop-blur-2xl"
      style={{
        borderColor: `color-mix(in srgb, ${color} 27%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 9%, transparent), 0 18px 50px -16px var(--shadow-drop)`,
        animation: 'rise-in 260ms cubic-bezier(0.22,1,0.36,1) both',
      }}
    >
      <span className="shrink-0" style={{ color }}>
        <ToneGlyph tone={t.tone} />
      </span>
      <span className="font-mono text-[11px] leading-snug tracking-[0.04em] text-ink-100">{t.text}</span>
      <button
        onClick={() => dismiss(t.id)}
        aria-label="Descartar"
        className="ml-1 flex size-5 shrink-0 items-center justify-center rounded text-ink-600 transition-colors hover:text-ink-100"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  )
}

/** Fixed stack just under the status bar — newest on top, self-dismissing. */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribe, getToasts, getToasts)
  if (toasts.length === 0) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-11 z-[70] flex flex-col items-center gap-2 px-4">
      {[...toasts].reverse().map((t) => (
        <Row key={t.id} t={t} />
      ))}
    </div>
  )
}
