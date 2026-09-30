import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { sourceListenCta } from '../lib/kiva'

/**
 * ListenControl — one intelligent listen affordance (the JARVIS move).
 *
 * The old model made you set a source *and then* press listen — two steps, two
 * mental models. This collapses to one: KIVA already knows what to listen to
 * (the lens sets a smart default), so the primary button just *does it*. The
 * source is a quiet override behind a caret, revealed only if you disagree.
 *
 * Source is a single 3-way choice — La sala / Tu voz / Ambas — never a pair of
 * independent switches, so there's no confusing "both off" dead state.
 */
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function RoomIcon() {
  return (<svg width="14" height="14" viewBox="0 0 24 24" {...S}><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18.5 6.5a8 8 0 0 1 0 11" /></svg>)
}
function VoiceIcon() {
  return (<svg width="14" height="14" viewBox="0 0 24 24" {...S}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" /></svg>)
}
function BothIcon() {
  return (<svg width="14" height="14" viewBox="0 0 24 24" {...S}><path d="M5 12a7 7 0 0 1 14 0" /><rect x="3" y="12" width="3.2" height="6" rx="1.6" /><path d="M17.8 12h3.2v4a3 3 0 0 1-3 3h-3" /></svg>)
}
function Caret({ open }: { open: boolean }) {
  return (<svg width="10" height="10" viewBox="0 0 24 24" {...S} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }}><path d="M6 9l6 6 6-6" /></svg>)
}
function Equalizer({ live, tone }: { live: boolean; tone: string }) {
  return (
    <span className="flex h-3.5 items-end gap-0.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className="w-0.5 rounded-full" style={{ height: '100%', backgroundColor: tone, transformOrigin: 'bottom', transform: live ? undefined : 'scaleY(0.28)', opacity: live ? 1 : 0.5, animation: live ? `eq-bounce ${0.5 + i * 0.12}s ease-in-out infinite` : 'none' }} />
      ))}
    </span>
  )
}

type SourceId = 'room' | 'voice' | 'both'
const PRESETS: { id: SourceId; label: string; hint: string; icon: () => ReactNode; sys: boolean; mic: boolean }[] = [
  { id: 'room', label: 'La sala', hint: 'KIVA oye al interlocutor', icon: RoomIcon, sys: true, mic: false },
  { id: 'voice', label: 'Tu voz', hint: 'KIVA capta tu micrófono', icon: VoiceIcon, sys: false, mic: true },
  { id: 'both', label: 'Ambas', hint: 'La sala + tu voz', icon: BothIcon, sys: true, mic: true },
]

type Props = {
  listening: boolean
  onToggle: () => void
  sys: boolean
  mic: boolean
  onSetSource: (sys: boolean, mic: boolean) => void
  variant?: 'compact' | 'full'
}

const MENU_W = 208

export function ListenControl({ listening, onToggle, sys, mic, onSetSource, variant = 'compact' }: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const cta = sourceListenCta(sys, mic)
  const currentId: SourceId = sys && mic ? 'both' : mic ? 'voice' : 'room'
  const CurrentIcon = PRESETS.find((p) => p.id === currentId)!.icon

  // Anchor the menu with fixed positioning via a portal, so it can never be
  // clipped by the composer's `overflow-hidden` rail. Placed above the control,
  // right-aligned, and clamped to the viewport.
  useLayoutEffect(() => {
    if (!open || !wrap.current) return
    const r = wrap.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8))
    setPos({ left, bottom: Math.max(8, window.innerHeight - r.top + 8) })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (!wrap.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const reclose = () => setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', reclose)
    window.addEventListener('scroll', reclose, true)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', reclose)
      window.removeEventListener('scroll', reclose, true)
    }
  }, [open])

  const menu = open && pos && createPortal(
    <div ref={menuRef} className="fixed z-[100] w-52 overflow-hidden rounded-xl border border-hairline bg-surface/95 p-1 shadow-e3 backdrop-blur-2xl" style={{ left: pos.left, bottom: pos.bottom, animation: 'rise-in 0.18s cubic-bezier(0.22,1,0.36,1) both' }}>
      <div className="px-2.5 pt-1.5 pb-1 font-mono text-[8px] tracking-[0.18em] text-ink-700">KIVA ESCUCHA</div>
      {PRESETS.map(({ id, label, hint, icon: Icon, sys: s, mic: m }) => {
        const on = id === currentId
        return (
          <button
            key={id}
            onClick={() => { onSetSource(s, m); setOpen(false) }}
            aria-pressed={on}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
            style={{ color: on ? 'var(--color-emerald-ok)' : 'var(--color-ink-300)' }}
          >
            <span className="shrink-0"><Icon /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] leading-tight">{label}</span>
              <span className="block font-mono text-[9px] tracking-[0.06em] text-ink-600">{hint}</span>
            </span>
            {on && <span className="size-1.5 shrink-0 rounded-full bg-emerald-ok" style={{ boxShadow: '0 0 6px var(--color-emerald-ok)' }} />}
          </button>
        )
      })}
    </div>,
    document.body,
  )

  if (variant === 'full') {
    return (
      <div ref={wrap} className="relative flex flex-1 gap-2">
        <button
          onClick={onToggle}
          className="group/ptt flex flex-1 items-center justify-center gap-2.5 rounded-2xl border py-2.5 font-mono text-[11px] tracking-[0.14em] uppercase transition-all duration-300 active:scale-[0.98]"
          style={{
            color: listening ? 'var(--color-obsidian)' : 'var(--color-ink-100)',
            backgroundColor: listening ? 'var(--color-emerald-ok)' : 'rgba(255,255,255,0.02)',
            borderColor: listening ? 'transparent' : 'var(--color-hairline)',
            boxShadow: listening ? '0 0 24px rgba(16,185,129,0.4)' : 'none',
          }}
        >
          {listening ? <Equalizer live tone="var(--color-obsidian)" /> : <span className="text-emerald-ok"><CurrentIcon /></span>}
          {listening ? cta.live : cta.idle}
        </button>
        <button
          onClick={() => setOpen((v) => !v)}
          disabled={listening}
          aria-label="Cambiar fuente de audio"
          aria-expanded={open}
          title="Cambiar fuente"
          className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-95 disabled:opacity-30"
        >
          <span className="flex items-center gap-1"><CurrentIcon /><Caret open={open} /></span>
        </button>
        {menu}
      </div>
    )
  }

  // compact — the console composer
  return (
    <div ref={wrap} className="relative flex shrink-0 items-center self-center">
      <button
        onClick={onToggle}
        aria-label={listening ? 'Detener escucha' : cta.idle}
        title={listening ? `Detener · ${cta.live}` : cta.idle}
        className="flex h-8 items-center gap-1.5 rounded-l-lg border py-0 pr-2 pl-2.5 font-mono text-[10px] tracking-[0.04em] transition-all duration-200 hover:brightness-110 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-emerald-ok/40 focus-visible:outline-none"
        style={{
          color: listening ? 'var(--color-obsidian)' : 'var(--color-ink-300)',
          backgroundColor: listening ? 'var(--color-emerald-ok)' : 'transparent',
          borderColor: listening ? 'transparent' : 'var(--color-hairline)',
        }}
      >
        {listening ? <Equalizer live tone="var(--color-obsidian)" /> : <span className="text-emerald-ok"><CurrentIcon /></span>}
        <span className="hidden sm:inline">{listening ? cta.live : cta.idle}</span>
      </button>
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={listening}
        aria-label="Cambiar fuente de audio"
        aria-expanded={open}
        title="Cambiar fuente"
        className="flex h-8 items-center justify-center rounded-r-lg border border-l-0 px-1.5 text-ink-500 transition-colors hover:text-ink-100 disabled:opacity-30"
        style={{ borderColor: 'var(--color-hairline)' }}
      >
        <Caret open={open} />
      </button>
      {menu}
    </div>
  )
}
