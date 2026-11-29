import { useState } from 'react'

/**
 * SessionOperations — operaciones de sesión del prototipo conectadas al IPC
 * real (auditoría FASE 2.6):
 *   kind="import": importa un bundle de sesión vía loadSessionBundle +
 *     POST sessions/import (Settings › API).
 *   kind="health": verificación y recuperación manual de sesión consultando
 *     health, sessions, sessions/:id/status y sessions/:id/watchdog
 *     (Settings › SESSION HEALTH).
 * Sin emojis; estados y errores visibles en texto claro de KIVA.
 */

export type SessionOperationsKind = 'import' | 'health'

interface HealthCard {
  title: string
  detail: string
  ok: boolean
}

const label = 'font-mono text-[9.5px] tracking-[0.18em] text-ink-600'
const input =
  'mt-1 w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60'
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

export function SessionOperations({ kind }: { kind: SessionOperationsKind }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)

  // import
  const [bundlePath, setBundlePath] = useState('')
  const [strictCheck, setStrictCheck] = useState(true)

  // health
  const [cards, setCards] = useState<HealthCard[]>([])

  const runSessionImport = () => {
    setBusy(true)
    setNotice(null)
    void (async () => {
      try {
        const bundle = await window.ariaDesktop?.loadSessionBundle?.(bundlePath.trim() || undefined)
        if (!bundle) {
          setNotice({ tone: 'warn', text: 'No se pudo leer el paquete de sesión (ruta vacía o archivo inválido).' })
          return
        }
        const result = await callApi('sessions/import', 'POST', JSON.stringify({ bundle, strict_check: strictCheck }))
        if (result.ok) {
          setNotice({ tone: 'ok', text: `Paquete importado (status ${result.status}). La sesión quedó registrada en el backend.` })
        } else {
          setNotice({ tone: 'warn', text: `Importación rechazada (status ${result.status}): ${result.error || result.body.slice(0, 160) || 'sin detalle'}` })
        }
      } catch (error) {
        setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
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

        const sessions = await callApi('sessions', 'GET')
        let sessionId = ''
        try {
          const parsed = JSON.parse(sessions.body || '{}') as { sessions?: Array<{ session_id?: string; id?: string; mode?: string; status?: string }> }
          const first = parsed.sessions?.[0]
          sessionId = first?.session_id ?? first?.id ?? ''
          if (first) {
            found.push({ title: 'SESIÓN ACTIVA', detail: `${sessionId || 'sin id'} · modo ${first.mode ?? '—'} · estado ${first.status ?? '—'}`, ok: true })
          } else {
            found.push({ title: 'SESIÓN ACTIVA', detail: 'sin sesiones registradas', ok: false })
          }
        } catch {
          found.push({ title: 'SESIÓN ACTIVA', detail: sessions.ok ? 'respuesta no interpretable' : 'sin respuesta del backend', ok: false })
        }

        if (sessionId && recover) {
          const recovered = await callApi(`sessions/${encodeURIComponent(sessionId)}/recover`, 'POST', JSON.stringify({ require_backend_api: false }))
          found.push({ title: 'RECUPERAR', detail: recovered.ok ? `recuperada · status ${recovered.status}` : `fallo · status ${recovered.status}`, ok: recovered.ok })
        }
        if (sessionId) {
          const status = await callApi(`sessions/${encodeURIComponent(sessionId)}/status`, 'GET')
          const watchdog = await callApi(`sessions/${encodeURIComponent(sessionId)}/watchdog`, 'GET')
          let vigencia = '—'
          try {
            const w = JSON.parse(watchdog.body || '{}') as { bearer_seconds_left?: number; alerts?: unknown[] }
            vigencia = typeof w.bearer_seconds_left === 'number' ? `${Math.round(w.bearer_seconds_left)}s restantes` : 'sin vigencia'
            if (Array.isArray(w.alerts) && w.alerts.length > 0) {
              found.push({ title: 'ALERTAS', detail: `${w.alerts.length} alerta(s) del watchdog`, ok: false })
            }
          } catch {
            /* watchdog sin cuerpo interpretable */
          }
          found.push({ title: 'ESTADO / VIGENCIA', detail: `${status.ok ? 'consultado' : 'sin respuesta'} · ${vigencia}`, ok: status.ok })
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
        <input value={bundlePath} onChange={(e) => setBundlePath(e.target.value)} placeholder="Ruta del bundle (vacío = selector)" className={input} />
        <label className="mt-2 flex items-center gap-2 text-[11.5px] text-ink-400">
          <input type="checkbox" checked={strictCheck} onChange={(e) => setStrictCheck(e.target.checked)} />
          IMPORT STRICT CHECK (validación estricta del paquete)
        </label>
        <button type="button" onClick={runSessionImport} disabled={busy} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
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
