import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'

import { useTheme } from '../ThemeContext'
import CognitiveCore from './CognitiveCore'
import { Readout, useLiveTelemetry } from './ConsoleAmbientField'
import { KivaMark } from './KivaMark'
import ListenControl from './ListenControl'
import { faultColor, type Fault } from './SystemAlert'
import {
  REFERENCE_ICON_PROPS,
  REFERENCE_OVERLAY_MODE_TTL,
  PROACTIVE_RESTING,
  type OverlayProactiveEntry,
  ReferenceChevron,
  ReferenceDockIcon,
  ReferenceModeGlyph,
  type OverlayMessage,
} from './OverlayPanel'
import { LENS_META, listenLabel, STATE_UI } from '../lensMeta'
import type { PromptMode } from '../../lib/promptPolicy'

interface TransparentHudViewProps {
  overlayMode: PromptMode
  isAuto: boolean
  onModeChange: (mode: PromptMode) => void
  isListening: boolean
  thinking: boolean
  audioAmplitude: number
  msgs: OverlayMessage[]
  sysAudio: boolean
  micOn: boolean
  onSetSource: (sys: boolean, mic: boolean) => void
  onListenToggle: () => void
  textInput: string
  onTextInput: (value: string) => void
  onSendText: () => void
  /** Preferencias Settings › OVERLAY aplicadas en vivo (V3). */
  overlayPrefs?: {
    dockSide: 'left' | 'right'
    messageFontSize: number
    enableAnimations: boolean
    enableRoleColors: boolean
    showWaitingIndicator: boolean
  }
  /** Captura adjunta con consentimiento: franja revisable sobre el dock. */
  capturePreview?: string | null
  onAttachCapture?: () => void
  onRemoveCapture?: () => void
  /** Stop real: cancela stream/TTS/síntesis del turno en vuelo (FASE 3.9). */
  onStopText?: () => void
  speaking: boolean
  onSpeakLast: () => void
  opacity: number
  onCycleOpacity: () => void
  ghost: boolean
  onToggleGhost: () => void
  onDraggingChange: (dragging: boolean) => void
  runtimeTitle: string
  onZoomReset: () => void
  onBackToPanel: () => void
  /** active system fault — drives FAULT/DEGRADED telemetry (default null) */
  fault?: Fault | null
  /** unacted proactive observations — renders the radar badge (default 0) */
  pendingCount?: number
  /** open KIVA's proactive center; falls back to rotating the resting pulse */
  onOpenProactive?: () => void
  /** observaciones proactivas REALES compuestas por el padre (memoria/enlace/última respuesta) */
  proactiveItems?: OverlayProactiveEntry[]
  /** interlocutor REAL del runtime (footer) */
  operatorLabel?: string
  /** meta REAL del motor de memoria (footer: dims · local/remoto) */
  memoryMeta?: { dimensions: number; onnx: boolean } | null
  /** proyecta tarjetas del dock al campo holográfico (datos reales del bridge) */
  onDockAction?: (id: string) => void
  /** fija la observación proactiva actual como tarjeta (mock: Fijar en tu campo) */
  onPinProactive?: (item: { tag: string; text: string; color: string }) => void
  /** latencia REAL del último turno del HUD (telemetría) */
  telemetryLatencyMs?: number | null
  /** throughput REAL medido del último turno (telemetría) */
  telemetryThru?: number | null
    /** rectángulo visual del panel — ancla los rayos de proyección */
  onPanelRectChange?: (rect: { x: number; y: number; width: number; height: number } | null) => void
  /** return the focus to Adaptativo (auto) */
  onSetAuto?: () => void
  /** collect (clear) the turns gathered this listen session */
  onCollectNotes?: () => void
}

/**
 * HUD del overlay transparente en desktop — el panel flotante del mock
 * (HudOverlay) montado sobre la ventana click-through de Electron. Toda la
 * maquinaria es la real del runtime: escucha de audio, voz, chat con backend,
 * passthrough dinámico por zonas y modo fantasma con click-through total.
 */
export default function TransparentHudView({
  overlayMode,
  isAuto,
  onModeChange,
  isListening,
  thinking,
  audioAmplitude,
  msgs,
  sysAudio,
  micOn,
  onSetSource,
  onListenToggle,
  textInput,
  onTextInput,
  onSendText,
  capturePreview,
  overlayPrefs,
  onAttachCapture,
  onRemoveCapture,
  onStopText,
  speaking,
  onSpeakLast,
  opacity,
  onCycleOpacity,
  ghost,
  onToggleGhost,
  onDraggingChange,
  runtimeTitle,

  onBackToPanel,
  fault = null,
  pendingCount = 0,
  onOpenProactive,
  proactiveItems = [],
  telemetryLatencyMs = null,
  telemetryThru = null,
  operatorLabel = 'owner',
  memoryMeta = null,
  onDockAction,
  onPinProactive,
  onPanelRectChange,
  onSetAuto,
  onCollectNotes,
}: TransparentHudViewProps) {
  const { theme } = useTheme()
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [anchor, setAnchor] = useState<'center' | 'right' | 'left'>(() =>
    overlayPrefs?.dockSide === 'left' ? 'left' : overlayPrefs?.dockSide === 'right' ? 'right' : 'center',
  )
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null)
  // Sincronizar dockSide SOLO si el usuario no ha arrastrado el panel.
  // Ajuste de estado DURANTE el render (patrón React sin effect ni refs en
  // render), respetando las reglas react-hooks 7.x.
  const [lastDockSide, setLastDockSide] = useState<'left' | 'right' | undefined>(overlayPrefs?.dockSide)
  if (!panelPos && overlayPrefs?.dockSide !== lastDockSide) {
    setLastDockSide(overlayPrefs?.dockSide)
    setAnchor(overlayPrefs?.dockSide === 'left' ? 'left' : overlayPrefs?.dockSide === 'right' ? 'right' : 'center')
  }
  const statusColor = (color: string) => (overlayPrefs?.enableRoleColors === false ? 'var(--color-ink-400)' : color)
  const motionEnabled = overlayPrefs?.enableAnimations !== false
  const messageFont = Math.max(11, Math.min(20, overlayPrefs?.messageFontSize ?? 13))
  const [dragging, setDragging] = useState(false)
  const dragOriginRef = useRef<{ px: number; py: number; bx: number; by: number } | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const chipRef = useRef<HTMLButtonElement | null>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number } | null>(null)
  const telemetry = useLiveTelemetry(telemetryLatencyMs, telemetryThru, null)
  const state = isListening ? 'listening' : thinking ? 'thinking' : 'idle'
  const stateColor = isListening ? theme.success : thinking ? theme.warning : theme.primary
  const stateLabel = STATE_UI[state].label
  const lens = LENS_META[overlayMode]
  // Listening is a *general* capability — the lens only shapes what KIVA does
  // with what it hears: assist/coach whisper live notes, dictate is plain dictation.
  const copiloting = lens.listen !== 'dictate'
  const listenSource = sysAudio && micOn ? 'Sala + voz' : sysAudio ? 'La sala' : micOn ? 'Tu voz' : 'En vivo'
  const resting = !isListening && !thinking && msgs.length === 0
  const proactive = proactiveItems.length > 0 ? proactiveItems[pulse % proactiveItems.length] : PROACTIVE_RESTING

  // Rectángulo visual del panel (incluye el zoom del wrapper): ancla los rayos
  // de proyección de las tarjetas frescas del campo holográfico.
  useEffect(() => {
    if (!onPanelRectChange) return
    const report = () => {
      const rect = panelRef.current?.getBoundingClientRect()
      onPanelRectChange(rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null)
    }
    report()
    const id = window.setInterval(report, 700)
    window.addEventListener('resize', report)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('resize', report)
      onPanelRectChange(null)
    }
  }, [onPanelRectChange])
  const caption = isListening
    ? textInput || 'te escucho…'
    : thinking
      ? 'consultando el grafo causal…'
      : ''
  const lastMessage = msgs.length > 0 ? msgs[msgs.length - 1] : null
  const linkFault = fault && (fault.kind === 'uplink' || fault.kind === 'memory') ? fault : null

  useEffect(() => {
    if (!resting || proactiveItems.length < 2) return
    const timer = window.setInterval(() => setPulse((value) => (value + 1) % proactiveItems.length), 5200)
    return () => window.clearInterval(timer)
  }, [resting, proactiveItems.length])

  useEffect(() => {
    onDraggingChange(dragging)
  }, [dragging, onDraggingChange])

  // Lens menu floats anchored to the chip, flipping upward when there's no room
  // below. Coordinates are relative to the overlay container — never the viewport:
  // the panel lives inside a scale() wrapper, so body-portaled fixed menus would
  // land outside the zoom space.
  const toggleModeMenu = () => {
    if (modeOpen) {
      setModeOpen(false)
      return
    }
    const chip = chipRef.current
    const root = rootRef.current
    if (chip && root) {
      const cr = chip.getBoundingClientRect()
      const rr = root.getBoundingClientRect()
      const spaceBelow = rr.bottom - cr.bottom - 16
      const spaceAbove = cr.top - rr.top - 16
      const flip = spaceBelow < 260 && spaceAbove > spaceBelow
      setMenuPos({
        left: cr.left + cr.width / 2 - rr.left,
        top: flip ? undefined : cr.bottom - rr.top + 8,
        bottom: flip ? rr.bottom - cr.top + 8 : undefined,
        maxH: Math.max(180, Math.min(360, flip ? spaceAbove : spaceBelow)),
      })
    }
    setModeOpen(true)
  }

  useEffect(() => {
    if (!modeOpen) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || chipRef.current?.contains(t)) return
      setModeOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModeOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [modeOpen])

  // Screen deltas are normalized into the container's local space: the overlay
  // renders inside a scale() zoom wrapper, so raw clientX/Y would move the panel
  // at the wrong speed for any zoom level other than 100%.
  const localPointer = (clientX: number, clientY: number) => {
    const root = rootRef.current
    const rootRect = root?.getBoundingClientRect()
    if (!root || !rootRect || root.clientWidth <= 0) return null
    const s = rootRect.width / root.clientWidth
    return {
      x: (clientX - rootRect.left) / s,
      y: (clientY - rootRect.top) / s,
    }
  }

  const startPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (ghost) return
    if ((event.target as HTMLElement).closest('button, select, input, form, [data-no-drag="true"]')) return
    const rect = panelRef.current?.getBoundingClientRect()
    const origin = localPointer(event.clientX, event.clientY)
    if (!rect || !origin) return
    const rootRect = rootRef.current?.getBoundingClientRect()
    if (!rootRect) return
    const s = rootRect.width / (rootRef.current?.clientWidth || 1)
    const bx = (rect.left - rootRect.left) / s
    const by = (rect.top - rootRect.top) / s
    dragOriginRef.current = { px: origin.x, py: origin.y, bx, by }
    setPanelPos({ x: bx, y: by })
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const movePanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current
    if (!origin || !dragging) return
    const pointer = localPointer(event.clientX, event.clientY)
    if (!pointer) return
    setPanelPos({
      x: origin.bx + (pointer.x - origin.px),
      y: origin.by + (pointer.y - origin.py),
    })
  }

  const endPanelDrag = () => {
    dragOriginRef.current = null
    setDragging(false)
  }

  const panelPositionStyle: CSSProperties = panelPos
    ? { left: panelPos.x, top: panelPos.y }
    : anchor === 'center'
      ? { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }
      : anchor === 'right'
        ? { right: 20, top: '50%', transform: 'translateY(-50%)' }
        : { left: 20, top: '50%', transform: 'translateY(-50%)' }

  const chromeButton = 'flex size-6 items-center justify-center rounded-md text-ink-600 opacity-45 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-sky-core/60 focus-visible:outline-none active:scale-90'

  return (
    <div ref={rootRef} className="relative h-full w-full overflow-hidden">
      <div className="pointer-events-none fixed inset-3 z-0" style={{ animation: 'reticle-breathe 6s ease-in-out infinite' }}>
        {([['top-0 left-0', 'M0 16 L0 0 L16 0'], ['top-0 right-0', 'M0 0 L16 0 L16 16'], ['bottom-0 left-0', 'M0 0 L0 16 L16 16'], ['bottom-0 right-0', 'M16 0 L16 16 L0 16']] as const).map(([position, path]) => (
          <svg key={position} className={`absolute ${position}`} width="16" height="16" viewBox="0 0 16 16">
            <path d={path} fill="none" stroke={stateColor} strokeWidth={1.25} strokeLinecap="round" opacity={0.4} />
          </svg>
        ))}
      </div>

      <div className="pointer-events-none fixed top-6 left-6 z-0 flex flex-col gap-2">
        <Readout
          label="UPLINK"
          value={linkFault ? (linkFault.severity === 'down' ? 'FAULT' : 'DEGRADED') : 'LOCAL'}
          color={linkFault ? faultColor(linkFault.severity) : stateColor}
        />
        <Readout label="LAT" value={telemetry.lat} color={stateColor} />
        <Readout label="THRU" value={telemetry.thru} color={stateColor} />
      </div>
      <div className="pointer-events-none fixed bottom-6 left-6 z-0 flex flex-col gap-2">
        <Readout
          label="MEM·v6"
          value={fault?.kind === 'memory' ? 'READ-ONLY' : 'HOCMA · DUAL-TENANT'}
          color={fault?.kind === 'memory' ? faultColor(fault.severity) : '#a78bfa'}
        />
        <Readout label="COH" value={telemetry.coh} color="#10b981" />
        <Readout label="CHRONO" value={telemetry.clock} color={stateColor} />
      </div>

      <div
        ref={panelRef}
        data-overlay-interactive={!ghost || undefined}
        onPointerDown={startPanelDrag}
        onPointerMove={movePanelDrag}
        onPointerUp={endPanelDrag}
        onPointerCancel={endPanelDrag}
        className="group/hud absolute z-10 flex w-[372px] select-none flex-col overflow-hidden rounded-[26px] border bg-surface/75 shadow-e4 backdrop-blur-2xl"
        style={{
          ...panelPositionStyle,
          maxHeight: 'calc(100% - 24px)',
          opacity: (opacity / 100) * (ghost ? 0.5 : 1),
          cursor: dragging ? 'grabbing' : 'grab',
          borderColor: dragging ? `color-mix(in srgb, ${stateColor} 40%, transparent)` : 'var(--color-hairline)',
          boxShadow: dragging
            ? `0 60px 160px -20px var(--shadow-drop), 0 0 0 1px color-mix(in srgb, ${stateColor} 27%, transparent)`
            : undefined,
          transform: dragging ? 'scale(1.015)' : undefined,
          transitionProperty: dragging
            ? 'opacity, border-color, box-shadow, transform'
            : 'opacity, border-color, left, top, right, box-shadow, transform',
          transitionDuration: dragging ? '260ms' : '500ms',
          transitionTimingFunction: dragging ? 'cubic-bezier(0.22,1,0.36,1)' : undefined,
        }}
      >
        {/* holographic backdrop — subtle wash + instrument dot grid, masked to
            the center so it reads as depth over the transparent window */}
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(80% 55% at 50% 0%, rgba(56,189,248,0.05), transparent 60%)' }} />
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
            backgroundSize: '40px 40px',
            color: 'var(--color-ink-100)',
            opacity: 0.02,
            WebkitMaskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
            maskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
          }}
        />

        {ghost ? (
          <div
            data-overlay-interactive="true"
            className="absolute top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full border border-hairline bg-obsidian/70 px-2 py-0.5 font-mono text-[8px] tracking-[0.24em] text-ink-400 backdrop-blur"
            title="Modo fantasma · click-through activo (el escritorio recibe el mouse)"
          >
            GHOST · ESC PARA VOLVER
          </div>
        ) : null}
        <div className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, opacity: 0.6 }} />

        {/* recede-able chrome: identity + window controls (dim until hover) */}
        <div className="flex items-center justify-between px-4 pt-3" data-no-drag="true">
          <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-ink-400">
            <KivaMark size={16} color={stateColor} />
            KIVA
            {/* drag affordance — hints the panel is grabbable, brightens on hover/drag */}
            <span
              className="flex gap-[3px] transition-opacity duration-300"
              style={{ opacity: dragging ? 1 : undefined }}
              title="Arrastra desde cualquier zona libre · suéltalo para fijar"
            >
              <span className="grid grid-cols-2 gap-[2.5px] opacity-40 group-hover/hud:opacity-70">
                {Array.from({ length: 6 }).map((_, index) => (
                  <span key={index} className="size-[2px] rounded-full bg-ink-400" />
                ))}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-0.5 opacity-60 transition-opacity duration-300 group-hover/hud:opacity-100">
            <button
              type="button"
              onClick={() => setAnchor((value) => (value === 'center' ? 'right' : value === 'right' ? 'left' : 'center'))}
              title={anchor === 'center' ? 'Anclar a la derecha' : anchor === 'right' ? 'Anclar a la izquierda' : 'Centrar panel'}
              aria-label={anchor === 'center' ? 'Anclar a la derecha' : anchor === 'right' ? 'Anclar a la izquierda' : 'Centrar panel'}
              className={chromeButton}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}>
                {anchor === 'right' ? (<><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M21 5v14" /></>) : (<><rect x="7" y="5" width="14" height="14" rx="2" /><path d="M3 5v14" /></>)}
              </svg>
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (onOpenProactive) onOpenProactive()
                  else setPulse((value) => (value + 1) % Math.max(1, proactiveItems.length))
                }}
                title={pendingCount > 0 ? `Centro proactivo · ${pendingCount} sin accionar` : 'Centro proactivo'}
                aria-label={pendingCount > 0 ? `Centro proactivo · ${pendingCount} sin accionar` : 'Centro proactivo'}
                className={chromeButton}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}>
                  <circle cx="12" cy="12" r="2" />
                  <path d="M12 12 20 6" />
                  <path d="M12 4a8 8 0 0 1 8 8" opacity="0.55" />
                  <path d="M12 7a5 5 0 0 1 5 5" opacity="0.8" />
                </svg>
              </button>
              {pendingCount > 0 && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-[13px] min-w-[13px] items-center justify-center rounded-full px-[3px] font-mono text-[8px] font-semibold leading-[13px] text-obsidian tabular-nums"
                  style={{ backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 8px rgba(56,189,248,0.8)' }}
                >
                  {pendingCount > 9 ? '9+' : pendingCount}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onCycleOpacity}
              title={`Opacidad del panel · ${opacity}%`}
              aria-label="Opacidad del panel"
              className={chromeButton}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none" /></svg>
            </button>
            <button
              type="button"
              onClick={onToggleGhost}
              title="Modo fantasma (click-through)"
              aria-label="Modo fantasma"
              aria-pressed={ghost}
              className={chromeButton}
              style={ghost ? { color: 'var(--color-sky-core)', backgroundColor: 'rgba(56,189,248,0.12)', opacity: 1 } : undefined}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M6 20V9a6 6 0 0 1 12 0v11l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5Z" /><path d="M9.5 10h.01M14.5 10h.01" /></svg>
            </button>
            {onAttachCapture ? (
              <button
                type="button"
                onClick={onAttachCapture}
                disabled={thinking || speaking}
                title="Adjuntar captura con consentimiento"
                aria-label="Adjuntar captura de pantalla"
                className={chromeButton}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M4 7h3l2-2h6l2 2h3v12H4V7z" strokeLinejoin="round" /><circle cx="12" cy="13" r="3.2" /></svg>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onBackToPanel}
              title="Expandir a consola"
              aria-label="Volver al panel principal"
              className={chromeButton}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" /></svg>
            </button>
          </div>
        </div>

        {/* THE PRESENCE — core with a breathing state halo */}
        <div className="relative flex flex-col items-center px-6 pt-2 pb-1" data-no-drag="true">
          <div className="pointer-events-none absolute top-0 size-36 rounded-full" style={{ background: `radial-gradient(circle, color-mix(in srgb, ${stateColor} 13%, transparent), transparent 68%)`, animation: motionEnabled ? 'halo-pulse 3.4s ease-in-out infinite' : 'none' }} />
          <CognitiveCore size={88} state={state} amplitude={audioAmplitude} />

          {/* mode chip + live state, read at a glance */}
          <div className="relative z-10 mt-3 flex items-center gap-2" data-no-drag="true">
            <button
              ref={chipRef}
              type="button"
              onClick={toggleModeMenu}
              className="flex items-center gap-1.5 rounded-full border border-hairline py-1 pr-2 pl-2.5 font-mono text-[10px] tracking-[0.1em] transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] active:scale-95"
            >
              <span style={{ color: lens.accent }}><ReferenceModeGlyph id={overlayMode} /></span>
              {isAuto && <span className="text-ink-600">Auto ·</span>}
              <span className="text-ink-100">{lens.label}</span>
              <span className="text-ink-600"><ReferenceChevron open={modeOpen} /></span>
            </button>
            <span className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.22em] uppercase" style={{ color: stateColor }}>
              <span className="size-1 rounded-full" style={{ backgroundColor: stateColor, boxShadow: `0 0 6px ${stateColor}` }} />
              {stateLabel}
            </span>
          </div>
        </div>

        {/* glanceable status strip — one line that changes with KIVA's state */}
        <div className="flex min-h-[46px] items-center justify-center px-5 pb-1 text-center" style={{ cursor: 'auto' }} data-no-drag="true">
          {isListening ? (
            <p key={caption || 'listen'} className="flex max-w-full items-center justify-center gap-2 font-mono text-[12px] leading-snug tracking-[0.01em]" style={{ animation: motionEnabled ? 'caption-rise 240ms ease both' : 'none' }}>
              <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((index) => (
                  <span key={index} className="w-[2px] rounded-full" style={{ height: '100%', transformOrigin: 'bottom', backgroundColor: copiloting ? lens.accent : 'var(--color-emerald-ok)', opacity: 0.85, animation: `eq-bounce ${0.5 + index * 0.13}s ease-in-out infinite` }} />
                ))}
              </span>
              {copiloting && (
                <span className="shrink-0 tracking-[0.16em] uppercase" style={{ color: lens.accent, fontSize: '9px' }}>{listenSource} ›</span>
              )}
              <span className="min-w-0 truncate" style={{ color: 'var(--color-ink-100)' }}>{caption}</span>
            </p>
          ) : thinking ? (
            overlayPrefs?.showWaitingIndicator === false ? <span /> : (
            <p className="font-mono text-[11px] tracking-[0.1em] text-ink-400" style={{ animation: motionEnabled ? 'caption-rise 240ms ease both' : 'none' }}>
              consultando el grafo causal…
            </p>
            )
          ) : lastMessage ? (
            // last turn readout — tap reads it with KIVA's voice (real TTS)
            <button
              type="button"
              onClick={onSpeakLast}
              title={speaking ? 'Detener voz' : 'Leer última respuesta con voz KIVA'}
              className="group/pro flex max-w-full items-center gap-2 rounded-full px-2 py-1 transition-colors duration-200 hover:bg-white/[0.04]"
              style={{ animation: motionEnabled ? 'caption-rise 240ms ease both' : 'none' }}
            >
              <span className="relative flex size-1.5 shrink-0">
                <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ backgroundColor: speaking ? 'var(--color-emerald-ok)' : lastMessage.role === 'ai' ? '#38bdf8' : proactive.color }} />
                <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: speaking ? 'var(--color-emerald-ok)' : lastMessage.role === 'ai' ? '#38bdf8' : proactive.color }} />
              </span>
              <span className="shrink-0 font-mono text-[8px] uppercase tracking-[0.18em]" style={{ color: speaking ? 'var(--color-emerald-ok)' : lastMessage.role === 'ai' ? '#38bdf8' : proactive.color }}>
                {speaking ? 'voz' : lastMessage.role === 'ai' ? 'kiva' : 'tú'}
              </span>
              <span className="truncate text-ink-300 group-hover/pro:text-ink-100" style={{ fontSize: messageFont }}>
                {speaking ? 'leyendo respuesta — toca para detener' : lastMessage.content}
              </span>
            </button>
          ) : (
            // proactive presence — KIVA speaks first, rotating what matters now.
            // Tap pins the observation into the holographic field (mock: Fijar en tu campo).
            <button
              key={pulse}
              type="button"
              onClick={() => (onPinProactive ? onPinProactive(proactive) : setPulse((value) => (value + 1) % Math.max(1, proactiveItems.length)))}
              title={onPinProactive ? 'Fijar en tu campo' : 'Siguiente observación'}
              className="group/pro flex max-w-full items-center gap-2 rounded-full px-2 py-1 transition-colors duration-200 hover:bg-white/[0.04]"
              style={{ animation: 'caption-rise 420ms ease both' }}
            >
              <span className="relative flex size-1.5 shrink-0">
                <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ backgroundColor: proactive.color }} />
                <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: proactive.color }} />
              </span>
              <span className="shrink-0 font-mono text-[8px] tracking-[0.18em]" style={{ color: proactive.color }}>{proactive.tag}</span>
              <span className="truncate text-ink-300 group-hover/pro:text-ink-100" style={{ fontSize: messageFont, color: statusColor('var(--color-ink-300)') }}>{proactive.text}</span>
            </button>
          )}
        </div>

        {/* live listen ribbon — while hearing, a slim readout + collect action */}
        {isListening && (
          <div className="flex items-center justify-center gap-2 px-5 pb-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600" style={{ cursor: 'auto' }} data-no-drag="true">
            <span style={{ color: copiloting ? lens.accent : 'var(--color-emerald-ok)' }}>
              {copiloting ? `${listenLabel(lens.listen).toUpperCase()} · A LA ESCUCHA` : 'DICTADO EN CURSO'}
            </span>
            {msgs.length > 0 && onCollectNotes && (
              <>
                <span className="text-ink-700">·</span>
                <span className="text-ink-400">{msgs.length} nota{msgs.length > 1 ? 's' : ''}</span>
                <button type="button" onClick={onCollectNotes} className="rounded-md px-1.5 py-0.5 text-ink-600 transition-colors hover:bg-white/[0.06] hover:text-ink-100">RECOGER</button>
              </>
            )}
          </div>
        )}

        {/* system dock — every subsystem, one tap */}
        <div className="flex items-center justify-between gap-1 border-t border-hairline px-3 py-2" style={{ cursor: 'auto' }} data-no-drag="true">
          {([['memory', 'Memoria', '#38bdf8'], ['profile', 'Perfil', '#a78bfa'], ['tasks', 'Tareas', '#f59e0b'], ['log', 'Bitácora', '#10b981'], ['graph', 'Grafo causal', '#f472b6']] as const).map(([id, label, color]) => (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => onDockAction?.(id)}
              className="group/dock flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-ink-600 transition-all duration-200 hover:bg-white/[0.05] active:scale-90"
            >
              <span className="transition-colors duration-200 group-hover/dock:text-[var(--dc)]" style={{ '--dc': color } as CSSProperties}><ReferenceDockIcon id={id} /></span>
              <span className="font-mono text-[8px] tracking-[0.12em] transition-colors duration-200 group-hover/dock:text-ink-100">{label}</span>
            </button>
          ))}
        </div>

        {/* Franja de captura adjunta (FASE 3.9 en el HUD): revisable,
            la imagen viaja SOLO en el próximo turno del HUD */}
        {capturePreview ? (
          <div className="flex items-center gap-3 border-b border-hairline px-3 py-2" style={{ cursor: 'auto' }} data-no-drag="true">
            <img
              src={`data:image/png;base64,${capturePreview}`}
              alt="Captura de pantalla adjunta para el próximo turno"
              className="h-12 w-20 rounded object-cover"
            />
            <div className="min-w-0">
              <p className="font-mono text-[9.5px] tracking-[0.16em] text-sky-core">CAPTURA ADJUNTA</p>
              <p className="truncate font-mono text-[10px] text-ink-600">Solo el próximo turno</p>
            </div>
            <button
              type="button"
              onClick={onRemoveCapture}
              title="Retirar captura"
              aria-label="Retirar captura adjunta"
              className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-600 transition-colors hover:text-rose-warn"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        ) : null}

        {/* voice-first input — push-to-talk primary, keyboard on demand */}
        <div className="border-t border-hairline p-3" style={{ cursor: 'auto' }} data-no-drag="true">
          {keyboardOpen ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                // Enter jamás detiene: solo envía con texto y sin turno en vuelo
                const busy = thinking || speaking
                if (!busy && textInput.trim()) onSendText()
              }}
              className="rounded-2xl border border-hairline bg-surface-deep/60 px-3 py-2 transition-colors duration-200 focus-within:border-sky-core/40 focus-within:shadow-[0_0_0_1px_rgba(56,189,248,0.18)]"
            >
              {textInput.length === 0 ? (
                <div className="grid grid-cols-[minmax(0,1fr)_2.25rem_2.25rem] items-center gap-2">
                  <textarea
                    autoFocus
                    rows={1}
                    value={textInput}
                    onChange={(event) => onTextInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setKeyboardOpen(false)
                      if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        const busy = thinking || speaking
                        if (!busy && textInput.trim()) onSendText()
                      }
                    }}
                    placeholder={`Consulta · ${lens.label}…`}
                    ref={(el) => {
                      if (!el) return
                      el.style.height = '0px'
                      el.style.height = `${Math.min(96, Math.max(36, el.scrollHeight))}px`
                    }}
                    wrap="off"
                    className="min-h-[36px] w-full resize-none overflow-hidden bg-transparent py-1.5 text-[13px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
                    aria-label="Mensaje para KIVA"
                  />
                  <button type="button" onClick={() => setKeyboardOpen(false)} title="Volver a voz" aria-label="Volver a voz" className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-600 transition-all hover:bg-white/[0.06] hover:text-ink-100 active:scale-90">
                    <svg width="14" height="14" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 18v3M8 21h8M5 6h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 12h8" /></svg>
                  </button>
                  <HudSendStopButton busy={thinking || speaking} hasText={textInput.trim().length > 0} onStopText={onStopText} />
                </div>
              ) : (
                <>
                  <textarea
                    autoFocus
                    rows={1}
                    value={textInput}
                    onChange={(event) => onTextInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setKeyboardOpen(false)
                      if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        const busy = thinking || speaking
                        if (!busy && textInput.trim()) onSendText()
                      }
                    }}
                    placeholder={`Consulta · ${lens.label}…`}
                    ref={(el) => {
                      if (!el) return
                      const max = window.innerWidth >= 640 ? 128 : 96
                      el.style.height = '0px'
                      el.style.height = `${Math.min(max, Math.max(36, el.scrollHeight))}px`
                    }}
                    wrap="soft"
                    className="min-h-[36px] w-full resize-none bg-transparent py-1.5 text-[13px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
                    aria-label="Mensaje para KIVA"
                  />
                  <div className="flex items-center gap-2 border-t border-hairline pt-1.5">
                    <span className="font-mono text-[8px] tracking-[0.14em] text-ink-600">⇧ENTER · SALTO</span>
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      <button type="button" onClick={() => setKeyboardOpen(false)} title="Volver a voz" aria-label="Volver a voz" className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink-600 transition-all hover:bg-white/[0.06] hover:text-ink-100 active:scale-90">
                        <svg width="14" height="14" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 18v3M8 21h8M5 6h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 12h8" /></svg>
                      </button>
                      <HudSendStopButton busy={thinking || speaking} hasText={textInput.trim().length > 0} onStopText={onStopText} />
                    </div>
                  </div>
                </>
              )}
            </form>
          ) : (
            <div className="flex items-center gap-2">
              {/* one intelligent listen control — press to talk (source known
                  from the lens); the caret is the quiet source override */}
              <ListenControl variant="full" listening={isListening} onToggle={onListenToggle} sys={sysAudio} mic={micOn} onSetSource={onSetSource} />
              <button type="button" onClick={() => setKeyboardOpen(true)} title="Escribir" aria-label="Escribir" className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-95">
                <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></svg>
              </button>
              {onAttachCapture ? (
                <button type="button" onClick={onAttachCapture} title="Adjuntar captura con consentimiento" aria-label="Adjuntar captura de pantalla" className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all duration-200 hover:border-sky-core/40 hover:bg-white/[0.05] hover:text-sky-core active:scale-95">
                  <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M4 7h3l2-2h6l2 2h3v12H4V7z" strokeLinejoin="round" /><circle cx="12" cy="13" r="3.2" /></svg>
                </button>
              ) : null}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-between border-t border-hairline px-4 py-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600"
          style={{ cursor: 'auto' }}
          data-no-drag="true"
          title={runtimeTitle}
        >
          <span>ctx {REFERENCE_OVERLAY_MODE_TTL[overlayMode] ?? '2 d'} · {lens.lang}</span>
          <span className="flex items-center gap-1"><span className="size-1 rounded-full" style={{ backgroundColor: '#38bdf8' }} />{operatorLabel}</span>
          <span>{memoryMeta ? `${memoryMeta.dimensions}d · ${memoryMeta.onnx ? 'local' : 'remoto'}` : 'mem · —'}</span>
        </div>
      </div>

      {/* lens menu — floats anchored to the chip, flips upward when cramped */}
      {modeOpen && menuPos && (
        <div
          ref={menuRef}
          data-overlay-interactive="true"
          className="absolute z-[60] flex w-60 -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-hairline bg-surface/95 shadow-e3 backdrop-blur-2xl"
          style={{ left: menuPos.left, top: menuPos.top, bottom: menuPos.bottom, maxHeight: menuPos.maxH, animation: 'rise-in 180ms ease' }}
        >
          {/* Adaptive default — pinned; KIVA detects the register itself */}
          <div className="shrink-0 p-1">
            <button
              type="button"
              onClick={() => { onSetAuto?.(); setModeOpen(false) }}
              className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
              style={{ backgroundColor: isAuto ? 'rgba(56,189,248,0.10)' : 'transparent' }}
            >
              <span className="text-sky-core">
                <svg width="12" height="12" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" /></svg>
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
            {Object.values(LENS_META).map((m) => {
              const on = !isAuto && m.id === overlayMode
              const whispers = m.listen !== 'dictate'
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { onModeChange(m.id); setModeOpen(false) }}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
                  style={{ backgroundColor: on ? 'rgba(255,255,255,0.05)' : 'transparent' }}
                >
                  <span style={{ color: m.accent }}><ReferenceModeGlyph id={m.id} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[11px] text-ink-100">{m.label}</span>
                      {whispers && (
                        <span title="Copiloto en vivo — deja notas mientras escucha" style={{ color: m.accent }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M6 9a6 6 0 0 1 12 0c0 3-2 4-2 7a2 2 0 0 1-4 0" /><path d="M6 9c-1.5 0-2 1-2 2.5S5 14 6 14" /></svg>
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
        </div>
      )}
    </div>
  )
}


/** Botón Send/Stop del HUD (revisión U3.1): ámbar+cuadrado con turno en
 *  vuelo (click = onStopText), azul flecha para enviar; jamás envía vacío. */
export function HudSendStopButton({
  busy,
  hasText,
  onStopText,
}: {
  busy: boolean
  hasText: boolean
  onStopText?: () => void
}) {
  const disabled = !hasText && !busy
  if (busy) {
    return (
      <button
        type="button"
        aria-label="Stop"
        title="Detener turno"
        onClick={() => onStopText?.()}
        className="flex size-9 shrink-0 items-center justify-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95"
        style={{ backgroundColor: 'var(--color-amber-tac)' }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
      </button>
    )
  }
  return (
    <button
      type="submit"
      aria-label="Enviar mensaje"
      disabled={disabled}
      className="flex size-9 shrink-0 items-center justify-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95 disabled:opacity-30"
      style={{ backgroundColor: 'var(--color-sky-core)' }}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS} strokeWidth={2}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    </button>
  )
}
