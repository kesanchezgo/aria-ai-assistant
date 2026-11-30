import { useState } from 'react'

/**
 * SessionOperations — operaciones de sesión del prototipo conectadas al IPC
 * real (auditoría S2 + S3):
 *   kind="import": importa un bundle de sesión vía loadSessionBundle +
 *     POST sessions/import. La ruta del bundle y el strict check ya no viven
 *     aquí: llegan por props desde SettingsPanel, junto con los ganchos
 *     onBeforeImport (p. ej. resetCachedBackendSession) y onImported.
 *   kind="health": verificación y recuperación manual de sesión con los
 *     contratos reales del backend: GET /sessions devuelve sessions como
 *     string[]; GET sessions/:id/status expone mode y status_lines; GET
 *     sessions/:id/watchdog?warn_before_seconds=N anida los campos bajo
 *     .watchdog (bearer_seconds_left, bearer_expired, recommend_recapture,
 *     missing_headers, warnings). POST sessions/:id/recuperación opcional.
 * Sin emojis; estados y errores visibles en texto claro de KIVA.
 */

export type SessionOperationsKind = 'import' | 'health'

interface SessionOperationsProps {
  kind: SessionOperationsKind
  /** Ruta del bundle a importar (viene de SettingsPanel; vacía deshabilita el botón). */
  bundlePath?: string
  /** strict_check enviado en el POST sessions/import. */
  strict?: boolean
  /** Antelación de aviso del watchdog, en segundos (default 900). */
  warnBeforeSeconds?: number
  /** Gancho ejecutado antes de loadSessionBundle. */
  onBeforeImport?: () => Promise<void> | void
  /** Resultado de la importación para el panel que montó el componente. */
  onImported?: (ok: boolean) => void
}

interface HealthCard {
  title: string
  detail: string
  ok: boolean
}

const label = 'font-mono text-[9.5px] tracking-[0.18em] text-ink-600'
const button =
  'rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed'

async function callApi(route: string, method: string, body?: string): Promise<{ ok: boolean; status: number; body: string; error?: string }> {
  return (
    (await window.ariaDesktop?.apiRequest?.({ route, method, body, headers: body ? { 'content-type': 'application/json' } : undefined })) ?? {
      ok: false,
      status: 0,
      body: '',
      error: 'apiRequest disponible solo en desktop.',
    }
  )
}

export function SessionOperations({
  kind,
  bundlePath,
  strict,
  warnBeforeSeconds = 900,
  onBeforeImport,
  onImported,
}: SessionOperationsProps) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  // health
  const [cards, setCards] = useState<HealthCard[]>([])

  const runSessionImport = () => {
    setBusy(true)
    setNotice(null)
    void (async () => {
      try {
        await onBeforeImport?.()
        const bundle = await window.ariaDesktop?.loadSessionBundle?.(bundlePath?.trim())
        if (!bundle) {
          setNotice({ tone: 'warn', text: 'No se pudo leer el paquete de sesión (ruta vacía o archivo inválido).' })
          onImported?.(false)
          return
        }
        const result = await callApi('sessions/import', 'POST', JSON.stringify({ bundle, strict_check: strict }))
        if (result.ok) {
          setNotice({ tone: 'ok', text: `Paquete importado (status ${result.status}). La sesión quedó registrada en el backend.` })
          onImported?.(true)
        } else {
          setNotice({ tone: 'warn', text: `Importación rechazada (status ${result.status}): ${result.error || result.body.slice(0, 160) || 'sin detalle'}` })
          onImported?.(false)
        }
      } catch (error) {
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
        onImported?.(false)
      } finally {
        setBusy(false)
      }
    })()
  }

  const checkSession = (recover: boolean) => {
    setBusy(true)
    setNotice(null)
    setCards([])
    void (async () => {
      const found: HealthCard[] = []
      try {
        const health = await callApi('health', 'GET')
        found.push({
          title: 'HEALTH',
          detail: health.ok ? `ok · status ${health.status}` : `sin respuesta · status ${health.status}`,
          ok: health.ok,
        })

        // GET /sessions: { sessions: string[], count } — el id llega como string.
        const sessions = await callApi('sessions', 'GET')
        let sessionId = ''
        try {
          const parsed = JSON.parse(sessions.body || '{}') as { sessions?: Array<string | { session_id?: string; id?: string }> }
          const first = parsed.sessions?.[0]
          sessionId = typeof first === 'string' ? first.trim() : (first?.session_id ?? first?.id ?? '')
        } catch {
          /* cuerpo de /sessions no interpretable */
        }

        if (!sessionId) {
          found.push({
            title: 'SESIÓN ACTIVA',
            detail: 'No hay sesión activa. Importa o inicializa una sesión antes de comprobarla.',
            ok: false,
          })
          setCards(found)
          setNotice({ tone: 'warn', text: 'Verificación detenida: sin sesión activa.' })
          return
        }
        found.push({ title: 'SESIÓN ACTIVA', detail: sessionId, ok: true })

        if (recover) {
          const recovered = await callApi(
            `sessions/${encodeURIComponent(sessionId)}/recover`,
            'POST',
            JSON.stringify({ require_backend_api: false }),
          )
          found.push({
            title: 'RECUPERAR',
            detail: recovered.ok ? `recuperada · status ${recovered.status}` : `fallo · status ${recovered.status}`,
            ok: recovered.ok,
          })
        }

        const status = await callApi(`sessions/${encodeURIComponent(sessionId)}/status`, 'GET')
        const watchdogRes = await callApi(
          `sessions/${encodeURIComponent(sessionId)}/watchdog?warn_before_seconds=${warnBeforeSeconds}`,
          'GET',
        )

        // status: mode + status_lines del cuerpo JSON.
        let mode = '—'
        let statusLines = ''
        try {
          const s = JSON.parse(status.body || '{}') as { mode?: string; status_lines?: string[] }
          mode = typeof s.mode === 'string' && s.mode ? s.mode : '—'
          statusLines = Array.isArray(s.status_lines) ? s.status_lines.join(' | ') : ''
        } catch {
          /* status sin cuerpo interpretable */
        }

        // watchdog: los campos van anidados bajo .watchdog, no en la raíz.
        let vigencia = 'sin vigencia'
        const alerts: string[] = []
        try {
          const watchdogJson = JSON.parse(watchdogRes.body || '{}') as {
            watchdog?: {
              bearer_seconds_left?: number
              bearer_expired?: boolean
              recommend_recapture?: boolean
              missing_headers?: string[]
              warnings?: string[]
            }
          }
          const w = watchdogJson.watchdog ?? {}
          if (typeof w.bearer_seconds_left === 'number') {
            vigencia = `${Math.round(w.bearer_seconds_left)}s restantes`
          }
          if (w.bearer_expired === true) alerts.push('bearer_expired: token bearer caducado')
          if (w.recommend_recapture === true) alerts.push('recommend_recapture: recaptura de sesión recomendada')
          if (Array.isArray(w.missing_headers) && w.missing_headers.length > 0) {
            alerts.push(`missing_headers: ${w.missing_headers.join(', ')}`)
          }
          if (Array.isArray(w.warnings)) {
            for (const warning of w.warnings) alerts.push(`warning: ${warning}`)
          }
        } catch {
          /* watchdog sin cuerpo interpretable */
        }

        found.push({
          title: 'ESTADO / VIGENCIA',
          detail: `${status.ok ? `modo ${mode}` : 'sin respuesta'}${statusLines ? ` · ${statusLines}` : ''} · ${vigencia}`,
          ok: status.ok,
        })
        if (alerts.length > 0) {
          found.push({ title: 'ALERTAS', detail: alerts.join(' · '), ok: false })
        }

        setCards(found)
        setNotice({ tone: found.every((c) => c.ok) ? 'ok' : 'warn', text: recover ? 'Ciclo de recuperación completado.' : 'Verificación completada.' })
      } catch (error) {
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
      } finally {
        setBusy(false)
      }
    })()
  }

  if (kind === 'import') {
    return (
      <div className="rounded-md border border-hairline p-3">
        <p className={label}>IMPORTAR PAQUETE DE SESIÓN</p>
        <button
          type="button"
          onClick={runSessionImport}
          disabled={busy || !bundlePath?.trim()}
          className={button}
          style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}
        >
          {busy ? 'IMPORTANDO…' : 'IMPORTAR PAQUETE'}
        </button>
        {notice ? (
          <p role="status" className="mt-2 font-mono text-[10.5px]" style={{ color: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-amber-tac)' }}>
            {notice.text}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="rounded-md border border-hairline p-3">
      <p className={label}>VERIFICACIÓN Y RECUPERACIÓN MANUAL</p>
      <div className="mt-1 flex gap-2">
        <button type="button" onClick={() => checkSession(false)} disabled={busy} className={button} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
          {busy ? 'CONSULTANDO…' : 'VERIFICAR SESIÓN'}
        </button>
        <button type="button" onClick={() => checkSession(true)} disabled={busy} className={button} style={{ borderColor: 'var(--color-amber-tac)', color: 'var(--color-amber-tac)' }}>
          RECUPERAR SESIÓN
        </button>
      </div>
      {cards.length > 0 ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {cards.map((c) => (
            <div key={c.title} className="rounded-md border border-hairline bg-surface-deep/40 p-2.5">
              <p className="font-mono text-[9.5px] tracking-[0.16em]" style={{ color: c.ok ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)' }}>
                {c.title}
              </p>
              <p className="mt-1 break-words font-mono text-[10.5px] text-ink-300">{c.detail}</p>
            </div>
          ))}
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 font-mono text-[10.5px]" style={{ color: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-amber-tac)' }}>
          {notice.text}
        </p>
      ) : null}
    </div>
  )
}
