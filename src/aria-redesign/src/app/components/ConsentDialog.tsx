import { useState } from 'react'
import { useModalChrome } from '../../lib/useModalChrome'
import { InstrumentFrame } from './InstrumentFrame'

/**
 * ConsentDialog — confirmation surface for operations that need explicit,
 * typed consent. Replaces window.confirm/window.prompt, which are broken in
 * Electron (window.prompt always returns null and silently cancels flows).
 *
 * kind="capture": consent for one screen capture attached to the next turn.
 * kind="reset": irreversible factory reset of the memory system; requires
 *   typing the keyword to arm the confirm button (the native confirmation in
 *   the memory IPC still fires on top of this).
 *
 * The caller owns the side effects: this dialog only gates them and renders
 * busy/error feedback from the operation it triggered.
 */

export type ConsentKind = 'capture' | 'reset'

export interface ConsentDialogProps {
  open: boolean
  kind: ConsentKind
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  /** Teclado de seguridad: el botón de confirmación no se arma hasta que el
   *  texto introducido coincida (p.ej. "RESET"). */
  keyword?: string
  busy?: boolean
  error?: string | null
  onClose: () => void
  onConfirm: () => void
}

export function ConsentDialog(props: ConsentDialogProps) {
  // Remount por open: el keyword tipeado nace limpio en cada apertura sin
  // setState dentro de un effect (react-hooks/set-state-in-effect).
  if (!props.open) return null
  return <ConsentDialogInner {...props} />
}

function ConsentDialogInner({
  kind,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancelar',
  keyword,
  busy = false,
  error = null,
  onClose,
  onConfirm,
}: ConsentDialogProps) {
  const panelRef = useModalChrome<HTMLDivElement>(true, onClose)
  const [typed, setTyped] = useState('')
  const armed = !keyword || typed.trim().toUpperCase() === keyword.toUpperCase()
  const accent = kind === 'reset' ? 'var(--color-rose-warn)' : 'var(--color-sky-core)'

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-obsidian/70 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-md overflow-hidden rounded-2xl border border-hairline bg-obsidian/95 p-6 shadow-e3 outline-none"
        tabIndex={-1}
      >
        <InstrumentFrame accent={accent} />

        <p
          className="font-mono text-[10px] tracking-[0.24em]"
          style={{ color: accent }}
        >
          {kind === 'reset' ? 'CONSENTIMIENTO · IRREVERSIBLE' : 'CONSENTIMIENTO · CAPTURA'}
        </p>
        <h2 className="mt-2 text-sm font-semibold text-ink-100">{title}</h2>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-400">{message}</p>

        {keyword ? (
          <label className="mt-4 block">
            <span className="font-mono text-[9.5px] tracking-[0.18em] text-ink-600">
              ESCRIBE {keyword.toUpperCase()} PARA ARMAR LA CONFIRMACIÓN
            </span>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              className="mt-1.5 w-full rounded-md border border-hairline bg-obsidian px-3 py-2 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60"
            />
          </label>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-md border px-3 py-2 text-[11.5px] leading-relaxed"
            style={{ borderColor: 'var(--color-rose-warn)', color: 'var(--color-rose-warn)' }}
          >
            {error}
          </p>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md border border-hairline px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-ink-400 transition-colors hover:text-ink-100 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!armed || busy) return
              onConfirm()
            }}
            disabled={!armed || busy}
            className="rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              borderColor: accent,
              color: armed && !busy ? accent : 'var(--color-ink-600)',
              backgroundColor: armed && !busy ? 'transparent' : 'transparent',
            }}
          >
            {busy ? 'PROCESANDO…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
