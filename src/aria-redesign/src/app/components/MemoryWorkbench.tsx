import { useCallback, useEffect, useState } from 'react'
import { useModalChrome } from '../../lib/useModalChrome'

/**
 * MemoryWorkbench — las vistas avanzadas del inspector (auditoría FASE 2.5).
 * Cada `kind` está conectado a los canales IPC reales de window.ariaDesktop.
 *
 * Permisos: writable = operatorLabel === 'owner' || kind === 'tasks'. Sin
 * permisos se ocultan los formularios de alta/mutación y se muestra el motivo.
 * Las destrucciones (hecho, purga forense) exigen confirmación en un
 * alertdialog INLINE — window.confirm/prompt no existen como UI usable en
 * Electron.
 */

export type WorkbenchKind =
  | 'preferences'
  | 'tasks'
  | 'context'
  | 'identity'
  | 'people'
  | 'aspirations'
  | 'forensic'

interface WorkbenchResult<T = unknown> {
  ok?: boolean
  data?: T
  error?: string
}

const label = 'font-mono text-[9.5px] tracking-[0.18em] text-ink-600'
const input =
  'mt-1 w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60'
const button =
  'rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed'

/** searchForensic devuelve { results: [...] }; tolera también un array
 *  directo por robustez (revisión R5). */
function forensicItemsFrom(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>
  if (data && typeof data === 'object' && Array.isArray((data as { results?: unknown[] }).results)) {
    return (data as { results: Array<Record<string, unknown>> }).results
  }
  return []
}

const WritableNotice = () => (
  <p className="rounded-md border border-hairline px-3 py-2 text-[11.5px] text-ink-400">
    Solo el owner puede modificar esta información.
  </p>
)

const Select = ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className={input}>
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
)

export function MemoryWorkbench({ kind, operatorLabel = 'owner' }: { kind: WorkbenchKind; operatorLabel?: string }) {
  const writable = operatorLabel === 'owner' || kind === 'tasks'

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [confirm, setConfirm] = useState<{ title: string; message: string; onConfirm: () => void } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = () => setReloadKey((k) => k + 1)

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (error) {
      setNotice({ tone: 'warn', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [])

  // ── CONTEXTO ──
  const [ctxMode, setCtxMode] = useState<'context' | 'search'>('context')
  const [ctxQuery, setCtxQuery] = useState('')
  const [ctxRows, setCtxRows] = useState<Array<Record<string, unknown>>>([])
  const [ctxPrompt, setCtxPrompt] = useState('')
  const [ctxReply, setCtxReply] = useState('')

  // ── IDENTIDAD ──
  const [identity, setIdentity] = useState<Record<string, unknown> | null>(null)
  const [styloText, setStyloText] = useState('')

  // ── HECHOS ──
  const [facts, setFacts] = useState<Array<Record<string, unknown>>>([])
  const [factKey, setFactKey] = useState('')
  const [factValue, setFactValue] = useState('')

  // ── TAREA ──
  const [tasks, setTasks] = useState<Array<Record<string, unknown>>>([])
  const [taskKey, setTaskKey] = useState('')
  const [taskValue, setTaskValue] = useState('')
  const [taskScope, setTaskScope] = useState('general')
  const [taskTtl, setTaskTtl] = useState('86400')
  const [clearScope, setClearScope] = useState('general')

  // ── INTERLOCUTORES ──
  const [peopleQuery, setPeopleQuery] = useState('')
  const [person, setPerson] = useState<Record<string, unknown> | null>(null)
  const [pName, setPName] = useState('')
  const [pTag, setPTag] = useState('')
  const [pRelation, setPRelation] = useState('colleague')
  const [pNotes, setPNotes] = useState('')
  const [pTrust, setPTrust] = useState('0.5')
  const [pFriction, setPFriction] = useState('')

  // ── ASPIRACIONES ──
  const [aspirations, setAspirations] = useState<Array<Record<string, unknown>>>([])
  const [aspStatement, setAspStatement] = useState('')
  const [aspCategory, setAspCategory] = useState('career')
  const [aspStatus, setAspStatus] = useState('active')

  // ── FORENSE ──
  const [forensicQuery, setForensicQuery] = useState('')
  const [forensicRows, setForensicRows] = useState<Array<Record<string, unknown>>>([])
  const [fEvent, setFEvent] = useState('raw_log')
  const [fScope, setFScope] = useState('personal')
  const [fSession, setFSession] = useState('')
  const [fPayload, setFPayload] = useState('')

  useEffect(() => {
    if (kind !== 'context' && kind !== 'aspirations' && kind !== 'identity' && kind !== 'preferences' && kind !== 'tasks' && kind !== 'people' && kind !== 'forensic') return
    let alive = true
    void (async () => {
      const bridge = window.ariaDesktop
      try {
        if (kind === 'preferences') {
          const r = (await bridge?.memoryList?.({ kind: 'profile', limit: 100 })) as WorkbenchResult<unknown[]> | undefined
          if (alive && r?.ok && Array.isArray(r.data)) setFacts(r.data as Array<Record<string, unknown>>)
        } else if (kind === 'tasks') {
          const r = (await bridge?.memoryTaskGet?.({})) as WorkbenchResult<unknown[]> | undefined
          if (alive && r?.ok && Array.isArray(r.data)) setTasks(r.data as Array<Record<string, unknown>>)
        } else if (kind === 'identity') {
          const r = (await bridge?.memoryIdentity?.()) as WorkbenchResult<Record<string, unknown>> | undefined
          if (alive && r?.ok && r.data) setIdentity(r.data)
        } else if (kind === 'forensic') {
          // Sin query: listado de los últimos artefactos (gate de tenant en
          // el servicio). searchForensic devuelve { results } (revisión R5).
          const r = (await bridge?.memoryForensicSearch?.({ query: forensicQuery.trim() || undefined, limit: 50 })) as WorkbenchResult | undefined
          if (alive && r?.ok === true) {
            const items = forensicItemsFrom(r.data)
            setForensicRows(items)
          } else if (alive && r?.ok === false) {
            setNotice({ tone: 'warn', text: r.error || 'No se pudo leer el archivo forense.' })
          }
        } else if (kind === 'aspirations') {
          // Listado COMPLETO del ledger (active/evolving/achieved) — SOLO
          // owner (revisión R6): resonant(query, 2) truncaba a 2 filas.
          const r = (await bridge?.memoryList?.({ kind: 'aspirations', limit: 50 })) as WorkbenchResult<unknown[]> | undefined
          if (alive && r?.ok === true && Array.isArray(r.data)) setAspirations(r.data as Array<Record<string, unknown>>)
          else if (alive && r?.ok === false) setNotice({ tone: 'warn', text: r.error || 'El ledger de aspiraciones es owner-only.' })
        }
      } catch {
        /* las vistas degradan a vacío */
      }
    })()
    return () => {
      alive = false
    }
  }, [kind, reloadKey]) // eslint-disable-line react-hooks/exhaustive-deps -- forensicQuery dispara solo con el botón

  const runCtxQuery = () =>
    void run(async () => {
      const bridge = window.ariaDesktop
      const r =
        ctxMode === 'context'
          ? ((await bridge?.memoryContext?.({ query: ctxQuery.trim(), limit: 10 })) as WorkbenchResult<Record<string, unknown>> | undefined)
          : ((await bridge?.memorySearch?.({ query: ctxQuery.trim(), limit: 10 })) as WorkbenchResult<unknown[]> | undefined)
      if (r?.ok) {
        const data = r.data
        setCtxRows(Array.isArray(data) ? (data as Array<Record<string, unknown>>) : data && typeof data === 'object' ? Object.entries(data).map(([k, v]) => ({ key: k, value: v })) : [])
        setNotice({ tone: 'ok', text: 'Consulta resuelta.' })
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'Sin respuesta del motor de memoria.' })
      }
    })

  const consolidateTurn = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryConsolidate?.({ prompt: ctxPrompt.trim(), reply: ctxReply.trim() })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Turno consolidado en L2.' })
        setCtxPrompt('')
        setCtxReply('')
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo consolidar.' })
      }
    })

  const observeStyle = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryStyloObserve?.({ text: styloText.trim() })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Estilo observado y sumado a la huella.' })
        setStyloText('')
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo observar el estilo.' })
      }
    })

  const addFact = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryPreference?.({
        category: 'preference',
        keyName: factKey.trim(),
        factValue: factValue.trim(),
        confidence: 1,
        source: 'explicit',
      })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Hecho registrado.' })
        setFactKey('')
        setFactValue('')
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo registrar el hecho.' })
      }
    })

  const addTask = () =>
    void run(async () => {
      const ttl = Math.min(2_592_000, Math.max(60, Number(taskTtl) || 86_400))
      const r = (await window.ariaDesktop?.memoryTaskSet?.({
        scope: taskScope,
        keyName: taskKey.trim(),
        valueJson: JSON.stringify({ value: taskValue.trim() }),
        ttlSeconds: ttl,
      })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: `Registro de tarea guardado (caduca en ${ttl}s).` })
        setTaskKey('')
        setTaskValue('')
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo guardar la tarea.' })
      }
    })

  const clearTaskScope = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryTaskClear?.({ scope: clearScope })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: `Contexto de tarea «${clearScope}» vaciado.` })
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo vaciar el contexto de tarea.' })
      }
    })

  const savePerson = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryInterlocutor?.({
        name: pName.trim(),
        contextTag: pTag.trim() || undefined,
        relationType: pRelation,
        notes: pNotes.trim() || undefined,
        trustScore: Number(pTrust) || 0.5,
        friction: pFriction.trim() || undefined,
      })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Interlocutor registrado.' })
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo registrar el interlocutor.' })
      }
    })

  const lookupPerson = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryInterlocutorGet?.({ name: peopleQuery.trim() })) as WorkbenchResult<Record<string, unknown>> | undefined
      setPerson(r?.ok && r.data ? r.data : null)
      if (!r?.ok || !r.data) setNotice({ tone: 'warn', text: r?.error || 'Sin ficha para ese nombre.' })
    })

  const addAspiration = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryAspirationAdd?.({
        statement: aspStatement.trim(),
        category: aspCategory,
        status: aspStatus,
      })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Aspiración registrada.' })
        setAspStatement('')
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo registrar la aspiración.' })
      }
    })

  const logForensic = () =>
    void run(async () => {
      const r = (await window.ariaDesktop?.memoryForensicLog?.({
        eventType: fEvent,
        scope: fScope,
        sessionId: fSession.trim() || 'manual',
        payload: fPayload,
      })) as WorkbenchResult | undefined
      if (r?.ok === true) {
        setNotice({ tone: 'ok', text: 'Artefacto forense sellado con hash.' })
        setFPayload('')
        reload()
      } else {
        setNotice({ tone: 'warn', text: r?.error || 'No se pudo sellar el artefacto.' })
      }
    })

  const Cell = ({ k, v }: { k: string; v: unknown }) => (
    <div className="rounded-lg border border-hairline bg-surface-deep/40 p-3">
      <p className={label}>{k.toUpperCase()}</p>
      <p className="mt-1 break-words text-[12.5px] leading-relaxed text-ink-100">{typeof v === 'string' ? v : JSON.stringify(v)}</p>
    </div>
  )

  return (
    <div className="space-y-3">
      {notice ? (
        <p
          role="status"
          className="rounded-md border px-3 py-2 text-[11.5px]"
          style={{ borderColor: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)', color: notice.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)' }}
        >
          {notice.text}
        </p>
      ) : null}

      {/* ── CONTEXTO ── */}
      {kind === 'context' ? (
        <>
          <div className="flex gap-2">
            <button type="button" onClick={() => setCtxMode('context')} className={button} style={{ borderColor: ctxMode === 'context' ? 'var(--color-sky-core)' : 'var(--color-hairline)', color: ctxMode === 'context' ? 'var(--color-sky-core)' : 'var(--color-ink-400)' }}>
              CONTEXTO DEL TURNO
            </button>
            <button type="button" onClick={() => setCtxMode('search')} className={button} style={{ borderColor: ctxMode === 'search' ? 'var(--color-sky-core)' : 'var(--color-hairline)', color: ctxMode === 'search' ? 'var(--color-sky-core)' : 'var(--color-ink-400)' }}>
              BUSCAR RECUERDOS
            </button>
          </div>
          <div className="flex gap-2">
            <input value={ctxQuery} onChange={(e) => setCtxQuery(e.target.value)} placeholder="Consulta…" className={input} />
            <button type="button" onClick={runCtxQuery} disabled={busy || !ctxQuery.trim()} className={button} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
              CONSULTAR
            </button>
          </div>
          {ctxRows.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {ctxRows.map((row, i) => (
                <Cell key={i} k={String(row.key ?? 'resultado')} v={row.value ?? row.summary ?? row} />
              ))}
            </div>
          ) : null}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>CONSOLIDAR TURNO</p>
              <input value={ctxPrompt} onChange={(e) => setCtxPrompt(e.target.value)} placeholder="Prompt del turno" className={input} />
              <textarea value={ctxReply} onChange={(e) => setCtxReply(e.target.value)} placeholder="Respuesta del turno" rows={3} className={`${input} resize-none`} />
              <button type="button" onClick={consolidateTurn} disabled={busy || !ctxPrompt.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                CONSOLIDAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {/* ── IDENTIDAD ── */}
      {kind === 'identity' ? (
        <>
          {identity ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(identity).map(([k, v]) => (
                <Cell key={k} k={k} v={v} />
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-ink-400">Sin identidad consolidada todavía.</p>
          )}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>OBSERVAR ESTILO</p>
              <textarea value={styloText} onChange={(e) => setStyloText(e.target.value)} placeholder="Texto con tu voz para la huella estilométrica" rows={3} className={`${input} resize-none`} />
              <button type="button" onClick={observeStyle} disabled={busy || !styloText.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                OBSERVAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {/* ── HECHOS ── */}
      {kind === 'preferences' ? (
        <>
          {facts.length === 0 ? (
            <p className="text-[12.5px] text-ink-400">Sin hechos permanentes todavía.</p>
          ) : (
            <div className="space-y-2">
              {facts.map((fact, i) => (
                <article key={String(fact.id ?? i)} className="flex items-start gap-3 rounded-lg border border-hairline bg-surface-deep/40 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[11px] text-sky-core">{String(fact.keyName ?? '')}</p>
                    <p className="mt-1 break-words text-[13px] text-ink-100">{String(fact.factValue ?? '')}</p>
                  </div>
                  {operatorLabel === 'owner' ? (
                    <button
                      type="button"
                      title="Eliminar hecho"
                      aria-label={`Eliminar hecho ${String(fact.keyName ?? '')}`}
                      className="flex size-6 shrink-0 items-center justify-center rounded text-ink-600 transition-colors hover:text-rose-warn"
                      onClick={() =>
                        setConfirm({
                          title: `Eliminar hecho ${String(fact.keyName ?? '')}`,
                          message: 'Se elimina de forma permanente del perfil. Esta acción no conserva copia.',
                          onConfirm: () =>
                            void run(async () => {
                              const res = (await window.ariaDesktop?.memoryDeletePreference?.({ keyName: String(fact.keyName ?? '') })) as WorkbenchResult | undefined
                              setConfirm(null)
                              if (res?.ok === true) {
                                reload()
                                setNotice({ tone: 'ok', text: 'Hecho eliminado.' })
                              } else {
                                setNotice({ tone: 'warn', text: res?.error || 'La eliminación no se completó (cancelada o rechazada).' })
                              }
                            }),
                        })
                      }
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  ) : null}
                </article>
              ))}
            </div>
          )}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>NUEVO REGISTRO</p>
              <input value={factKey} onChange={(e) => setFactKey(e.target.value)} placeholder="keyName (p. ej. stack.preferido)" className={input} />
              <input value={factValue} onChange={(e) => setFactValue(e.target.value)} placeholder="Valor del hecho" className={input} />
              <button type="button" onClick={addFact} disabled={busy || !factKey.trim() || !factValue.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                GUARDAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {/* ── TAREA ── */}
      {kind === 'tasks' ? (
        <>
          {tasks.length === 0 ? (
            <p className="text-[12.5px] text-ink-400">Sin registros de tarea vigentes.</p>
          ) : (
            <div className="space-y-2">
              {tasks.map((t, i) => (
                <article key={String(t.id ?? i)} className="rounded-lg border border-hairline bg-surface-deep/40 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[9.5px] text-ink-400">{String(t.scope ?? 'general')}</span>
                    <span className="font-mono text-[11px] text-sky-core">{String(t.keyName ?? '')}</span>
                    <span className="ml-auto font-mono text-[10px] text-amber-tac">CADUCA · {String(t.expiresAt ?? t.ttlSeconds ?? '')}</span>
                  </div>
                  <p className="mt-1 break-words text-[12.5px] text-ink-300">{String(t.valueJson ?? t.value ?? '')}</p>
                </article>
              ))}
            </div>
          )}
          <div className="rounded-md border border-hairline p-3">
            <p className={label}>NUEVO REGISTRO</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input value={taskKey} onChange={(e) => setTaskKey(e.target.value)} placeholder="keyName" className={input} />
              <input value={taskValue} onChange={(e) => setTaskValue(e.target.value)} placeholder="Valor" className={input} />
              <Select
                value={taskScope}
                onChange={setTaskScope}
                options={[
                  { value: 'general', label: 'general' },
                  { value: 'interview', label: 'interview' },
                  { value: 'english', label: 'english' },
                  { value: 'meeting', label: 'meeting' },
                  { value: 'code', label: 'code' },
                  { value: 'debug', label: 'debug' },
                  { value: 'writing', label: 'writing' },
                ]}
              />
              <input
                type="number"
                min={60}
                max={2592000}
                value={taskTtl}
                onChange={(e) => setTaskTtl(e.target.value)}
                placeholder="ttlSeconds (60..2592000)"
                className={input}
              />
            </div>
            <button type="button" onClick={addTask} disabled={busy || !taskKey.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
              GUARDAR
            </button>
          </div>
          <div className="rounded-md border border-hairline p-3">
            <p className={label}>VACIAR CONTEXTO DE TAREA</p>
            <div className="mt-1 flex gap-2">
              <Select
                value={clearScope}
                onChange={setClearScope}
                options={[
                  { value: 'general', label: 'general' },
                  { value: 'interview', label: 'interview' },
                  { value: 'english', label: 'english' },
                  { value: 'meeting', label: 'meeting' },
                  { value: 'code', label: 'code' },
                  { value: 'debug', label: 'debug' },
                  { value: 'writing', label: 'writing' },
                ]}
              />
              <button
                type="button"
                disabled={busy}
                className={button}
                style={{ borderColor: 'var(--color-rose-warn)', color: 'var(--color-rose-warn)' }}
                onClick={() =>
                  setConfirm({
                    title: `Vaciar «${clearScope}»`,
                    message: 'Se eliminan los registros de tarea de ese alcance. Los recuerdos episódicos no se tocan.',
                    onConfirm: () => {
                      clearTaskScope()
                      setConfirm(null)
                    },
                  })
                }
              >
                VACIAR
              </button>
            </div>
          </div>
        </>
      ) : null}

      {/* ── INTERLOCUTORES ── */}
      {kind === 'people' ? (
        <>
          <div className="flex gap-2">
            <input value={peopleQuery} onChange={(e) => setPeopleQuery(e.target.value)} placeholder="Nombre exacto del interlocutor…" className={input} />
            <button type="button" onClick={lookupPerson} disabled={busy || !peopleQuery.trim()} className={button} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
              BUSCAR
            </button>
          </div>
          {person ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(person).map(([k, v]) => (
                <Cell key={k} k={k} v={v} />
              ))}
            </div>
          ) : null}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>NUEVO REGISTRO</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <input value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Nombre" className={input} />
                <input value={pTag} onChange={(e) => setPTag(e.target.value)} placeholder="contextTag" className={input} />
                <Select
                  value={pRelation}
                  onChange={setPRelation}
                  options={[
                    { value: 'colleague', label: 'colleague' },
                    { value: 'friend', label: 'friend' },
                    { value: 'family', label: 'family' },
                    { value: 'stranger', label: 'stranger' },
                  ]}
                />
                <input type="number" min={0} max={1} step={0.05} value={pTrust} onChange={(e) => setPTrust(e.target.value)} placeholder="trustScore 0..1" className={input} />
              </div>
              <input value={pNotes} onChange={(e) => setPNotes(e.target.value)} placeholder="Notas de contexto" className={input} />
              <input value={pFriction} onChange={(e) => setPFriction(e.target.value)} placeholder="Fricciones conocidas" className={input} />
              <button type="button" onClick={savePerson} disabled={busy || !pName.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                GUARDAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {/* ── ASPIRACIONES ── */}
      {kind === 'aspirations' ? (
        <>
          {aspirations.length === 0 ? (
            <p className="text-[12.5px] text-ink-400">Sin aspiraciones registradas todavía.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {aspirations.map((a, i) => (
                <Cell key={i} k={String(a.category ?? 'aspiración')} v={a.statement ?? a} />
              ))}
            </div>
          )}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>NUEVA ASPIRACIÓN</p>
              <textarea value={aspStatement} onChange={(e) => setAspStatement(e.target.value)} placeholder="Enunciado de la aspiración" rows={2} className={`${input} resize-none`} />
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Select
                  value={aspCategory}
                  onChange={setAspCategory}
                  options={[
                    { value: 'career', label: 'career' },
                    { value: 'existential', label: 'existential' },
                    { value: 'curiosity', label: 'curiosity' },
                    { value: 'creative', label: 'creative' },
                  ]}
                />
                <Select
                  value={aspStatus}
                  onChange={setAspStatus}
                  options={[
                    { value: 'active', label: 'active' },
                    { value: 'evolving', label: 'evolving' },
                    { value: 'achieved', label: 'achieved' },
                  ]}
                />
              </div>
              <button type="button" onClick={addAspiration} disabled={busy || !aspStatement.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                GUARDAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {/* ── FORENSE ── */}
      {kind === 'forensic' ? (
        <>
          <div className="flex gap-2">
            <input
              value={forensicQuery}
              onChange={(e) => setForensicQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && forensicQuery.trim()) {
                  const r = window.ariaDesktop?.memoryForensicSearch?.({ query: forensicQuery.trim() || undefined, limit: 50 }) as Promise<WorkbenchResult | undefined>
                  void run(async () => {
                    const res = await r
                    if (res?.ok === true) {
                      setForensicRows(forensicItemsFrom(res.data))
                    } else {
                      setNotice({ tone: 'warn', text: res?.error || 'No se pudo buscar en el archivo forense.' })
                    }
                  })
                }
              }}
              placeholder="Buscar artefactos sellados (id, evento, contenido)…"
              className={input}
            />
            <button
              type="button"
              disabled={busy || !forensicQuery.trim()}
              className={button}
              style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}
              onClick={() =>
                void run(async () => {
                  const res = (await window.ariaDesktop?.memoryForensicSearch?.({ query: forensicQuery.trim() || undefined, limit: 50 })) as WorkbenchResult | undefined
                  if (res?.ok === true) {
                    setForensicRows(forensicItemsFrom(res.data))
                  } else {
                    setNotice({ tone: 'warn', text: res?.error || 'No se pudo buscar en el archivo forense.' })
                  }
                })
              }
            >
              BUSCAR
            </button>
          </div>
          {forensicRows.length > 0 ? (
            <div className="space-y-2">
              {forensicRows.map((row, i) => (
                <article key={String(row.id ?? i)} className="rounded-lg border border-hairline bg-surface-deep/40 p-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-hairline px-1.5 py-0.5 font-mono text-[9.5px] text-ink-400">{String(row.eventType ?? row.event_type ?? 'artifact')}</span>
                    <span className="font-mono text-[10px] text-ink-600">{String(row.timestamp ?? '')}</span>
                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.1em]"
                      style={{
                        borderColor: row.integrity === 'verified' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)',
                        color: row.integrity === 'verified' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)',
                      }}
                    >
                      {String(row.integrity ?? 'unknown')}
                    </span>
                    {operatorLabel === 'owner' ? (
                      <button
                        type="button"
                        title="Purga irreversible"
                        aria-label="Purgar artefacto forense"
                        className="ml-auto flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:text-rose-warn"
                        onClick={() =>
                          setConfirm({
                            title: 'Purga forense irreversible',
                            message: 'El artefacto se destruye SIN copia ni trazabilidad posterior (a diferencia de invalidar). Confirma solo si entiendes la diferencia.',
                            onConfirm: () =>
                              void run(async () => {
                                const res = (await window.ariaDesktop?.memoryForensicPurge?.({ id: String(row.id ?? ''), reason: 'explicit-user' })) as WorkbenchResult | undefined
                                if (res?.ok === true) {
                                  setConfirm(null)
                                  reload()
                                  setNotice({ tone: 'ok', text: 'Artefacto purgado de forma irreversible.' })
                                } else {
                                  setConfirm(null)
                                  setNotice({ tone: 'warn', text: res?.error || 'La purga no se completó (cancelada o rechazada).' })
                                }
                              }),
                          })
                        }
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    ) : null}
                  </div>
                  <p className="mt-1 break-words font-mono text-[11px] text-ink-300">{String(row.content ?? '')}</p>
                </article>
              ))}
            </div>
          ) : null}
          {writable ? (
            <div className="rounded-md border border-hairline p-3">
              <p className={label}>SELLAR ARTEFACTO</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select
                  value={fEvent}
                  onChange={setFEvent}
                  options={[
                    { value: 'raw_log', label: 'raw_log' },
                    { value: 'full_diff', label: 'full_diff' },
                    { value: 'code_snapshot', label: 'code_snapshot' },
                    { value: 'conversation_export', label: 'conversation_export' },
                  ]}
                />
                <Select
                  value={fScope}
                  onChange={setFScope}
                  options={[
                    { value: 'personal', label: 'personal' },
                    { value: 'workspace', label: 'workspace' },
                    { value: 'research', label: 'research' },
                  ]}
                />
              </div>
              <input value={fSession} onChange={(e) => setFSession(e.target.value)} placeholder="sessionId (opcional)" className={input} />
              <textarea value={fPayload} onChange={(e) => setFPayload(e.target.value)} placeholder="Payload a sellar" rows={3} className={`${input} resize-none`} />
              <button type="button" onClick={logForensic} disabled={busy || !fPayload.trim()} className={`${button} mt-2`} style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}>
                SELLAR
              </button>
            </div>
          ) : (
            <WritableNotice />
          )}
        </>
      ) : null}

      {confirm ? <ConfirmAlertDialog confirm={confirm} onClose={() => setConfirm(null)} /> : null}
    </div>
  )
}


/** Confirmación destructiva del workbench: useModalChrome (pila de modales,
 *  Escape/Tab solo en el tope — revisión R7). */
function ConfirmAlertDialog({
  confirm,
  onClose,
}: {
  confirm: { title: string; message: string; onConfirm: () => void }
  onClose: () => void
}) {
  const panelRef = useModalChrome<HTMLDivElement>(true, onClose)
  return (
    <div role="alertdialog" aria-modal="true" aria-label={confirm.title} className="fixed inset-0 z-[90] flex items-center justify-center bg-obsidian/70 p-4 backdrop-blur-sm">
      <div ref={panelRef} tabIndex={-1} className="w-full max-w-sm rounded-2xl border border-hairline bg-surface/95 p-5 shadow-e3 outline-none">
        <p className="font-mono text-[10px] tracking-[0.18em]" style={{ color: 'var(--color-rose-warn)' }}>
          CONFIRMACIÓN
        </p>
        <h3 className="mt-1.5 text-sm font-semibold text-ink-100">{confirm.title}</h3>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-400">{confirm.message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${button} text-ink-400`} style={{ borderColor: 'var(--color-hairline)' }}>
            Cancelar
          </button>
          <button type="button" onClick={confirm.onConfirm} className={button} style={{ borderColor: 'var(--color-rose-warn)', color: 'var(--color-rose-warn)' }}>
            CONFIRMAR
          </button>
        </div>
      </div>
    </div>
  )
}
