import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTheme } from '../ThemeContext'
import ListenControl from './ListenControl'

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
  /** Captura adjunta con consentimiento: tira revisable sobre el composer. */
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
  const busy = processing
  // El scan superior se tiñe con el ESTADO del core (mock), no con el lente.
  const stateColor = listening
    ? STATE_COLOR.listening
    : busy
      ? STATE_COLOR.thinking
      : speaking
        ? STATE_COLOR.speaking
        : STATE_COLOR.idle
  const accent = focusAccent ?? theme.primary
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  void amplitude

  // Timer de sesión de escucha — tick local solo mientras escucha; el valor
  // residual tras detener no se renderiza (el timer solo se pinta escuchando).
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  useEffect(() => {
    if (!listening || !listeningSince) return
    const tick = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - listeningSince) / 1000)))
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [listening, listeningSince])

  useEffect(() => {
    const handleGlobalShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (onOpenPalette) onOpenPalette()
        else textareaRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleGlobalShortcut)
    return () => window.removeEventListener('keydown', handleGlobalShortcut)
  }, [onOpenPalette])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = '0px'
    textarea.style.height = `${Math.min(160, Math.max(28, textarea.scrollHeight))}px`
  }, [value])

  // El autoresize corre en mount con la fuente de fallback; cuando terminan de
  // cargar las webfonts el contenido puede quedar medio pixel más alto que la
  // altura fijada y Chromium pinta el scrollbar clásico (con flechas ▲▼).
  // Re-medir al estar listas las fuentes cierra esa carrera.
  useEffect(() => {
    let cancelled = false
    void document.fonts?.ready.then(() => {
      if (cancelled) return
      const el = textareaRef.current
      if (!el) return
      el.style.height = '0px'
      el.style.height = `${Math.min(160, Math.max(28, el.scrollHeight))}px`
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (value.trim() && !disabled && !busy) onSubmit()
    }
  }


  return (
    <div className="relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-hairline bg-surface/80 shadow-e3 backdrop-blur-2xl transition-all duration-300 focus-within:border-sky-core/35 focus-within:shadow-[0_0_0_1px_rgba(56,189,248,0.22),var(--shadow-e3)]">
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, width: '22%', animation: 'omni-scan 6s ease-in-out infinite', opacity: 0.7 }}
      />
      <div className="flex items-end gap-3 px-3 py-2.5">
        <div
          className="hidden shrink-0 items-center gap-1.5 self-center rounded-lg border px-2 py-1 sm:flex"
          style={{ borderColor: `color-mix(in srgb, ${accent} 30%, transparent)` }}
          title={isAuto ? `Enfoque adaptativo · ${focusLabel}` : `Lente fijado · ${focusLabel}`}
        >
          <span className="size-1.5 rounded-full" style={{ backgroundColor: accent, boxShadow: `0 0 6px ${accent}` }} />
          {isAuto ? <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">AUTO</span> : null}
          <span className="font-mono text-[10px] tracking-[0.15em]" style={{ color: accent }}>{focusLabel}</span>
        </div>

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
          className="max-h-40 min-h-[28px] flex-1 resize-none self-center bg-transparent py-1 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
          style={{ color: theme.textPrimary }}
          aria-label="Directriz para KIVA"
        />

        {/* timer de sesión / hint de paleta */}
        {listening ? (
          <span className="shrink-0 self-center font-mono text-[11px] tracking-widest text-emerald-ok tabular-nums">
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
          ) : null
        )}

        {/* captura adjunta con consentimiento: miniatura revisable; la
            imagen viaja SOLO en el próximo turno y se puede retirar */}
        {capturePreview ? (
          <div className="flex shrink-0 items-center gap-2 self-center rounded-lg border border-hairline px-1.5 py-1">
            <img
              src={`data:image/png;base64,${capturePreview}`}
              alt="Captura de pantalla adjunta para el próximo turno"
              className="h-7 w-11 rounded object-cover"
            />
            <span className="hidden font-mono text-[9px] tracking-[0.14em] text-ink-600 lg:block">ADJUNTA</span>
            <button
              type="button"
              onClick={onRemoveCapture}
              title="Retirar captura"
              aria-label="Retirar captura adjunta"
              className="rounded p-0.5 text-ink-600 transition-colors hover:text-rose-warn"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        ) : null}

        {!capturePreview && onAttachCapture ? (
          <button
            type="button"
            onClick={onAttachCapture}
            title="Adjuntar captura con consentimiento"
            aria-label="Adjuntar captura de pantalla"
            className="flex size-8 shrink-0 items-center justify-center self-center rounded-lg border border-hairline text-ink-600 transition-colors hover:border-sky-core/35 hover:text-sky-core"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 7h3l2-2h6l2 2h3v12H4V7z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="3.2" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        ) : null}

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
        />

        {/* send / stop — mientras piensa, el botón es STOP (ámbar) y funciona */}
        <button
          type="button"
          onClick={onSubmit}
          disabled={!value.trim() && !busy}
          className="flex size-8 shrink-0 items-center justify-center self-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:brightness-100"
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
      </div>
    </div>
  )
}
