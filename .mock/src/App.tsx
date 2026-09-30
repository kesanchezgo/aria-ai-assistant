import { useEffect, useMemo, useRef, useState } from 'react'
import { AmbientField } from './components/AmbientField'
import { AmbientMurmur } from './components/AmbientMurmur'
import { BootSequence } from './components/BootSequence'
import { CognitiveCore } from './components/CognitiveCore'
import { CommandPalette, type Command } from './components/CommandPalette'
import { StatusBar } from './components/StatusBar'
import { ConversationStream } from './components/ConversationStream'
import { Omnibar } from './components/Omnibar'
import { HudOverlay } from './components/HudOverlay'
import { HistoryDrawer } from './components/HistoryDrawer'
import { SettingsPanel } from './components/SettingsPanel'
import { MemoryInspector } from './components/MemoryInspector'
import { ModeManager } from './components/ModeManager'
import { ProactiveLog } from './components/ProactiveLog'
import { CoachMarks } from './components/CoachMarks'
import { SystemAlert, DEMO_FAULTS, type Fault } from './components/SystemAlert'
import { useProactiveLog } from './lib/proactive'
import { EmptyState } from './components/EmptyState'
import { initSound, play, setReactorLevel, setReactorVolume, startReactor, stopReactor, toggleMuted } from './lib/sound'
import { toast } from './lib/toast'
import { Toaster } from './components/Toaster'
import { Welcome } from './components/Welcome'
import { LiveAssist } from './components/LiveAssist'
import { StyleGuide } from './components/StyleGuide'
import { DEFAULT_SETTINGS, defaultAudioSources, detectDomain, FOCUS_PLACEHOLDER, FOCUS_REASON, LISTEN_SESSIONS, MODES, OPERATORS, SESSIONS, STATE_UI, type CoreState, type FocusId, type ListenNote, type Mode, type ModeId, type Operator, type Session, type Settings, type Turn } from './lib/kiva'

let idc = 100
const nextId = () => `t${++idc}`

/**
 * A single, persistent CognitiveCore that physically morphs between the exact
 * screen center (rest) and the tactical header slot (active) via one transform
 * transition — never a cross-fade between two elements.
 */
function FloatingCore({
  active,
  state,
  amplitude,
}: {
  active: boolean
  state: CoreState
  amplitude: number
}) {
  const halo = STATE_UI[state].glow
  return (
    <>
      {/* State halo — the presence breathing behind the core, only at rest.
          Ties the console to the HUD's presence language. */}
      <div
        className="pointer-events-none fixed z-30 size-[380px] rounded-full"
        style={{
          // Positioned with left/top (not transform) because halo-pulse animates
          // transform:scale and would otherwise clobber a translate, snapping the
          // halo to the corner.
          left: 'calc(50vw - 190px)',
          top: 'calc(42vh - 190px)',
          background: `radial-gradient(circle, ${halo}, transparent 66%)`,
          transformOrigin: 'center',
          transition: 'opacity 600ms ease',
          opacity: active ? 0 : 1,
          animation: 'halo-pulse 3.6s ease-in-out infinite',
        }}
      />

      <div
        className="pointer-events-none fixed top-0 left-0 z-40"
        style={{
          transformOrigin: 'top left',
          transition: 'transform 720ms cubic-bezier(0.22,1,0.36,1)',
          transform: active
            ? 'translate(48px, 2px) scale(0.175)'
            : 'translate(calc(50vw - 80px), calc(42vh - 80px)) scale(1)',
        }}
      >
        <CognitiveCore size={160} state={state} amplitude={amplitude} />
      </div>

      {/* Rest-state identifier — fades out as the core migrates to the header */}
      <div
        className="pointer-events-none fixed inset-x-0 z-40 text-center"
        style={{
          top: 'calc(42vh + 96px)',
          opacity: active ? 0 : 1,
          transform: active ? 'translateY(8px)' : 'translateY(0)',
          transition: 'opacity 420ms ease, transform 420ms ease',
        }}
      >
        <div className="font-mono text-[11px] tracking-[0.35em] text-ink-400">
          KIVA <span className="text-ink-600">//</span> COGNITIVE TWIN v6
        </div>
        <div className="mt-2 font-mono text-[10px] tracking-[0.2em] text-ink-600">
          CORE OPERATIONAL · MEMORY 121 PASS · ISOLATION dual-tenant
        </div>
        <div className="mt-3 flex items-center justify-center gap-2 font-mono text-[10px] tracking-[0.28em] uppercase">
          <span
            className="size-1.5 rounded-full"
            style={{ backgroundColor: STATE_UI[state].color, boxShadow: `0 0 7px ${STATE_UI[state].color}` }}
          />
          <span style={{ color: STATE_UI[state].color }}>
            {state === 'idle' ? 'A la espera de directivas' : STATE_UI[state].label}
          </span>
        </div>
      </div>
    </>
  )
}

/**
 * Live thinking cue — while KIVA composes, it says out loud how it's approaching
 * the turn (the same rationale that later seals the reply). Makes the process
 * visible, not just the result. Hovers just above the Omnibar.
 */
function ThinkingCue({ reason, accent }: { reason: string; accent: string }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-28 z-30 flex justify-center px-6">
      <div
        className="animate-cue relative flex max-w-xl items-center gap-3 overflow-hidden rounded-full border bg-surface/60 py-2 pr-4 pl-3.5 backdrop-blur-2xl"
        style={{
          borderColor: 'color-mix(in srgb, currentColor 0%, transparent)',
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 22%, transparent), 0 8px 30px -12px ${accent}55`,
        }}
      >
        {/* slow specular pass — the surface feels alive, not static */}
        <span
          className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 skew-x-[-18deg]"
          style={{
            background: `linear-gradient(90deg, transparent, ${accent}22, transparent)`,
            animation: 'cue-sheen 2.8s ease-in-out infinite',
          }}
        />
        <span className="animate-spark shrink-0" style={{ color: accent }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.7 6.3L20 11l-6.3 1.7L12 21l-1.7-8.3L4 11l6.3-1.7L12 3Z" />
          </svg>
        </span>
        <span className="truncate font-mono text-[11px] leading-none tracking-[0.03em] text-ink-100/90 italic">
          {reason}
        </span>
        {/* thinking ellipsis — one dot breathing at a time */}
        <span className="flex shrink-0 items-center gap-1 pl-0.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-[3px] rounded-full"
              style={{ backgroundColor: accent, animation: `cue-dot 1.4s ease-in-out ${i * 0.18}s infinite` }}
            />
          ))}
        </span>
      </div>
    </div>
  )
}

export default function App() {
  const [operatorId, setOperatorId] = useState<Operator['id']>('owner')
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [coreState, setCoreState] = useState<CoreState>('idle')
  const [listening, setListening] = useState(false)
  const [amplitude, setAmplitude] = useState(0)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [view, setView] = useState<'console' | 'hud' | 'styleguide'>('console')
  // Audio capture sources — a single shared model across console + HUD, persisted
  // so a source picked on one surface is already active on the other and survives
  // reloads. SYS = system audio (the interlocutor) · MIC = your microphone.
  const [sys, setSys] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kiva-src-sys') !== '0'
    } catch {
      return true
    }
  })
  const [mic, setMic] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kiva-src-mic') !== '0'
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('kiva-src-sys', sys ? '1' : '0')
      localStorage.setItem('kiva-src-mic', mic ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }, [sys, mic])
  const [elapsed, setElapsed] = useState(0)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    SESSIONS.find((s) => s.active)?.id ?? null,
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [modesOpen, setModesOpen] = useState(false)
  const [proactiveOpen, setProactiveOpen] = useState(false)
  // Active subsystem fault (demo-injected — no live backend in this build) and
  // whether a recovery is in flight.
  const [fault, setFault] = useState<Fault | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [focusId, setFocusId] = useState<FocusId>('auto')
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      const raw = localStorage.getItem('kiva-settings')
      if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) }
    } catch {
      /* storage unavailable */
    }
    return DEFAULT_SETTINGS
  })
  const [heard, setHeard] = useState('')
  // Live notes KIVA whispers while listening — they accumulate like a copilot's
  // margin notes, so you can glance down mid-conversation and keep talking.
  const [notes, setNotes] = useState<ListenNote[]>([])
  // What KIVA is doing while it thinks — surfaced live before the reply lands.
  const [thinkingCue, setThinkingCue] = useState<{ reason: string; accent: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [soundOn, setSoundOn] = useState(() => initSound())
  // Cold-start ritual — KIVA powers on once per browser session.
  const [booting, setBooting] = useState(() => {
    if (settings.ambient?.bootOnLaunch === false) return false
    try {
      return sessionStorage.getItem('kiva-booted') !== '1'
    } catch {
      return false
    }
  })
  // First-run onboarding — shown once, then remembered.
  const [welcomed, setWelcomed] = useState(() => {
    try {
      return localStorage.getItem('kiva-welcomed') === '1'
    } catch {
      return true
    }
  })
  // Contextual coach marks — shown once, right after the welcome closes.
  const [coached, setCoached] = useState(() => {
    try {
      return localStorage.getItem('kiva-coached') === '1'
    } catch {
      return true
    }
  })
  // Focus lenses — lifted here so edits in the ModeManager survive close/reopen.
  // Persisted (and merged by id so new lenses shipped in code still appear).
  const [modes, setModes] = useState<Mode[]>(() => {
    try {
      const raw = localStorage.getItem('kiva-lenses')
      if (raw) {
        const saved = JSON.parse(raw) as Mode[]
        return MODES.map((m) => ({ ...m, ...saved.find((s) => s.id === m.id) }))
      }
    } catch {
      /* storage unavailable */
    }
    return MODES
  })
  const bottomRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  // Handles for the simulated reply's timers, so a "stop" (or a new listening
  // session) can cancel an answer that's still in flight instead of letting it
  // land late and stomp the current state.
  const replyTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  const clearReplyTimers = () => {
    replyTimers.current.forEach(clearTimeout)
    replyTimers.current = []
  }

  const proactiveEntries = useProactiveLog()
  const pendingProactive = proactiveEntries.filter((e) => !e.acted).length

  const operator = OPERATORS.find((o) => o.id === operatorId)!
  // One continuous identity: in AUTO, KIVA detects the register itself; a pinned
  // lens just sharpens it. Either way `activeMode` is the effective register.
  const lastUserText = [...turns].reverse().find((t) => t.role === 'operator')?.segments.find((s) => s.kind === 'text')?.value ?? ''
  const detectedDomain = detectDomain(draft || heard || lastUserText)
  const effectiveModeId = focusId === 'auto' ? detectedDomain : focusId
  const activeMode = modes.find((m) => m.id === effectiveModeId)!
  const isAuto = focusId === 'auto'
  const active = turns.length > 0
  // The live copilot panel (LiveAssist) floats up from the bottom and would
  // collide with the centered core + its rest identifier. When it's on screen we
  // dock the core into the header slot and fade the identifier, clearing the way.
  const copilotLive = listening && activeMode.listen !== 'dictate' && (heard !== '' || notes.length > 0)
  // Dictation has no copilot panel, so docking on the first listen keystroke just
  // clears the stage. Copilot modes keep the centered "escuchando" beat until the
  // live panel actually materializes, then dock to make room for it.
  const coreDocked = active || copilotLive || (listening && activeMode.listen === 'dictate')

  // Pinning a lens proposes sensible audio-source defaults (assist → La sala,
  // coach/dictate → Tu voz). The operator can override afterwards; AUTO leaves
  // the persisted choice untouched. Skip the first mount so we honour storage.
  const lensDefaultsInit = useRef(false)
  useEffect(() => {
    if (!lensDefaultsInit.current) {
      lensDefaultsInit.current = true
      return
    }
    if (focusId === 'auto') return
    const d = defaultAudioSources(activeMode.listen)
    setSys(d.sys)
    setMic(d.mic)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId])
  // Most recent chapter for this tenant — the proactive empty state offers to
  // resume it so a blank console has a one-click way back into context.
  const lastSession = SESSIONS.find((s) => s.operator === operatorId) ?? null

  const seedComposer = (text: string) => {
    setDraft(text)
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // Everything the console can do, as one intent-driven list for the palette.
  const commands = useMemo<Command[]>(() => {
    const cmds: Command[] = [
      // Navegación
      { id: 'nav-hud', group: 'Navegación', label: 'Entrar al HUD de presencia', keywords: 'overlay jarvis flotante', run: () => setView('hud') },
      { id: 'nav-history', group: 'Navegación', label: 'Abrir bitácora de sesiones', keywords: 'historial timeline log', run: () => setHistoryOpen(true) },
      { id: 'nav-memory', group: 'Navegación', label: 'Inspeccionar memoria', keywords: 'hechos decisiones grafo hocma', run: () => setMemoryOpen(true) },
      { id: 'nav-settings', group: 'Navegación', label: 'Configuración del sistema', keywords: 'ajustes preferencias config', run: () => setSettingsOpen(true) },
      { id: 'nav-modes', group: 'Navegación', label: 'Gestor de lentes de enfoque', keywords: 'modos directivas', run: () => setModesOpen(true) },
      { id: 'nav-proactive', group: 'Navegación', label: 'Centro proactivo de KIVA', keywords: 'murmullos observaciones radar log historial', run: () => setProactiveOpen(true) },
      { id: 'nav-style', group: 'Navegación', label: 'Guía de estilo', keywords: 'tokens diseño design', run: () => setView('styleguide') },
      // Enfoque
      {
        id: 'focus-auto',
        group: 'Enfoque',
        label: 'Enfoque adaptativo (AUTO)',
        keywords: 'automatico self',
        active: isAuto,
        run: () => setFocusId('auto'),
      },
      ...modes.map((m) => ({
        id: `focus-${m.id}`,
        group: 'Enfoque',
        label: `Lente: ${m.label}`,
        keywords: `${m.id} enfoque`,
        active: !isAuto && focusId === m.id,
        accent: m.accent,
        run: () => setFocusId(m.id),
      })),
      // Sesión
      {
        id: 'sess-new',
        group: 'Sesión',
        label: 'Nueva línea de tiempo',
        keywords: 'limpiar borrar reset nuevo',
        run: () => newTimeline(),
      },
      {
        id: 'sess-listen',
        group: 'Sesión',
        label: listening ? 'Detener escucha' : 'Iniciar escucha',
        keywords: 'microfono voz stt oir',
        active: listening,
        accent: 'var(--color-emerald-ok)',
        run: () => setListening((v) => !v),
      },
      {
        id: 'sess-focus-composer',
        group: 'Sesión',
        label: 'Enfocar compositor',
        hint: 'Enter',
        keywords: 'escribir consulta prompt',
        run: () => requestAnimationFrame(() => composerRef.current?.focus()),
      },
      // Interlocutor
      ...OPERATORS.map((op) => ({
        id: `op-${op.id}`,
        group: 'Interlocutor',
        label: `Cambiar a ${op.label}`,
        keywords: `${op.tag} operador tenant`,
        active: op.id === operatorId,
        accent: op.accent,
        run: () => setOperatorId(op.id),
      })),
      // Sistema
      {
        id: 'sys-theme',
        group: 'Sistema',
        label: theme === 'dark' ? 'Cambiar a tema Daylight' : 'Cambiar a tema Obsidian',
        keywords: 'tema claro oscuro apariencia',
        run: () => setThemeSynced(theme === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'sys-sound',
        group: 'Sistema',
        label: soundOn ? 'Silenciar señales de audio' : 'Activar señales de audio',
        keywords: 'sonido audio mute silencio cue',
        active: soundOn,
        run: () => toggleSound(),
      },
      // Diagnóstico — demo fault injection (no live backend in this build).
      ...(fault
        ? [
            {
              id: 'diag-recover',
              group: 'Diagnóstico',
              label: 'Restablecer subsistema en fallo',
              keywords: 'recuperar reconectar reintentar recover',
              accent: 'var(--color-emerald-ok)',
              run: () => recoverFault(),
            },
          ]
        : [
            {
              id: 'diag-fault-uplink',
              group: 'Diagnóstico',
              label: 'Simular enlace degradado (demo)',
              keywords: 'fallo error latencia uplink degradado',
              accent: 'var(--color-amber-tac)',
              run: () => injectFault(DEMO_FAULTS.uplink),
            },
            {
              id: 'diag-fault-memory',
              group: 'Diagnóstico',
              label: 'Simular memoria caída (demo)',
              keywords: 'fallo error memoria hocma solo lectura',
              accent: 'var(--color-pink-link)',
              run: () => injectFault(DEMO_FAULTS.memory),
            },
          ]),
    ]
    return cmds
  }, [isAuto, focusId, listening, operatorId, theme, modes, soundOn, fault, recovering])

  // Force Core Obsidian as the master theme on init; purge any stale persisted theme
  useEffect(() => {
    try {
      localStorage.removeItem('theme')
      localStorage.removeItem('kiva-theme')
    } catch {
      /* storage unavailable */
    }
  }, [])

  // Resolve the theme preference into an actual theme. 'system' follows the OS
  // via matchMedia and live-updates when the OS flips; explicit choices win.
  useEffect(() => {
    const pref = settings.appearance.theme
    if (pref !== 'system') {
      setTheme(pref === 'light' ? 'light' : 'dark')
      return
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => setTheme(mq.matches ? 'dark' : 'light')
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.appearance.theme])

  // Apply theme to the document root so token overrides cascade
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  // High-contrast accessibility layer — composes over whichever theme is active.
  useEffect(() => {
    document.documentElement.dataset.contrast = settings.appearance.contrast ?? 'normal'
  }, [settings.appearance.contrast])

  // Persist lens edits so they survive reloads.
  useEffect(() => {
    try {
      localStorage.setItem('kiva-lenses', JSON.stringify(modes))
    } catch {
      /* storage unavailable */
    }
  }, [modes])

  const patchMode = (id: ModeId, patch: Partial<Mode>) =>
    setModes((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)))

  // ── Audio cues ─────────────────────────────────────────────────────
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => clearReplyTimers()
  }, [])
  // listening on/off
  useEffect(() => {
    if (!mounted.current) return
    play(listening ? 'listen-on' : 'listen-off')
  }, [listening])
  // palette open/close
  useEffect(() => {
    if (!mounted.current) return
    play(paletteOpen ? 'open' : 'close')
  }, [paletteOpen])
  // operator switch
  useEffect(() => {
    if (!mounted.current) return
    play('toggle')
    toast(`Interlocutor · ${operator.label}`, { accent: operator.accent })
  }, [operatorId])
  // any panel opening
  const anyPanel = historyOpen || settingsOpen || memoryOpen || modesOpen || proactiveOpen
  useEffect(() => {
    if (!mounted.current) return
    play(anyPanel ? 'open' : 'close')
  }, [anyPanel])
  // lens / focus change
  useEffect(() => {
    if (!mounted.current) return
    play('toggle')
    if (focusId === 'auto') {
      toast('Enfoque adaptativo · KIVA elige el registro', { accent: '#38bdf8' })
    } else {
      const m = modes.find((x) => x.id === focusId)
      if (m) toast(`Lente fijado · ${m.label}`, { accent: m.accent })
    }
  }, [focusId])

  // ── Ambient reactor ────────────────────────────────────────────────
  // The console's power-on hum: runs whenever sound is enabled and the boot has
  // cleared, and spins up/settles with the core's state.
  const reactorOn = soundOn && settings.ambient?.reactor !== false
  useEffect(() => {
    if (reactorOn && !booting) startReactor()
    else stopReactor()
    return () => stopReactor()
  }, [reactorOn, booting])
  useEffect(() => {
    setReactorVolume(settings.ambient?.reactorVolume ?? 0.6)
  }, [settings.ambient?.reactorVolume])
  const REACTOR_LEVEL: Record<CoreState, number> = { idle: 0.12, listening: 0.4, thinking: 0.72, speaking: 0.9 }
  useEffect(() => {
    setReactorLevel(REACTOR_LEVEL[coreState])
  }, [coreState])

  // ── Live telemetry feeding the ambient margins ─────────────────────
  // Real latency comes from the last landed reply; throughput climbs live while
  // KIVA streams, then releases (AmbientField falls back to ambient drift).
  const lastLatencyMs = useMemo(() => {
    const r = [...turns].reverse().find((t) => t.role === 'kiva' && t.inspector)
    return r?.inspector ? Math.round(r.inspector.latency * 1000) : null
  }, [turns])
  const [liveThru, setLiveThru] = useState<number | null>(null)
  useEffect(() => {
    if (coreState !== 'speaking') {
      setLiveThru(null)
      return
    }
    let toks = 0
    const id = setInterval(() => {
      toks += 28 + Math.round(Math.random() * 44)
      setLiveThru(toks)
    }, 300)
    return () => clearInterval(id)
  }, [coreState])

  const setThemeSynced = (next: 'dark' | 'light') => {
    setTheme(next)
    setSettings((s) => ({ ...s, appearance: { ...s.appearance, theme: next } }))
    toast(next === 'dark' ? 'Tema Obsidian' : 'Tema Daylight')
  }

  const toggleSound = () => {
    const on = toggleMuted()
    setSoundOn(on)
    toast(on ? 'Señales de audio activadas' : 'Señales de audio silenciadas', { tone: on ? 'ok' : 'info' })
  }

  const newTimeline = () => {
    setTurns([])
    setActiveSessionId(null)
    setCoreState('idle')
    toast('Nueva línea de tiempo', { tone: 'ok' })
  }

  // Inject a demo subsystem fault so the HUD's degraded language is visible.
  const injectFault = (f: Fault) => {
    setFault(f)
    setRecovering(false)
    play('error')
    toast(`Fallo de subsistema · ${f.kind}`, { tone: 'info', accent: f.severity === 'down' ? '#f472b6' : '#f59e0b' })
  }

  // Recover from the active fault: a brief round-trip, then clear and confirm.
  const recoverFault = () => {
    if (recovering) return
    setRecovering(true)
    setTimeout(() => {
      setRecovering(false)
      setFault(null)
      play('seal')
      toast('Subsistema restablecido', { tone: 'ok' })
    }, 1400)
  }

  // ⌘K / Ctrl+K summons the command palette from anywhere. It also brings you
  // back to the console, so the command spine is always one keystroke away.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setView('console')
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // Simulated STT amplitude + session timer while capturing voice
  useEffect(() => {
    if (!listening) {
      setAmplitude(0)
      setElapsed(0)
      // Return the core to rest when listening ends. Guard against stomping a
      // reply already in flight (send() flips listening off then goes to think).
      setCoreState((s) => (s === 'listening' ? 'idle' : s))
      return
    }
    clearReplyTimers() // a fresh capture supersedes any answer still landing
    setCoreState('listening')
    const amp = setInterval(() => setAmplitude(0.3 + Math.random() * 0.7), 120)
    const clock = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => {
      clearInterval(amp)
      clearInterval(clock)
    }
  }, [listening])

  // Ambient listening engine (mock STT). In assist/coach modes KIVA overhears a
  // live conversation and, for each thing it catches, quietly drops helpful notes
  // on screen — answers to say, action items, corrections — that accumulate as
  // the session runs. Dictation modes skip this (they'd feed the composer).
  useEffect(() => {
    if (!listening) {
      setHeard('')
      setNotes([])
      return
    }
    const session = LISTEN_SESSIONS[effectiveModeId]
    if (activeMode.listen === 'dictate' || !session) return

    let cancelled = false
    const timers: ReturnType<typeof setTimeout>[] = []
    const wait = (ms: number) => new Promise<void>((r) => timers.push(setTimeout(r, ms)))

    setHeard('')
    setNotes([])
    ;(async () => {
      for (const ex of session.exchanges) {
        if (cancelled) return
        // hear it, word by word
        setCoreState('listening')
        setHeard('')
        const words = ex.heard.split(' ')
        for (let i = 1; i <= words.length; i++) {
          if (cancelled) return
          setHeard(words.slice(0, i).join(' '))
          await wait(85)
        }
        await wait(480)
        if (cancelled) return
        // reason about it
        setCoreState('thinking')
        await wait(1100)
        if (cancelled) return
        // whisper the notes, one at a time
        setCoreState('speaking')
        for (const n of ex.notes) {
          if (cancelled) return
          setNotes((prev) => [...prev, n])
          await wait(680)
        }
        await wait(1500)
      }
      if (!cancelled) {
        setHeard('')
        setCoreState('listening')
      }
    })()

    return () => {
      cancelled = true
      timers.forEach(clearTimeout)
    }
  }, [listening, effectiveModeId, activeMode.listen])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [turns])

  // Open a chapter from the logbook. Sessions aren't parallel chats — they're
  // chapters of one continuous mind — so opening one clears the screen for focus,
  // aligns the lens to that chapter's register, and lands a short recap turn so
  // you resume with context instead of a blank stream.
  const openSession = (s: Session) => {
    setActiveSessionId(s.id)
    setListening(false)
    setThinkingCue(null)
    setFocusId(s.domain)
    const mode = modes.find((m) => m.id === s.domain)!
    setTurns([
      {
        id: nextId(),
        role: 'kiva',
        focus: { modeId: s.domain, auto: false, shifted: false },
        inspector: {
          layer: 'L2',
          link: 'Causal Link',
          trust: 1.0,
          latency: 0.4,
          sources: [{ id: `mem://session/${s.id}`, label: `Bitácora · ${s.project}` }],
        },
        segments: [
          {
            kind: 'text',
            value: `Capítulo reabierto: «${s.title}» (${s.turns} turnos · ${s.time}). Retomo el hilo bajo el lente ${mode.label}. Mi memoria (L2) sigue abarcando toda la bitácora — pregunta y continúo desde donde lo dejamos.`,
          },
        ],
      },
    ])
    setCoreState('idle')
    play('seal') // a chapter reopens with content — same seal as a landed reply
    toast(`Capítulo reabierto · ${s.title}`, { accent: mode.accent })
  }

  const send = () => {
    if (coreState === 'thinking') {
      clearReplyTimers() // cancel the answer already scheduled — a real stop
      setCoreState('idle') // stop
      setThinkingCue(null)
      return
    }
    const text = draft.trim()
    if (!text) return

    setListening(false)
    const userId = nextId()
    // Idempotent append — StrictMode double-invokes updaters in dev; guard against
    // re-adding the same turn (which surfaced as duplicate React keys).
    setTurns((t) =>
      t.some((x) => x.id === userId)
        ? t
        : [...t, { id: userId, role: 'operator', operator: operator.label, segments: [{ kind: 'text', value: text }] }],
    )
    setDraft('')
    setCoreState('thinking')
    play('send')

    // How KIVA approaches this turn: in AUTO it self-detects the register from
    // the user's text; a pinned lens forces it. `shifted` = the register changed
    // vs the previous reply (drives the "reenfoqué…" seal).
    const turnModeId = focusId === 'auto' ? detectDomain(text) : focusId
    const prevFocus = [...turns].reverse().find((t) => t.role === 'kiva')?.focus
    const focus = {
      modeId: turnModeId,
      auto: focusId === 'auto',
      shifted: prevFocus ? prevFocus.modeId !== turnModeId : false,
    }
    // Think out loud: while KIVA composes, surface how it's approaching the turn.
    const turnMode = modes.find((m) => m.id === turnModeId)!
    setThinkingCue({
      reason: focus.auto ? FOCUS_REASON[turnModeId] : `aplico el lente «${turnMode.label}» desde mi ADN`,
      accent: focus.auto && turnModeId === 'general' ? '#38bdf8' : turnMode.accent,
    })

    // Simulated cognitive response (mirrors the /message/stream fallback path)
    const replyId = nextId()
    clearReplyTimers()
    replyTimers.current.push(setTimeout(() => {
      setTurns((t) => {
        if (t.some((x) => x.id === replyId)) return t
        return [
        ...t,
        {
          id: replyId,
          role: 'kiva',
          focus,
          streaming: true,
          inspector: {
            layer: 'L2',
            link: 'Causal Link',
            trust: 1.0,
            latency: Number((1.8 + Math.random() * 2).toFixed(1)),
            sources: [
              { id: 'mem://session/context#live', label: 'Contexto de sesión' },
              { id: 'mem://graph/causal#resolve', label: 'Resolución causal' },
            ],
          },
          segments: [
            {
              kind: 'text',
              value:
                'Recuperado desde el grafo causal. La consulta se resolvió contra la vista aislada del operador actual, sin cruzar fronteras de tenant.',
            },
            { kind: 'quote', value: 'La memoria inmutable nunca se reescribe — se versiona.' },
            {
              kind: 'code',
              lang: 'TS',
              value: `const view = graph.resolve(node, operator);
if (view.tenantId !== operator.tenantId) {
  throw new TenantIsolationError(node.id);
}
return causalGate.project(view, operator.trust);`,
            },
          ],
        },
        ]
      })
      setThinkingCue(null)
      setCoreState('speaking')
      play('seal')
      replyTimers.current.push(setTimeout(() => setCoreState((s) => (s === 'speaking' ? 'idle' : s)), 2400))
    }, 1600))
  }

  if (view === 'styleguide') {
    return <StyleGuide onExit={() => setView('console')} />
  }

  if (view === 'hud') {
    return (
      <>
      <HudOverlay
        turns={turns}
        operator={operator}
        coreState={coreState}
        amplitude={amplitude}
        listening={listening}
        onToggleMic={() => setListening((v) => !v)}
        sys={sys}
        mic={mic}
        onSetSource={(s, m) => { setSys(s); setMic(m) }}
        value={draft}
        onChange={setDraft}
        onSubmit={send}
        onExit={() => setView('console')}
        activeMode={activeMode}
        modes={modes}
        isAuto={isAuto}
        onSetMode={(id) => setFocusId(id)}
        onSetAuto={() => setFocusId('auto')}
        heard={heard}
        notes={notes}
        onUseNote={(text) => setDraft(text)}
        latencyMs={lastLatencyMs}
        thru={liveThru}
        fault={fault}
        recovering={recovering}
        onRecoverFault={recoverFault}
        onDismissFault={() => setFault(null)}
        onOpenProactive={() => setProactiveOpen(true)}
        pendingProactive={pendingProactive}
        initialOpacity={settings.overlay.opacity}
        initialDock={settings.overlay.dockSide === 'Left' ? 'left' : 'right'}
      />
      <ProactiveLog
        open={proactiveOpen}
        onClose={() => setProactiveOpen(false)}
        onSeed={(text) => {
          setProactiveOpen(false)
          seedComposer(text)
        }}
      />
      </>
    )
  }

  return (
    <div className="relative min-h-screen bg-obsidian text-ink-100">
      {/* ambient ground — bitone field (sky above · violet memory below) + vignette */}
      <div className="app-ground pointer-events-none fixed inset-0" />

      {/* The instrument the console lives inside — reticle, frame, live telemetry */}
      <AmbientField
        state={coreState}
        active={active}
        latencyMs={lastLatencyMs}
        thru={liveThru}
        intensity={settings.ambient?.fieldIntensity ?? 1}
        fault={fault}
      />

      {/* Left-edge tactical handle — discoverable grip that reveals the memory drawer */}
      <button
        onClick={() => setHistoryOpen(true)}
        onMouseEnter={() => setHistoryOpen(true)}
        className="group fixed top-1/2 left-0 z-20 flex h-24 w-3 -translate-y-1/2 items-center justify-center"
        aria-label="Open sessions"
        title="Sessions — hover or click"
      >
        <span className="h-10 w-[3px] rounded-full bg-hairline-strong transition-all duration-300 group-hover:h-16 group-hover:bg-sky-core/70" />
      </button>

      <FloatingCore active={coreDocked} state={coreState} amplitude={amplitude} />

      <StatusBar
        operator={operator}
        onOperator={setOperatorId}
        coreState={coreState}
        compactCore={coreDocked}
        voiceEnabled={settings.voice.enabled}
        activeMode={activeMode}
        modes={modes}
        isAuto={isAuto}
        onOpenModes={() => setModesOpen(true)}
        onSetAuto={() => setFocusId('auto')}
        onSetMode={(id) => setFocusId(id)}
        theme={theme}
        onToggleTheme={() => setThemeSynced(theme === 'dark' ? 'light' : 'dark')}
        soundOn={soundOn}
        onToggleSound={toggleSound}
        onEnterHud={() => setView('hud')}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenStyleGuide={() => setView('styleguide')}
        onOpenProactive={() => setProactiveOpen(true)}
        pendingCount={pendingProactive}
      />

      <HistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        operator={operator}
        activeSessionId={activeSessionId}
        onOpenSession={openSession}
        onNew={newTimeline}
      />

      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettings={setSettings}
        operator={operator}
        onOperator={setOperatorId}
        onThemeChange={(t) => {
          // Store the preference; the resolver effect applies it (incl. SYSTEM).
          setSettings((s) => ({ ...s, appearance: { ...s.appearance, theme: t } }))
        }}
        onSave={() => {
          try {
            localStorage.setItem('kiva-settings', JSON.stringify(settings))
          } catch {
            /* storage unavailable */
          }
        }}
        onReset={() => {
          setSettings(DEFAULT_SETTINGS)
          setTheme('dark')
          try {
            localStorage.removeItem('kiva-settings')
          } catch {
            /* storage unavailable */
          }
        }}
        onInspectMemory={() => {
          setSettingsOpen(false)
          setMemoryOpen(true)
        }}
      />

      <MemoryInspector open={memoryOpen} onClose={() => setMemoryOpen(false)} operator={operator} />

      <ProactiveLog
        open={proactiveOpen}
        onClose={() => setProactiveOpen(false)}
        onSeed={(text) => {
          setProactiveOpen(false)
          seedComposer(text)
        }}
      />

      <ModeManager
        open={modesOpen}
        onClose={() => setModesOpen(false)}
        activeModeId={effectiveModeId}
        isAuto={isAuto}
        onActivateAuto={() => {
          setFocusId('auto')
          setModesOpen(false)
        }}
        onActivateMode={(id) => {
          setFocusId(id)
          setModesOpen(false)
        }}
        modes={modes}
        onPatchMode={patchMode}
      />

      {active && <ConversationStream turns={turns} modes={modes} />}

      {/* Proactive empty state — only on a truly blank console, and never while
          KIVA is already listening (LiveAssist owns that surface). */}
      {!active && !listening && (
        <EmptyState
          operator={operator}
          focus={focusId}
          activeMode={activeMode}
          lastSession={lastSession}
          onOpenSession={openSession}
          onSeed={seedComposer}
          onListen={() => setListening(true)}
          sys={sys}
          mic={mic}
        />
      )}

      <div ref={bottomRef} />

      {/* Live copilot surface — visible while KIVA is actively listening in an
          assist/coach mode and has something to show. */}
      {listening && activeMode.listen !== 'dictate' && (heard || notes.length > 0) && (
        <LiveAssist
          mode={activeMode}
          source={LISTEN_SESSIONS[effectiveModeId]?.source ?? 'En vivo'}
          heard={heard}
          notes={notes}
          thinking={coreState === 'thinking'}
          onUse={(text) => setDraft(text)}
          onDismiss={() => setListening(false)}
        />
      )}

      {coreState === 'thinking' && thinkingCue && (
        <ThinkingCue reason={thinkingCue.reason} accent={thinkingCue.accent} />
      )}

      <Omnibar
        value={draft}
        onChange={setDraft}
        onSubmit={send}
        operator={operator}
        coreState={coreState}
        listening={listening}
        onToggleMic={() => setListening((v) => !v)}
        sys={sys}
        mic={mic}
        onSetSource={(s, m) => { setSys(s); setMic(m) }}
        elapsed={elapsed}
        inputRef={composerRef}
        onOpenPalette={() => setPaletteOpen(true)}
        placeholder={FOCUS_PLACEHOLDER[focusId]}
        activeMode={activeMode}
        isAuto={isAuto}
      />

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />

      {/* Subsystem fault band — takes the top slot over murmurs when present */}
      {fault && (
        <SystemAlert fault={fault} recovering={recovering} onRecover={recoverFault} onDismiss={() => setFault(null)} />
      )}

      {/* KIVA thinking out loud on a still, blank console — proactive, dismissible */}
      <AmbientMurmur
        active={!active && !listening && coreState === 'idle' && !booting && !fault && settings.ambient?.murmurs !== false}
        onSeed={seedComposer}
      />

      <Toaster />

      {!welcomed && !booting && (
        <Welcome
          onClose={() => {
            setWelcomed(true)
            try {
              localStorage.setItem('kiva-welcomed', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      )}

      {welcomed && !booting && !coached && (
        <CoachMarks
          onDone={() => {
            setCoached(true)
            try {
              localStorage.setItem('kiva-coached', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      )}

      {booting && (
        <BootSequence
          onDone={() => {
            setBooting(false)
            try {
              sessionStorage.setItem('kiva-booted', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      )}
    </div>
  )
}
