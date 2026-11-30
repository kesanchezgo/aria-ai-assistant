import { useEffect, useRef, useState } from 'react'
import type { VoiceEngineEnvStatus } from '../../lib/runtimeBridge'

/**
 * VoiceEngines — gestión de los motores locales de voz (auditoría FASE 2.7):
 * refresco manual, tarjeta por motor con chip de estado y detail, log de
 * instalación (últimas 8 líneas, aria-live), INSTALAR/VERIFICAR y
 * PROBAR VOZ real (síntesis + reproducción con limpieza al desmontar).
 */

const label = 'font-mono text-[9.5px] tracking-[0.18em] text-ink-600'
const button =
  'rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed'

const ENGINE_NAMES = ['F5', 'Chatterbox', 'Kokoro'] as const

// Estados REALES de electron/main/voice-env.ts (revisión S5.2).
const STATUS_COLORS: Record<string, string> = {
  ready: 'var(--color-emerald-ok)',
  installing: 'var(--color-sky-core)',
  'missing-venv': 'var(--color-amber-tac)',
  'missing-package': 'var(--color-amber-tac)',
  'python-missing': 'var(--color-rose-warn)',
}
const STATUS_LABELS: Record<string, string> = {
  ready: 'LISTO',
  installing: 'INSTALANDO',
  'missing-venv': 'SIN ENTORNO',
  'missing-package': 'SIN PAQUETE',
  'python-missing': 'SIN PYTHON',
}

const TEST_TEXT = 'KIVA en línea. La voz está lista para acompañarte.'

export function VoiceEngines({ selectedEngine }: { selectedEngine: string }) {
  const [statuses, setStatuses] = useState<VoiceEngineEnvStatus[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [logLines, setLogLines] = useState<string[]>([])
  const [testing, setTesting] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  // Guard de desmonte (S5.2): los awaits de síntesis no aplican estado tras
  // unmount; cada reproducción pausa la anterior.
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.src = ''
        audioRef.current = null
      }
    }
  }, [])

  const refresh = () => {
    void (async () => {
      try {
        const list = await window.ariaDesktop?.voiceEnvStatus?.()
        if (list) setStatuses(list)
      } catch {
        /* degrada a vacío */
      }
    })()
  }

  useEffect(() => {
    refresh()
    const unsubscribe = window.ariaDesktop?.onVoiceInstallProgress?.((payload) => {
      setLogLines((prev) => [...prev.slice(-7), `[${payload.engine}] ${payload.line}`.trim()])
      if (payload.done) refresh()
    })
    return () => {
      unsubscribe?.()
      // limpieza al desmontar: ninguna prueba de voz sonando de fondo
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.src = ''
        audioRef.current = null
      }
    }
  }, [])

  const install = (engine: string) => {
    setBusy(engine)
    setNotice(null)
    void (async () => {
      try {
        const result = await window.ariaDesktop?.voiceEnvInstall?.(engine as 'F5' | 'Chatterbox' | 'Kokoro')
        if (result?.ok) {
          setNotice({ tone: 'ok', text: `${engine}: verificación/instalación completada.` })
        } else {
          setNotice({ tone: 'warn', text: `${engine}: ${result?.error || 'instalación no completada'}` })
        }
        refresh()
      } catch (error) {
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
      } finally {
        setBusy(null)
      }
    })()
  }

  const testVoice = (engine: string) => {
    setTesting(engine)
    setNotice(null)
    void (async () => {
      try {
        const result = await window.ariaDesktop?.voiceSynthesize?.({ text: TEST_TEXT, engine: engine as 'F5' | 'Chatterbox' | 'Kokoro', allowWhenDisabled: true })
        if (!result?.ok || !result.audioBase64) {
          setNotice({ tone: 'warn', text: `${engine}: ${result?.error || 'síntesis sin audio'}` })
          setTesting(null)
          return
        }
        const binary = atob(result.audioBase64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
        if (!aliveRef.current) return
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' })
        const url = URL.createObjectURL(blob)
        // pausa limpia del clip anterior antes de reproducir otro
        if (audioRef.current) {
          audioRef.current.pause()
          audioRef.current.src = ''
        }
        const player = new Audio(url)
        audioRef.current = player
        player.onended = () => {
          URL.revokeObjectURL(url)
          if (audioRef.current === player) audioRef.current = null
          setTesting(null)
        }
        player.onerror = () => {
          URL.revokeObjectURL(url)
          if (audioRef.current === player) audioRef.current = null
          setTesting(null)
          setNotice({ tone: 'warn', text: `${engine}: fallo de reproducción (autoplay o dispositivo)` })
        }
        await player.play()
      } catch (error) {
        setTesting(null)
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
      }
    })()
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <p className={label}>MOTORES LOCALES DE VOZ</p>
        <button type="button" onClick={refresh} className={`${button} ml-auto`} style={{ borderColor: 'var(--color-hairline)', color: 'var(--color-ink-400)' }}>
          REFRESCAR
        </button>
      </div>
      {notice ? (
        <p role="status" className="rounded-md border px-3 py-2 text-[11.5px]" style={{ borderColor: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)', color: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)' }}>
          {notice.text}
        </p>
      ) : null}
      <div className="space-y-2">
        {ENGINE_NAMES.map((engine) => {
          const env = statuses.find((entry) => entry.engine === engine)
          const status = String(env?.status ?? 'missing')
          const ready = status === 'ready'
          const isSelected = selectedEngine === engine
          return (
            <div key={engine} className={`rounded-md border p-3 ${isSelected ? 'border-sky-core/40' : 'border-hairline'} bg-surface-deep/40`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-ink-100">{engine}</span>
                <span
                  className="rounded border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em]"
                  style={{ borderColor: STATUS_COLORS[status] ?? 'var(--color-ink-600)', color: STATUS_COLORS[status] ?? 'var(--color-ink-600)' }}
                >
                  {STATUS_LABELS[status] ?? status.toUpperCase()}
                </span>
                {isSelected ? <span className="font-mono text-[9px] tracking-[0.14em] text-sky-core">SELECCIONADO</span> : null}
                <div className="ml-auto flex gap-2">
                  <button
                    type="button"
                    onClick={() => install(engine)}
                    disabled={busy !== null || status === 'installing' || status === 'python-missing'}
                    className={button}
                    style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}
                  >
                    {busy === engine ? 'TRABAJANDO…' : ready ? 'VERIFICAR' : 'INSTALAR'}
                  </button>
                  <button type="button" onClick={() => testVoice(engine)} disabled={!ready || testing !== null} className={button} style={{ borderColor: 'var(--color-emerald-ok)', color: 'var(--color-emerald-ok)' }}>
                    {testing === engine ? 'REPRODUCIENDO…' : 'PROBAR VOZ'}
                  </button>
                </div>
              </div>
              {env?.detail ? <p className="mt-1.5 break-words font-mono text-[10.5px] text-ink-400">{env.detail}</p> : null}
            </div>
          )
        })}
      </div>
      <div className="rounded-md border border-hairline p-2.5">
        <p className={label}>LOG DE INSTALACIÓN</p>
        <ol aria-live="polite" className="mt-1 max-h-32 overflow-y-auto font-mono text-[10px] leading-relaxed text-ink-400">
          {logLines.length === 0 ? <li className="text-ink-600">Sin actividad reciente.</li> : logLines.slice(-8).map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </div>
    </div>
  )
}
