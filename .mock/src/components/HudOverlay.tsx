import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
// HUD: compact core + holographic card field. Listening is a general capability.
import { CognitiveCore } from './CognitiveCore'
import { KivaMark } from './KivaMark'
import { Toaster } from './Toaster'
import { Readout, useLiveTelemetry } from './Telemetry'
import { SystemAlert, faultColor, type Fault } from './SystemAlert'
import { ListenControl } from './ListenControl'
import { LISTEN_SESSIONS, listenLabel, MODES, NOTE_KIND, SEED_EPISODIC, SEED_FACTS, SEED_TASKS, SESSIONS, STATE_UI, ttlLabel, type CoreState, type ListenNote, type Mode, type ModeId, type Operator, type Turn } from '../lib/kiva'

type Props = {
  turns: Turn[]
  operator: Operator
  coreState: CoreState
  amplitude: number
  listening: boolean
  onToggleMic: () => void
  /** audio-capture sources — shared model with the console Omnibar */
  sys: boolean
  mic: boolean
  onSetSource: (sys: boolean, mic: boolean) => void
  value: string
  onChange: (v: string) => void
  onSubmit: () => void
  onExit: () => void
  activeMode: Mode
  /** live lens list (reflects user edits); falls back to defaults */
  modes?: Mode[]
  isAuto: boolean
  onSetMode: (id: ModeId) => void
  onSetAuto: () => void
  heard: string
  notes: ListenNote[]
  onUseNote: (text: string) => void
  /** real latency of the last landed reply (ms) — shared instrument telemetry */
  latencyMs?: number | null
  /** live tokens/s while KIVA streams */
  thru?: number | null
  /** active system fault (shared with console + ambient field) */
  fault?: Fault | null
  recovering?: boolean
  onRecoverFault?: () => void
  onDismissFault?: () => void
  /** open KIVA's proactive observation log */
  onOpenProactive?: () => void
  /** unacted proactive observations awaiting attention */
  pendingProactive?: number
  /** initial panel opacity (0..1) — from the overlay settings */
  initialOpacity?: number
  /** side the panel first anchors to — from the overlay settings */
  initialDock?: 'left' | 'right'
}

const iconProps = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function ModeGlyph({ id, size = 12 }: { id: ModeId; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', ...iconProps }
  switch (id) {
    case 'interview': return (<svg {...p}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2" /></svg>)
    case 'english': return (<svg {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9S14.5 18.5 12 21" /></svg>)
    case 'meeting': return (<svg {...p}><circle cx="7" cy="10" r="3" /><circle cx="17" cy="10" r="3" /><path d="M2 20c0-2.8 2.2-5 5-5M22 20c0-2.8-2.2-5-5-5" /></svg>)
    case 'code': return (<svg {...p}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>)
    case 'debug': return (<svg {...p}><rect x="8" y="8" width="8" height="10" rx="4" /><path d="M12 4v4M5 10l3 1M19 10l-3 1" /></svg>)
    case 'writing': return (<svg {...p}><path d="M4 20h16M6 16l9-9a2 2 0 0 0-3-3l-9 9v3h3Z" /></svg>)
    default: return (<svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>)
  }
}
function ChevronIcon() { return (<svg width="10" height="10" viewBox="0 0 24 24" {...iconProps}><path d="M6 9l6 6 6-6" /></svg>) }

/**
 * Presence HUD — a voice-first companion that hovers beside your work.
 * Designed presence-forward (today an Electron overlay; tomorrow a hologram):
 * the Core is the subject, chrome recedes until touched, and everything is
 * glanceable — big type, state read by halo + colour, transcript over prose.
 */
export function HudOverlay({
  turns, operator, coreState, amplitude, listening,
  onToggleMic, sys, mic, onSetSource,
  value, onChange, onSubmit, onExit, activeMode, modes = MODES, isAuto, onSetMode, onSetAuto,
  heard, notes, onUseNote, latencyMs, thru,
  fault = null, recovering = false, onRecoverFault, onDismissFault,
  onOpenProactive, pendingProactive = 0,
  initialOpacity = 1, initialDock = 'right',
}: Props) {
  const mode = activeMode ?? modes[0]
  const telemetry = useLiveTelemetry(latencyMs, thru)
  const [anchor, setAnchor] = useState<'right' | 'left'>(initialDock)
  const [opacity, setOpacity] = useState(Math.max(0.4, Math.min(1, initialOpacity)))
  const [ghost, setGhost] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const [keyboard, setKeyboard] = useState(false)

  // Free-floating window: drag from any non-interactive surface, lock on release.
  const WIDTH = 372
  const MARGIN = 20
  const POS_KEY = 'kiva-hud-pos'
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  // Track viewport width so the floating panel never overflows a narrow phone;
  // it caps at WIDTH on desktop and shrinks to fit with an 8px gutter on mobile.
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280))
  const panelW = Math.min(WIDTH, vw - 16)
  const [appeared, setAppeared] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [justDropped, setJustDropped] = useState(false)
  const grab = useRef({ dx: 0, dy: 0 })

  const savePos = (p: { x: number; y: number }) => {
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(p))
    } catch {
      /* storage unavailable */
    }
  }

  // Open where it was last left; otherwise dead center. Always clamp on-screen.
  useEffect(() => {
    const h = panelRef.current?.offsetHeight ?? 560
    const w = panelRef.current?.offsetWidth ?? Math.min(WIDTH, window.innerWidth - 16)
    const clamp = (p: { x: number; y: number }) => ({
      x: Math.min(Math.max(8, p.x), window.innerWidth - w - 8),
      y: Math.min(Math.max(8, p.y), window.innerHeight - h - 8),
    })
    let next = { x: (window.innerWidth - w) / 2, y: Math.max(MARGIN, (window.innerHeight - h) / 2) }
    try {
      const raw = localStorage.getItem(POS_KEY)
      if (raw) {
        const saved = JSON.parse(raw)
        if (typeof saved?.x === 'number' && typeof saved?.y === 'number') next = clamp(saved)
      }
    } catch {
      /* ignore malformed */
    }
    setPos(next)
    // Let layout settle a frame, then play the gentle entrance.
    requestAnimationFrame(() => setAppeared(true))
  }, [])

  // Keep the panel on-screen if the viewport resizes.
  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth)
      setPos((p) => {
        if (!p) return p
        const w = panelRef.current?.offsetWidth ?? WIDTH
        const h = panelRef.current?.offsetHeight ?? 560
        return {
          x: Math.min(p.x, window.innerWidth - w - 8),
          y: Math.min(p.y, window.innerHeight - h - 8),
        }
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Drag lifecycle — grab offset captured on pointerdown, clamped on move.
  useEffect(() => {
    if (!dragging) return
    const onMove = (e: PointerEvent) => {
      const w = panelRef.current?.offsetWidth ?? WIDTH
      const h = panelRef.current?.offsetHeight ?? 560
      const x = Math.min(Math.max(8, e.clientX - grab.current.dx), window.innerWidth - w - 8)
      const y = Math.min(Math.max(8, e.clientY - grab.current.dy), window.innerHeight - h - 8)
      setPos({ x, y })
    }
    const onUp = () => {
      setDragging(false)
      setJustDropped(true)
      setPos((p) => {
        if (p) savePos(p)
        return p
      })
      window.setTimeout(() => setJustDropped(false), 520)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging])

  const onPanelPointerDown = (e: React.PointerEvent) => {
    // Only non-interactive surfaces initiate a drag; chat, menus & controls opt out.
    if ((e.target as HTMLElement).closest('[data-no-drag]')) return
    const rect = panelRef.current?.getBoundingClientRect()
    if (!rect) return
    grab.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top }
    setModeOpen(false)
    setDragging(true)
  }

  // Lens menu floats as a fixed popover anchored to the chip, so the panel's
  // overflow never clips it; it flips upward when there's no room below.
  const modeMenuRef = useRef<HTMLDivElement>(null)
  const chipRef = useRef<HTMLButtonElement>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number } | null>(null)

  const toggleModeMenu = () => {
    if (modeOpen) {
      setModeOpen(false)
      return
    }
    const r = chipRef.current?.getBoundingClientRect()
    if (r) {
      const spaceBelow = window.innerHeight - r.bottom - 16
      const spaceAbove = r.top - 16
      const flip = spaceBelow < 260 && spaceAbove > spaceBelow
      setMenuPos({
        left: r.left + r.width / 2,
        top: flip ? undefined : r.bottom + 8,
        bottom: flip ? window.innerHeight - r.top + 8 : undefined,
        maxH: Math.max(180, Math.min(360, flip ? spaceAbove : spaceBelow)),
      })
    }
    setModeOpen(true)
  }
  useEffect(() => {
    if (!modeOpen) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (modeMenuRef.current?.contains(t) || chipRef.current?.contains(t)) return
      setModeOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setModeOpen(false)
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [modeOpen])

  const snap = (side: 'right' | 'left') => {
    setAnchor(side)
    const rect = panelRef.current?.getBoundingClientRect()
    const w = rect?.width ?? Math.min(WIDTH, window.innerWidth - 16)
    setPos((p) => {
      const next = { x: side === 'right' ? window.innerWidth - w - MARGIN : MARGIN, y: p?.y ?? MARGIN }
      savePos(next)
      return next
    })
  }

  const stateColor = STATE_UI[coreState].color
  const stateLabel = STATE_UI[coreState].label


  // Listening is a *general* capability — KIVA can hear in any lens. The lens
  // only shapes what it does with what it hears: assist/coach whisper live notes,
  // the thinking lenses take plain dictation.
  const copiloting = mode.listen !== 'dictate'
  const source = LISTEN_SESSIONS[mode.id]?.source ?? 'En vivo'

  // ── Holographic field ─────────────────────────────────────────────────
  // Everything KIVA surfaces — live notes, memories, tasks, the logbook, causal
  // insight — becomes a card *placed on your screen*, draggable and dismissible.
  // Not a list you scroll: a space you inhabit with your copilot. The JARVIS move.
  type FieldCard = { id: number; x: number; y: number; fresh: boolean; tag: string; color: string; text: string; use?: string }
  const [cards, setCards] = useState<FieldCard[]>([])
  const spawned = useRef(0)
  const cardId = useRef(0)
  const [dragId, setDragId] = useState<number | null>(null)
  const cardGrab = useRef({ dx: 0, dy: 0 })
  const CARD_W = 252

  const spawnPos = (idx: number) => {
    const col = idx % 2 // alternate left / right columns → distributed field
    const row = Math.floor(idx / 2)
    const x = col === 0 ? 28 : Math.max(28, window.innerWidth - CARD_W - 28)
    const y = Math.min(112 + row * 148 + (Math.random() * 14 - 7), window.innerHeight - 170)
    return { x, y }
  }

  // Push a burst of cards into the field (used by the system dock). Ids/positions
  // are computed here (pure), never inside the setState updater.
  const spawnCards = (items: { tag: string; color: string; text: string; use?: string }[]) => {
    const base = cards.length
    const made = items.map((it, i) => ({ id: cardId.current++, ...spawnPos(base + i), fresh: true, ...it }))
    setCards((prev) => [...prev, ...made])
  }

  // Materialize live listen-notes as cards; clear the field when listening ends.
  useEffect(() => {
    if (notes.length === 0) {
      setCards((prev) => prev.filter((c) => !c.tag.startsWith('L:'))) // keep system cards
      spawned.current = 0
      return
    }
    if (notes.length > spawned.current) {
      const fresh = notes.slice(spawned.current)
      const base = spawned.current
      setCards((prev) => [
        ...prev,
        ...fresh.flatMap((note, k) => {
          const kind = note ? NOTE_KIND[note.kind] : undefined
          if (!kind) return [] // skip malformed / transient notes rather than crash
          return [{ id: cardId.current++, ...spawnPos(base + k), fresh: true, tag: `L:${kind.label}`, color: kind.color, text: note.text, use: kind.usable ? note.text : undefined }]
        }),
      ])
      spawned.current = notes.length
    }
  }, [notes])

  // Fade the "fresh" highlight off cards shortly after they land.
  useEffect(() => {
    if (!cards.some((c) => c.fresh)) return
    const t = setTimeout(() => setCards((cs) => cs.map((c) => ({ ...c, fresh: false }))), 1800)
    return () => clearTimeout(t)
  }, [cards])

  // KIVA's spoken replies materialize as holographic cards in the field — you
  // ask, the answer appears in your space, not buried in a chat log. Skip the
  // reply that already exists at mount so nothing spawns on open.
  const lastReplyId = useRef<string | null>(null)
  const replyInit = useRef(false)
  useEffect(() => {
    const t = [...turns].reverse().find((x) => x.role === 'kiva')
    if (!replyInit.current) {
      replyInit.current = true
      lastReplyId.current = t?.id ?? null
      return
    }
    if (!t || lastReplyId.current === t.id) return
    const txt = t.segments.find((s) => s.kind === 'text')?.value
    if (!txt) return
    lastReplyId.current = t.id
    spawnCards([{ tag: 'KIVA · RESPUESTA', color: operator.accent, text: txt }])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns])

  // Per-card drag — grab from anywhere on the card except its buttons.
  useEffect(() => {
    if (dragId == null) return
    const move = (e: PointerEvent) => {
      const x = Math.min(Math.max(8, e.clientX - cardGrab.current.dx), window.innerWidth - CARD_W - 8)
      const y = Math.min(Math.max(8, e.clientY - cardGrab.current.dy), window.innerHeight - 60)
      setCards((cs) => cs.map((c) => (c.id === dragId ? { ...c, x, y } : c)))
    }
    const up = () => setDragId(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [dragId])

  const onCardPointerDown = (e: React.PointerEvent, id: number) => {
    if ((e.target as HTMLElement).closest('button')) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    cardGrab.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top }
    setDragId(id)
  }
  const dismissCard = (id: number) => setCards((cs) => cs.filter((c) => c.id !== id))

  // ── System capability dock ─────────────────────────────────────────────
  // Every subsystem KIVA runs, one tap away. Each recalls real state into the
  // holographic field, so the HUD exposes the whole mind — not just chat.
  const dock: { id: string; label: string; color: string; icon: React.ReactNode; run: () => void }[] = [
    {
      id: 'memory', label: 'Memoria', color: '#38bdf8',
      icon: (<svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><path d="M12 3a4 4 0 0 0-4 4 3 3 0 0 0-2 5 3 3 0 0 0 2 5 4 4 0 0 0 8 0 3 3 0 0 0 2-5 3 3 0 0 0-2-5 4 4 0 0 0-4-4Z" /><path d="M12 7v10" /></svg>),
      run: () => spawnCards(SEED_EPISODIC.slice(0, 2).map((e) => ({ tag: 'MEMORIA · L2', color: '#38bdf8', text: e.summary }))),
    },
    {
      id: 'profile', label: 'Perfil', color: '#a78bfa',
      icon: (<svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6" /></svg>),
      run: () => spawnCards(SEED_FACTS.slice(0, 2).map((f) => ({ tag: 'PERFIL', color: '#a78bfa', text: f.factValue }))),
    },
    {
      id: 'tasks', label: 'Tareas', color: '#f59e0b',
      icon: (<svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><path d="M4 6h16M4 12h16M4 18h10" /><path d="M18 16l2 2 3-3" /></svg>),
      run: () => spawnCards([
        { tag: 'TAREA · L1', color: '#f59e0b', text: 'Definir responsable del pipeline STT (Whisper local vs API) — pendiente.' },
        { tag: 'INTENT ACTIVO', color: '#f59e0b', text: 'Revisión de diseño · foco: Memory Inspector UI.', use: 'Sigamos con la revisión del Memory Inspector.' },
      ]),
    },
    {
      id: 'log', label: 'Bitácora', color: '#10b981',
      icon: (<svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 4v16M8 9h12M8 14h12" /></svg>),
      run: () => spawnCards(SESSIONS.slice(0, 2).map((s) => ({ tag: `SESIÓN · ${s.day} ${s.time}`, color: '#10b981', text: `${s.title} · ${s.turns} intercambios` }))),
    },
    {
      id: 'graph', label: 'Grafo causal', color: '#f472b6',
      icon: (<svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><circle cx="6" cy="6" r="2.2" /><circle cx="18" cy="8" r="2.2" /><circle cx="10" cy="18" r="2.2" /><path d="M7.6 7.4l8.8 0.6M8.4 8.1L9.5 15.9M16.4 9.4L11.2 16.6" /></svg>),
      run: () => spawnCards([{ tag: 'GRAFO CAUSAL', color: '#f472b6', text: 'El aislamiento dual-tenant enlaza con el gate de confianza L2 — 3 nodos, 1 vínculo causal fuerte.' }]),
    },
  ]

  // ── Proactive presence ─────────────────────────────────────────────────
  // At rest KIVA doesn't wait — it surfaces what matters now, rotating gently.
  // This is what makes the twin feel alive instead of idle.
  const proactive: { tag: string; text: string; color: string }[] = [
    { tag: 'BRIEF', text: 'La beta está comprometida para el 15 y el pipeline STT aún no tiene responsable.', color: '#38bdf8' },
    { tag: 'RECUERDO', text: SEED_EPISODIC[0]?.summary ?? 'Sin memoria reciente.', color: '#a78bfa' },
    { tag: 'FOCO', text: 'Tu último foco fue la revisión de diseño del Memory Inspector.', color: '#f59e0b' },
    { tag: 'AL DÍA', text: 'Memoria 121 PASS · aislamiento dual-tenant íntegro · latencia local nominal.', color: '#10b981' },
  ]
  const [pulse, setPulse] = useState(0)
  const resting = !listening && coreState !== 'thinking' && cards.length === 0
  useEffect(() => {
    if (!resting) return
    const t = setInterval(() => setPulse((p) => (p + 1) % proactive.length), 5200)
    return () => clearInterval(t)
  }, [resting, proactive.length])

  // The glanceable caption: what KIVA hears, the dictation, or the resting prompt.
  const caption = listening
    ? copiloting && heard
      ? heard
      : value || 'te escucho…'
    : coreState === 'thinking'
      ? 'consultando el grafo causal…'
      : ''

  const ChromeBtn = ({ onClick, active, title, children }: { onClick: () => void; active?: boolean; title: string; children: React.ReactNode }) => (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className="flex size-6 items-center justify-center rounded-md text-ink-600 opacity-45 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-sky-core/60 focus-visible:outline-none active:scale-90"
      style={active ? { color: 'var(--color-sky-core)', backgroundColor: 'rgba(56,189,248,0.12)', opacity: 1 } : undefined}
    >
      {children}
    </button>
  )

  return (
    <div className="min-h-screen overflow-hidden bg-obsidian">
      {/* Ephemeral confirmations reach the HUD too (lens / interlocutor changes,
          etc.) — same global store as the console. */}
      <Toaster />

      {fault && (
        <SystemAlert
          fault={fault}
          recovering={recovering}
          onRecover={() => onRecoverFault?.()}
          onDismiss={() => onDismissFault?.()}
        />
      )}

      <div className="pointer-events-none fixed inset-0" style={{ background: 'radial-gradient(80% 55% at 50% 0%, rgba(56,189,248,0.05), transparent 60%)' }} />

      {/* ambient instrument grid — faint, masked to the center so it reads as depth,
          not decoration. You're inside a system, not on a webpage. */}
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
          backgroundSize: '40px 40px',
          color: 'var(--color-ink-100)',
          opacity: 0.02,
          WebkitMaskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
          maskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
        }}
      />

      {/* corner reticle — four bracket ticks framing the viewport, tinted by the
          live cognitive state so the whole HUD shares one nervous system. */}
      <div className="pointer-events-none fixed inset-3 z-0" style={{ animation: 'reticle-breathe 6s ease-in-out infinite' }}>
        {([['top-0 left-0', 'M0 16 L0 0 L16 0'], ['top-0 right-0', 'M0 0 L16 0 L16 16'], ['bottom-0 left-0', 'M0 0 L0 16 L16 16'], ['bottom-0 right-0', 'M16 0 L16 16 L0 16']] as const).map(([pos, d], i) => (
          <svg key={i} className={`absolute ${pos}`} width="16" height="16" viewBox="0 0 16 16">
            <path d={d} fill="none" stroke={stateColor} strokeWidth={1.25} strokeLinecap="round" opacity={0.4} />
          </svg>
        ))}
      </div>

      {/* Live margin telemetry — the same powered-on instrument as the console,
          so console and HUD report through one shared nervous system. */}
      <div className="pointer-events-none fixed top-6 left-6 z-0 flex flex-col gap-2">
        {(() => {
          const linkFault = fault && (fault.kind === 'uplink' || fault.kind === 'memory') ? fault : null
          return (
            <Readout
              label="UPLINK"
              value={linkFault ? (linkFault.severity === 'down' ? 'FAULT' : 'DEGRADED') : 'LOCAL'}
              color={linkFault ? faultColor(linkFault.severity) : stateColor}
            />
          )
        })()}
        <Readout label="LAT" value={telemetry.lat} color={stateColor} />
        <Readout label="THRU" value={telemetry.thru} color={stateColor} />
      </div>
      <div className="pointer-events-none fixed bottom-6 left-6 z-0 flex flex-col gap-2">
        <Readout
          label="MEM·v6"
          value={fault?.kind === 'memory' ? 'READ-ONLY' : '121 PASS'}
          color={fault?.kind === 'memory' ? faultColor(fault.severity) : '#a78bfa'}
        />
        <Readout label="COH" value={telemetry.coh} color="#10b981" />
        <Readout label="CHRONO" value={telemetry.clock} color={stateColor} />
      </div>

      <div
        ref={panelRef}
        onPointerDown={onPanelPointerDown}
        className="group/hud fixed z-10 flex flex-col overflow-hidden rounded-[26px] border bg-surface/75 backdrop-blur-2xl select-none"
        style={{
          width: panelW,
          maxHeight: 'calc(100dvh - 24px)',
          left: pos?.x ?? -9999,
          top: pos?.y ?? -9999,
          visibility: pos ? 'visible' : 'hidden',
          cursor: dragging ? 'grabbing' : 'grab',
          opacity: !appeared ? 0 : ghost ? 0.5 : opacity,
          borderColor: dragging ? `${stateColor}66` : 'var(--color-hairline)',
          boxShadow: dragging
            ? `0 60px 160px -20px rgba(0,0,0,0.95), 0 0 0 1px ${stateColor}44`
            : '0 50px 140px -24px rgba(0,0,0,0.92)',
          transform: `scale(${dragging ? 1.015 : appeared ? 1 : 0.96})`,
          transition: dragging
            ? 'transform 260ms cubic-bezier(0.22,1,0.36,1), box-shadow 300ms ease, border-color 300ms ease'
            : 'left 520ms cubic-bezier(0.22,1,0.36,1), top 520ms cubic-bezier(0.22,1,0.36,1), transform 560ms cubic-bezier(0.22,1,0.36,1), opacity 520ms ease, box-shadow 400ms ease, border-color 400ms ease',
          animation: dragging || justDropped || !appeared ? 'none' : 'hud-float 9s ease-in-out 620ms infinite',
        }}
      >
        {/* holographic top sheen */}
        <div className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, opacity: 0.6 }} />
        {ghost && (
          <div className="absolute top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full border border-hairline bg-obsidian/70 px-2 py-0.5 font-mono text-[8px] tracking-[0.24em] text-ink-400 backdrop-blur">
            GHOST · CLICK-THROUGH
          </div>
        )}

        {/* recede-able chrome: identity + window controls (dim until hover) */}
        <div className="flex items-center justify-between px-4 pt-3">
          <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-ink-400">
            <KivaMark size={16} color={stateColor} flat />
            KIVA
            {/* drag affordance — hints the panel is grabbable, brightens on hover/drag */}
            <span
              className="flex gap-[3px] transition-opacity duration-300"
              style={{ opacity: dragging ? 1 : undefined }}
              title="Arrastra desde cualquier zona libre · suéltalo para fijar"
            >
              <span className="grid grid-cols-2 gap-[2.5px] opacity-40 group-hover/hud:opacity-70">
                {Array.from({ length: 6 }).map((_, i) => (
                  <span key={i} className="size-[2px] rounded-full bg-ink-400" />
                ))}
              </span>
            </span>
          </div>
          <div data-no-drag className="flex items-center gap-0.5 opacity-60 transition-opacity duration-300 group-hover/hud:opacity-100">
            <ChromeBtn onClick={() => snap(anchor === 'right' ? 'left' : 'right')} title={`Anclar a la ${anchor === 'right' ? 'izquierda' : 'derecha'}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" {...iconProps}>
                {anchor === 'right' ? (<><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M21 5v14" /></>) : (<><rect x="7" y="5" width="14" height="14" rx="2" /><path d="M3 5v14" /></>)}
              </svg>
            </ChromeBtn>
            {onOpenProactive && (
              <div className="relative">
                <ChromeBtn onClick={onOpenProactive} title={pendingProactive > 0 ? `Centro proactivo · ${pendingProactive} sin accionar` : 'Centro proactivo'}>
                  <svg width="13" height="13" viewBox="0 0 24 24" {...iconProps}>
                    <circle cx="12" cy="12" r="2" />
                    <path d="M12 12 20 6" />
                    <path d="M12 4a8 8 0 0 1 8 8" opacity="0.55" />
                    <path d="M12 7a5 5 0 0 1 5 5" opacity="0.8" />
                  </svg>
                </ChromeBtn>
                {pendingProactive > 0 && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -top-0.5 -right-0.5 flex min-w-[13px] items-center justify-center rounded-full px-[3px] font-mono text-[8px] leading-[13px] font-semibold text-obsidian tabular-nums"
                    style={{ backgroundColor: 'var(--color-sky-core)' }}
                  >
                    {pendingProactive > 9 ? '9+' : pendingProactive}
                  </span>
                )}
              </div>
            )}
            <ChromeBtn onClick={() => setOpacity((o) => (o <= 0.7 ? 1 : o - 0.15))} title="Opacidad del panel">
              <svg width="13" height="13" viewBox="0 0 24 24" {...iconProps}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none" /></svg>
            </ChromeBtn>
            <ChromeBtn onClick={() => setGhost((g) => !g)} active={ghost} title="Modo fantasma (click-through)">
              <svg width="13" height="13" viewBox="0 0 24 24" {...iconProps}><path d="M6 20V9a6 6 0 0 1 12 0v11l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5Z" /><path d="M9.5 10h.01M14.5 10h.01" /></svg>
            </ChromeBtn>
            <ChromeBtn onClick={onExit} title="Expandir a consola">
              <svg width="13" height="13" viewBox="0 0 24 24" {...iconProps}><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" /></svg>
            </ChromeBtn>
          </div>
        </div>

        {/* THE PRESENCE — core with a breathing state halo */}
        <div className="relative flex flex-col items-center px-6 pt-2 pb-1">
          <div className="pointer-events-none absolute top-0 size-36 rounded-full" style={{ background: `radial-gradient(circle, ${stateColor}22, transparent 68%)`, animation: 'halo-pulse 3.4s ease-in-out infinite' }} />
          <CognitiveCore size={88} state={coreState} amplitude={amplitude} />

          {/* mode chip + live state, read at a glance */}
          <div data-no-drag className="relative z-10 mt-3 flex items-center gap-2">
            <button
              ref={chipRef}
              onClick={toggleModeMenu}
              className="flex items-center gap-1.5 rounded-full border border-hairline py-1 pr-2 pl-2.5 font-mono text-[10px] tracking-[0.1em] transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] active:scale-95"
            >
              <span style={{ color: mode.accent }}><ModeGlyph id={mode.id} /></span>
              {isAuto && <span className="text-ink-600">Auto ·</span>}
              <span className="text-ink-100">{mode.label}</span>
              <span className="text-ink-600" style={{ transform: modeOpen ? 'rotate(180deg)' : undefined, transition: 'transform 200ms' }}><ChevronIcon /></span>
            </button>
            <span className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.22em] uppercase" style={{ color: stateColor }}>
              <span className="size-1 rounded-full" style={{ backgroundColor: stateColor, boxShadow: `0 0 6px ${stateColor}` }} />
              {stateLabel}
            </span>
          </div>

          {modeOpen && menuPos && createPortal(
            <div
              ref={modeMenuRef}
              data-no-drag
              className="fixed z-[60] flex w-60 -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-hairline bg-surface/95 shadow-e3 backdrop-blur-2xl"
              style={{ left: menuPos.left, top: menuPos.top, bottom: menuPos.bottom, maxHeight: menuPos.maxH, animation: 'rise-in 180ms ease' }}
            >
              {/* Adaptive default — pinned; KIVA detects the register itself */}
              <div className="shrink-0 p-1">
                <button onClick={() => { onSetAuto(); setModeOpen(false) }}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
                  style={{ backgroundColor: isAuto ? 'rgba(56,189,248,0.10)' : 'transparent' }}>
                  <span className="text-sky-core">
                    <svg width="12" height="12" viewBox="0 0 24 24" {...iconProps}><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" /></svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] text-ink-100">Adaptativo</span>
                    <span className="block truncate font-mono text-[9px] tracking-[0.04em] text-ink-600">KIVA detecta el dominio · recomendado</span>
                  </span>
                  {isAuto && <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)' }} />}
                </button>
              </div>

              <div className="mx-3 flex shrink-0 items-center gap-2 pb-1">
                <span className="font-mono text-[8px] tracking-[0.16em] text-ink-600">LENTES DE ENFOQUE</span>
                <span className="h-px flex-1 bg-hairline" />
              </div>

              {/* Every lens is selectable. A tiny ear glyph marks the ones where
                  KIVA whispers live notes while listening (assist/coach); the rest
                  take plain dictation. Listening itself works in all of them. */}
              <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
                {modes.map((m) => {
                  const on = !isAuto && m.id === mode.id
                  const whispers = m.listen !== 'dictate'
                  return (
                    <button key={m.id} onClick={() => { onSetMode(m.id); setModeOpen(false) }}
                      className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
                      style={{ backgroundColor: on ? 'rgba(255,255,255,0.05)' : 'transparent' }}>
                      <span style={{ color: m.accent }}><ModeGlyph id={m.id} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[11px] text-ink-100">{m.label}</span>
                          {whispers && (
                            <span title="Copiloto en vivo — deja notas mientras escucha" style={{ color: m.accent }}>
                              <svg width="10" height="10" viewBox="0 0 24 24" {...iconProps}><path d="M6 9a6 6 0 0 1 12 0c0 3-2 4-2 7a2 2 0 0 1-4 0" /><path d="M6 9c-1.5 0-2 1-2 2.5S5 14 6 14" /></svg>
                            </span>
                          )}
                        </span>
                        <span className="block truncate font-mono text-[9px] tracking-[0.04em] text-ink-600">{m.subtitle}</span>
                      </span>
                      {on && <span className="size-1.5 rounded-full" style={{ backgroundColor: m.accent, boxShadow: `0 0 6px ${m.accent}` }} />}
                    </button>
                  )
                })}
              </div>
            </div>,
            document.body,
          )}
        </div>

        {/* glanceable status strip — one line that changes with KIVA's state.
            The panel stays a compact core; everything KIVA surfaces lives as
            cards in the field around it, not stacked inside a scrolling app. */}
        <div data-no-drag className="flex min-h-[46px] items-center justify-center px-5 pb-1 text-center" style={{ cursor: 'auto' }}>
          {listening ? (
            <p key={heard || value || 'listen'} className="flex items-center justify-center gap-2 font-mono text-[12px] leading-snug tracking-[0.01em]" style={{ animation: 'caption-rise 240ms ease both' }}>
              <span className="flex h-3 items-end gap-[2px]" aria-hidden>
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="w-[2px] rounded-full" style={{ height: '100%', transformOrigin: 'bottom', backgroundColor: copiloting ? mode.accent : 'var(--color-emerald-ok)', opacity: 0.85, animation: `eq-bounce ${0.5 + i * 0.13}s ease-in-out infinite` }} />
                ))}
              </span>
              {copiloting && heard && (
                <span className="tracking-[0.16em] uppercase" style={{ color: mode.accent, fontSize: '9px' }}>{source} ›</span>
              )}
              <span className="min-w-0 truncate" style={{ color: 'var(--color-ink-100)' }}>{caption}</span>
            </p>
          ) : coreState === 'thinking' ? (
            <p className="font-mono text-[11px] tracking-[0.1em] text-ink-400" style={{ animation: 'caption-rise 240ms ease both' }}>
              consultando el grafo causal…
            </p>
          ) : (
            // proactive presence — KIVA speaks first, rotating what matters now;
            // tap to pin it as a card in your field.
            <button
              key={pulse}
              onClick={() => spawnCards([{ tag: `KIVA · ${proactive[pulse].tag}`, color: proactive[pulse].color, text: proactive[pulse].text }])}
              title="Fijar en tu campo"
              className="group/pro flex max-w-full items-center gap-2 rounded-full px-2 py-1 transition-colors duration-200 hover:bg-white/[0.04]"
              style={{ animation: 'caption-rise 420ms ease both' }}
            >
              <span className="relative flex size-1.5 shrink-0">
                <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ backgroundColor: proactive[pulse].color }} />
                <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: proactive[pulse].color }} />
              </span>
              <span className="shrink-0 font-mono text-[8px] tracking-[0.18em]" style={{ color: proactive[pulse].color }}>{proactive[pulse].tag}</span>
              <span className="truncate text-[12px] text-ink-300 group-hover/pro:text-ink-100">{proactive[pulse].text}</span>
            </button>
          )}
        </div>

        {/* live listen ribbon — while hearing, a slim readout + collect action,
            keeping the field tidy without reopening a big panel. */}
        {listening && (
          <div data-no-drag className="flex items-center justify-center gap-2 px-5 pb-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600" style={{ cursor: 'auto' }}>
            <span style={{ color: copiloting ? mode.accent : 'var(--color-emerald-ok)' }}>
              {copiloting ? `${listenLabel(mode.listen).toUpperCase()} · A LA ESCUCHA` : 'DICTADO EN CURSO'}
            </span>
            {cards.length > 0 && (
              <>
                <span className="text-ink-700">·</span>
                <span className="text-ink-400">{cards.length} nota{cards.length > 1 ? 's' : ''}</span>
                <button onClick={() => setCards([])} className="rounded-md px-1.5 py-0.5 text-ink-600 transition-colors hover:bg-white/[0.06] hover:text-ink-100">RECOGER</button>
              </>
            )}
          </div>
        )}

        {/* system dock — every subsystem, one tap; recalls state into the field */}
        <div data-no-drag className="flex items-center justify-between gap-1 border-t border-hairline px-3 py-2" style={{ cursor: 'auto' }}>
          {dock.map((d) => (
            <button
              key={d.id}
              onClick={d.run}
              title={d.label}
              className="group/dock flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-ink-600 transition-all duration-200 hover:bg-white/[0.05] active:scale-90"
            >
              <span className="transition-colors duration-200 group-hover/dock:text-[var(--dc)]" style={{ ['--dc' as string]: d.color }}>{d.icon}</span>
              <span className="font-mono text-[8px] tracking-[0.12em] transition-colors duration-200 group-hover/dock:text-ink-100">{d.label}</span>
            </button>
          ))}
        </div>

        {/* voice-first input — push-to-talk primary, keyboard on demand */}
        <div data-no-drag className="border-t border-hairline p-3" style={{ cursor: 'auto' }}>
          {keyboard ? (
            <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-surface-deep/60 px-3 py-2 transition-colors duration-200 focus-within:border-sky-core/40 focus-within:shadow-[0_0_0_1px_rgba(56,189,248,0.18)]">
              <input
                autoFocus
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') onSubmit(); if (e.key === 'Escape') setKeyboard(false) }}
                placeholder={`Consulta · ${mode.label}…`}
                className="flex-1 bg-transparent text-[13px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
              />
              <button onClick={() => setKeyboard(false)} title="Volver a voz" className="flex size-7 items-center justify-center rounded-lg text-ink-600 transition-all hover:bg-white/[0.06] hover:text-ink-100 active:scale-90">
                <svg width="14" height="14" viewBox="0 0 24 24" {...iconProps}><path d="M12 18v3M8 21h8M5 6h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 12h8" /></svg>
              </button>
              <button onClick={onSubmit} className="flex size-7 items-center justify-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95"
                style={{ backgroundColor: coreState === 'thinking' ? 'var(--color-amber-tac)' : 'var(--color-sky-core)' }} aria-label="Send">
                {coreState === 'thinking'
                  ? (<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>)
                  : (<svg width="12" height="12" viewBox="0 0 24 24" {...iconProps} strokeWidth={2}><path d="M5 12h14M13 6l6 6-6 6" /></svg>)}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {/* one intelligent listen control — press to talk (source known
                  from the lens); the caret is the quiet source override */}
              <ListenControl variant="full" listening={listening} onToggle={onToggleMic} sys={sys} mic={mic} onSetSource={onSetSource} />
              <button onClick={() => setKeyboard(true)} title="Escribir" className="flex size-11 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-95">
                <svg width="16" height="16" viewBox="0 0 24 24" {...iconProps}><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></svg>
              </button>
            </div>
          )}
        </div>

        {/* telemetry footer */}
        <div className="flex items-center justify-between border-t border-hairline px-4 py-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600">
          <span>ctx {ttlLabel(mode.ttlSeconds)} · {mode.lang}</span>
          <span className="flex items-center gap-1"><span className="size-1 rounded-full" style={{ backgroundColor: operator.accent }} />{operator.tag}</span>
          <span>384d · local</span>
        </div>
      </div>

      {/* ── Projection beams — while a card is fresh, the core visibly "throws"
          it into your field with a flowing beam + a travelling pulse. This is
          the gesture that makes KIVA feel like it's projecting, not printing. ── */}
      {pos && cards.some((c) => c.fresh) && createPortal(
        <svg className="pointer-events-none fixed inset-0 z-[54]" width="100%" height="100%">
          {(() => {
            const ox = pos.x + WIDTH / 2
            const oy = pos.y + 96 // core center, approx
            return cards.filter((c) => c.fresh).map((c) => {
              const tx = c.x + CARD_W / 2
              const ty = c.y + 22
              return (
                <g key={c.id}>
                  <line
                    x1={ox} y1={oy} x2={tx} y2={ty}
                    stroke={c.color} strokeWidth={1} strokeOpacity={0.32}
                    strokeDasharray="3 7" strokeLinecap="round"
                    style={{ animation: 'beam-flow 0.7s linear infinite' }}
                  />
                  <circle r={2.2} fill={c.color} opacity={0.9}>
                    <animateMotion dur="0.85s" repeatCount="indefinite" path={`M${ox},${oy} L${tx},${ty}`} />
                  </circle>
                </g>
              )
            })
          })()}
        </svg>,
        document.body,
      )}

      {/* ── Holographic notes field — KIVA's notes distributed across your screen,
          each one draggable and dismissible. Portaled so nothing clips them. ── */}
      {cards.length > 0 && createPortal(
        <div className="pointer-events-none fixed inset-0 z-[55]">
          {cards.map((c) => {
            const held = dragId === c.id
            const label = c.tag.replace(/^L:/, '')
            return (
              <div
                key={c.id}
                onPointerDown={(e) => onCardPointerDown(e, c.id)}
                className="group/card pointer-events-auto absolute overflow-hidden rounded-2xl border bg-surface/85 backdrop-blur-2xl select-none"
                style={{
                  left: c.x,
                  top: c.y,
                  width: CARD_W,
                  cursor: held ? 'grabbing' : 'grab',
                  borderColor: c.fresh ? `${c.color}88` : 'var(--color-hairline)',
                  boxShadow: held
                    ? `0 40px 110px -20px rgba(0,0,0,0.95), 0 0 0 1px ${c.color}66`
                    : c.fresh
                      ? `0 26px 70px -22px rgba(0,0,0,0.9), 0 0 22px -4px ${c.color}55`
                      : '0 22px 60px -24px rgba(0,0,0,0.85)',
                  transform: `scale(${held ? 1.03 : 1})`,
                  transition: held ? 'box-shadow 200ms ease, border-color 200ms ease' : 'box-shadow 320ms ease, border-color 600ms ease, transform 220ms cubic-bezier(0.22,1,0.36,1)',
                  animation: held ? 'none' : 'cue-in 380ms cubic-bezier(0.22,1,0.36,1) both',
                }}
              >
                {/* accent edge keyed to card kind */}
                <div className="absolute inset-y-0 left-0 w-[3px]" style={{ background: `linear-gradient(180deg, ${c.color}, transparent)`, opacity: 0.8 }} />
                <div className="px-3.5 py-3 pl-4">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: c.color, boxShadow: `0 0 6px ${c.color}` }} />
                      <span className="font-mono text-[9px] tracking-[0.2em]" style={{ color: c.color }}>{label}</span>
                    </span>
                    <button
                      onClick={() => dismissCard(c.id)}
                      title="Descartar"
                      className="flex size-5 items-center justify-center rounded-md text-ink-600 opacity-0 transition-all duration-200 group-hover/card:opacity-100 hover:bg-white/[0.08] hover:text-ink-100 active:scale-90"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" {...iconProps}><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-ink-100">{c.text}</p>
                  {c.use && (
                    <button
                      onClick={() => onUseNote(c.use!)}
                      className="mt-2.5 rounded-lg border px-2.5 py-1 font-mono text-[9px] tracking-[0.16em] transition-all duration-200 hover:brightness-125 active:scale-95"
                      style={{ color: c.color, borderColor: `${c.color}55` }}
                    >
                      USAR ESTO
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}
