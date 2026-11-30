import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTheme } from '../ThemeContext'
import ListenControl from './ListenControl'

/**
 * TacticalOmnibar — compositor elástico del prototipo (auditoría FASE 3.8):
 *   · vacío: UNA línea compacta en grid (36px, wrap off, iconOnly)
 *   · con texto: DOS líneas — textarea elástico arriba (36..128px <640px,
 *     160px sm+), barra inferior separada con lente + ListenControl con texto
 *   · publica --composer-height en :root vía ResizeObserver; ConversationFeed,
 *     EmptyState y LiveAssist se posicionan con esa variable (sin solapes)
 *   · la captura adjunta vive como FRANJA superior completa, nunca aplasta al
 *     textarea horizontalmente
 *   · Ctrl+K NO se registra aquí: MainWindow es el único listener global (el
 *     duplicado impedía CERRAR la paleta con Ctrl+K)
 */

interface TacticalOmnibarProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  disabled?: boolean
  processing?: boolean
  listening?: boolean
  speaking?: boolean
  /** timestamp (ms) en que empezó la escucha — habilita el timer de sesión */
  listeningSince?: number | null
  amplitude?: number
  sysAudio?: boolean
  micOn?: boolean
  onToggleSystemAudio?: () => void
  onToggleMic?: () => void
  onToggleListening?: () => void
  onSetSource?: (sysAudio: boolean, micOn: boolean) => void
  onOpenPalette?: () => void
  operatorLabel?: string
  onOperatorChange?: (operator: string) => void
  focusLabel?: string
  focusAccent?: string
  isAuto?: boolean
  placeholder?: string
  /** Captura adjunta con consentimiento: franja revisable arriba del composer. */
  capturePreview?: string | null
  onAttachCapture?: () => void
  onRemoveCapture?: () => void
}

const STATE_COLOR = {
  idle: 'var(--color-sky-core)',
  listening: 'var(--color-emerald-ok)',
  thinking: 'var(--color-amber-tac)',
  speaking: 'var(--color-sky-core)',
} as const

const fmtElapsed = (totalSeconds: number) => {
  const m = Math.floor(totalSeconds / 60)
  const r = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

const CAMERA_GLYPH = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 7h3l2-2h6l2 2h3v12H4V7z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <circle cx="12" cy="13" r="3.2" stroke="currentColor" strokeWidth="1.6" />
  </svg>
)

export default function TacticalOmnibar({
  value,
  onChange,
  onSubmit,
  onKeyDown,
  disabled = false,
  processing = false,
  listening = false,
  speaking = false,
  listeningSince = null,
  amplitude = 0,
  sysAudio = false,
  micOn = false,
  onToggleSystemAudio,
  onToggleMic,
  onToggleListening,
  onSetSource,
  onOpenPalette,
  capturePreview,
  onAttachCapture,
  onRemoveCapture,
  focusLabel = 'Libre',
  focusAccent,
  isAuto = true,
  placeholder = 'Consulta al gemelo cognitivo…',
}: TacticalOmnibarProps) {
  const { theme } = useTheme()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const busy = processing
  const expanded = value.length > 0
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  void amplitude

  // El scan superior se tiñe con el ESTADO del core, no con el lente.
  const stateColor = listening
    ? STATE_COLOR.listening
    : busy
      ? STATE_COLOR.thinking
      : speaking
        ? STATE_COLOR.speaking
        : STATE_COLOR.idle
  const accent = focusAccent ?? theme.primary

  // Timer de sesión de escucha — tick local solo mientras escucha.
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  useEffect(() => {
    if (!listening || !listeningSince) return
    const tick = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - listeningSince) / 1000)))
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [listening, listeningSince])

  // Textarea elástico: 36px base → 128px (<640px) / 160px (sm+). useLayoutEffect
  // para que el PRIMER render ya mida; document.fonts.ready cierra la carrera de
  // las webfonts (medio pixel extra pintaba scrollbar clásico).
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const maxHeight = window.innerWidth >= 640 ? 160 : 128
    el.style.height = '0px'
    el.style.height = `${Math.min(maxHeight, Math.max(36, el.scrollHeight))}px`
  }, [value, expanded])

  useEffect(() => {
    let cancelled = false
    void document.fonts?.ready.then(() => {
      if (cancelled) return
      const el = textareaRef.current
      if (!el) return
      const maxHeight = window.innerWidth >= 640 ? 160 : 128
      el.style.height = '0px'
      el.style.height = `${Math.min(maxHeight, Math.max(36, el.scrollHeight))}px`
    })
    return () => {
      cancelled = true
    }
  }, [])

  // --composer-height en :root: ConversationFeed/EmptyState/LiveAssist se
  // posicionan con la variable (ResizeObserver cubre expandir Y cambiar franja).
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const publish = () => {
      const height = container.getBoundingClientRect().height
      document.documentElement.style.setProperty('--composer-height', `${Math.round(height)}px`)
    }
    const observer = new ResizeObserver(publish)
    observer.observe(container)
    publish()
    return () => {
      observer.disconnect()
      document.documentElement.style.removeProperty('--composer-height')
    }
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    // Guardia IME: durante composición (CJK/emoji) Enter confirma la
    // composición, nunca envía el turno.
    if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      // sin envío paralelo durante thinking (doble Enter dispara doble turno)
      if (value.trim() && !disabled && !busy) onSubmit()
    }
  }

  const lensBadge = (
    <div
      className={expanded ? 'flex shrink-0 items-center gap-1.5 self-center rounded-lg border px-2 py-1' : 'hidden shrink-0 items-center gap-1.5 self-center rounded-lg border px-2 py-1 sm:flex'}
      style={{ borderColor: `color-mix(in srgb, ${accent} 30%, transparent)` }}
      title={isAuto ? `Enfoque adaptativo · ${focusLabel}` : `Lente fijada · ${focusLabel}`}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: accent, boxShadow: `0 0 6px ${accent}` }} />
      {isAuto ? <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">AUTO</span> : null}
      <span className="font-mono text-[10px] tracking-[0.15em]" style={{ color: accent }}>{focusLabel}</span>
    </div>
  )

  const cameraButton = onAttachCapture ? (
    <button
      type="button"
      onClick={onAttachCapture}
      disabled={busy}
      title="Adjuntar captura con consentimiento"
      aria-label="Adjuntar captura de pantalla"
      className="flex size-9 shrink-0 items-center justify-center self-center rounded-lg border border-hairline text-ink-600 transition-colors hover:border-sky-core/35 hover:text-sky-core disabled:opacity-40"
    >
      {CAMERA_GLYPH}
    </button>
  ) : null

  const sendStopButton = (
    <button
      type="button"
      onClick={onSubmit}
      disabled={!value.trim() && !busy}
      className="flex size-9 shrink-0 items-center justify-center self-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:brightness-100"
      style={{
        backgroundColor: busy ? 'var(--color-amber-tac)' : 'var(--color-sky-core)',
        boxShadow: value.trim() || busy ? `0 0 14px ${busy ? 'rgba(245,158,11,0.45)' : 'rgba(56,189,248,0.45)'}` : 'none',
      }}
      aria-label={busy ? 'Stop' : 'Send'}
    >
      {busy ? (
        <span className="size-2.5 rounded-[2px] bg-obsidian" />
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  )

  const listenControl = (withText: boolean) => (
    <ListenControl
      listening={listening}
      onToggle={() => onToggleListening?.()}
      sys={sysAudio}
      mic={micOn}
      onSetSource={onSetSource ?? ((nextSysAudio, nextMicOn) => {
        if (nextSysAudio !== sysAudio) onToggleSystemAudio?.()
        if (nextMicOn !== micOn) onToggleMic?.()
      })}
      variant="compact"
      iconOnly={!withText}
    />
  )

  return (
    <div ref={containerRef} className="relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-hairline bg-surface/80 shadow-e3 backdrop-blur-2xl transition-all duration-300 focus-within:border-sky-core/35 focus-within:shadow-[0_0_0_1px_rgba(56,189,248,0.22),var(--shadow-e3)]">
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, width: '22%', animation: 'omni-scan 6s ease-in-out infinite', opacity: 0.7 }}
      />

      {/* Franja de captura adjunta: SIEMPRE arriba como banda completa —
          jamás compite horizontalmente con el textarea (FASE 3.8) */}
      {capturePreview ? (
        <div className="flex items-center gap-3 border-b border-hairline px-3 py-2">
          <img
            src={`data:image/png;base64,${capturePreview}`}
            alt="Captura de pantalla adjunta para el próximo turno"
            className="h-12 w-20 rounded object-cover"
          />
          <div className="min-w-0">
            <p className="font-mono text-[9.5px] tracking-[0.16em] text-sky-core">CAPTURA ADJUNTA</p>
            <p className="truncate font-mono text-[10px] text-ink-600">Solo para el próximo turno</p>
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

      {!expanded ? (
        /* ESTADO COMPACTO: una sola línea en grid — 36px, wrap off, iconOnly */
        <div className="grid grid-cols-[minmax(0,1fr)_auto_2.25rem_2.25rem] items-center gap-2 px-3 py-2.5 sm:grid-cols-[max-content_minmax(0,1fr)_max-content_auto_2.25rem_2.25rem] sm:gap-3">
          {lensBadge}
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            spellCheck={false}
            autoCorrect="off"
            wrap="off"
            className="h-9 min-h-[36px] resize-none self-center overflow-hidden bg-transparent py-1.5 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
            style={{ color: theme.textPrimary }}
            aria-label="Directriz para KIVA"
          />
          {listening ? (
            <span className="hidden shrink-0 self-center font-mono text-[11px] tracking-widest text-emerald-ok tabular-nums sm:block">
              {fmtElapsed(elapsedSeconds)}
            </span>
          ) : (
            !value && onOpenPalette ? (
              <button
                type="button"
                onClick={onOpenPalette}
                title="Paleta de comandos"
                aria-label="Abrir paleta de comandos"
                className="hidden shrink-0 self-center rounded border border-hairline px-1.5 py-0.5 font-mono text-[10px] tracking-widest text-ink-600 transition-colors hover:border-sky-core/35 hover:text-sky-core sm:block"
              >
                {isMac ? '⌘K' : 'Ctrl+K'}
              </button>
            ) : (
              <span className="hidden sm:block" />
            )
          )}
          {listenControl(false)}
          {cameraButton}
          {sendStopButton}
        </div>
      ) : (
        /* ESTADO EXPANDIDO: dos líneas — textarea ancho arriba, barra abajo */
        <div className="flex flex-col gap-1.5 px-3 py-2.5">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            spellCheck={false}
            autoCorrect="off"
            wrap="soft"
            className="min-h-[36px] w-full resize-none bg-transparent py-1.5 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
            style={{ color: theme.textPrimary }}
            aria-label="Directriz para KIVA"
          />
          <div className="flex items-center gap-2 border-t border-hairline pt-2 sm:gap-3">
            {lensBadge}
            <span className="flex-1" />
            {listening ? (
              <span className="shrink-0 self-center font-mono text-[11px] tracking-widest text-emerald-ok tabular-nums">
                {fmtElapsed(elapsedSeconds)}
              </span>
            ) : null}
            {listenControl(true)}
            {cameraButton}
            {sendStopButton}
          </div>
        </div>
      )}
    </div>
  )
}
