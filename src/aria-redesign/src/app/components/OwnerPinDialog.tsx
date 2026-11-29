import { useState } from 'react'
import { useModalChrome } from '../../lib/useModalChrome'
import { InstrumentFrame } from './InstrumentFrame'

/**
 * OwnerPinDialog — verificación REAL del propietario (auditoría FASE 1.1).
 * El dueño define su PIN la primera vez (setup) y lo verifica en cada
 * elevación posterior. El PIN nunca abandona el proceso: main lo valida
 * contra el hash PBKDF2 salado en userData. El botón "Soy el dueño" que
 * cualquiera podía pulsar ya no existe.
 */

export interface OwnerPinDialogProps {
  open: boolean
  /** true: el dueño DEFINE el PIN por primera vez. false: verificar. */
  setup: boolean
  busy?: boolean
  error?: string | null
  onClose: () => void
  onSubmit: (pin: string) => void
}

export function OwnerPinDialog({
  open,
  setup,
  busy = false,
  error = null,
  onClose,
  onSubmit,
}: OwnerPinDialogProps) {
  const panelRef = useModalChrome<HTMLDivElement>(open, onClose)
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [localError, setError] = useState<string | null>(null)

  if (!open) return null

  const mismatch = setup && confirmPin.length > 0 && pin !== confirmPin
  const canSubmit = !busy && pin.length >= 4 && (!setup || (confirmPin.length > 0 && pin === confirmPin))
  const shownError = error ?? localError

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
        aria-label={setup ? 'Definir PIN de dueño' : 'Verificación del dueño'}
        className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-hairline bg-obsidian/95 p-6 shadow-e3 outline-none"
        tabIndex={-1}
      >
        <InstrumentFrame accent="var(--color-sky-core)" />

        <p className="font-mono text-[10px] tracking-[0.24em] text-sky-core">
          {setup ? 'PRIMER USO · DEFINIR PIN' : 'VERIFICACIÓN DEL DUEÑO'}
        </p>
        <h2 className="mt-2 text-sm font-semibold text-ink-100">
          {setup ? 'Define tu PIN de dueño' : 'Introduce tu PIN de dueño'}
        </h2>
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-400">
          {setup
            ? 'Elevarte a OWNER exige verificar que eres el propietario. Define un PIN (mínimo 4 caracteres): se guarda solo como hash salado en tu perfil, jamás en claro.'
            : 'El acceso OWNER concede control total de la memoria y las herramientas del agente. Verifica tu PIN para continuar.'}
        </p>

        <label className="mt-4 block">
          <span className="font-mono text-[9.5px] tracking-[0.18em] text-ink-600">PIN DEL DUEÑO</span>
          <input
            type="password"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSubmit) onSubmit(pin)
            }}
            disabled={busy}
            autoComplete="off"
            className="mt-1.5 w-full rounded-md border border-hairline bg-obsidian px-3 py-2 font-mono text-sm text-ink-100 outline-none focus:border-sky-core/60"
          />
        </label>

        {setup ? (
          <label className="mt-3 block">
            <span className="font-mono text-[9.5px] tracking-[0.18em] text-ink-600">CONFIRMAR PIN</span>
            <input
              type="password"
              value={confirmPin}
              onChange={(e) => {
                setConfirmPin(e.target.value)
                setError(null)
              }}
              disabled={busy}
              autoComplete="off"
              className="mt-1.5 w-full rounded-md border border-hairline bg-obsidian px-3 py-2 font-mono text-sm text-ink-100 outline-none focus:border-sky-core/60"
            />
            {mismatch ? (
              <span className="mt-1 block font-mono text-[10px]" style={{ color: 'var(--color-rose-warn)' }}>
                Los PIN no coinciden.
              </span>
            ) : null}
          </label>
        ) : null}

        {shownError ? (
          <p
            role="alert"
            className="mt-4 rounded-md border px-3 py-2 text-[11.5px] leading-relaxed"
            style={{ borderColor: 'var(--color-rose-warn)', color: 'var(--color-rose-warn)' }}
          >
            {shownError}
          </p>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md border border-hairline px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-ink-400 transition-colors hover:text-ink-100 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => {
              if (!canSubmit) return
              if (setup && pin !== confirmPin) {
                setError('Los PIN no coinciden.')
                return
              }
              onSubmit(pin)
            }}
            disabled={!canSubmit}
            className="rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            style={{ borderColor: 'var(--color-sky-core)', color: canSubmit ? 'var(--color-sky-core)' : 'var(--color-ink-600)' }}
          >
            {busy ? 'VERIFICANDO…' : setup ? 'DEFINIR Y ELEVAR' : 'VERIFICAR'}
          </button>
        </div>
      </div>
    </div>
  )
}
