import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Brain, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { HUD_EASE } from '../motionTokens'
import { useTheme } from '../ThemeContext'

type InspectorTab = 'memorias' | 'hechos' | 'tarea' | 'decisiones'

interface EpisodicRow {
  id: string
  timestamp: string
  scope: string
  projectId: string | null
  category: string
  summary: string
  rationale: string | null
  status: string
}

interface ProfileRow {
  id: string
  keyName: string
  category: string
  factValue: string
  confidence: number
  updatedAt: string
}

interface EngineStatus {
  dbPath: string
  modelId: string
  dimensions: number
  onnx: boolean
  episodicActive: number
  profileFacts: number
  forensicArtifacts: number
  taskEntries?: number
  taskByMode?: Record<string, number>
}

interface TaskRow {
  scope: string
  projectId: string | null
  keyName: string
  valueJson: string
  updatedAt: string
}

const STATUS_COLORS: Record<string, string> = {
  active: '#4ade80',
  superseded: '#fbbf24',
  deprecated: '#f87171',
}

export const MemoryInspectorModal = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { theme } = useTheme()
  const [tab, setTab] = useState<InspectorTab>('memorias')
  const [query, setQuery] = useState('')
  const [episodic, setEpisodic] = useState<EpisodicRow[]>([])
  const [profile, setProfile] = useState<ProfileRow[]>([])
  const [taskRows, setTaskRows] = useState<TaskRow[]>([])
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [ledgerOrder, setLedgerOrder] = useState('')
  const [ledgerOpinion, setLedgerOpinion] = useState('')
  const [ledgerJustification, setLedgerJustification] = useState('')
  const [ledgerSaving, setLedgerSaving] = useState(false)
  const [ledgerMsg, setLedgerMsg] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const bridge = window.ariaDesktop
      const [statusResult, episodicResult, profileResult, taskResult] = await Promise.all([
        bridge?.memoryStatus?.(),
        bridge?.memoryList?.({ kind: 'episodic', query: query.trim() || undefined, limit: 50 }),
        bridge?.memoryList?.({ kind: 'profile', limit: 100 }),
        bridge?.memoryTaskGet?.({}),
      ])
      if (statusResult?.ok && statusResult.data) setStatus(statusResult.data as unknown as EngineStatus)
      if (episodicResult?.ok && Array.isArray(episodicResult.data)) {
        setEpisodic(episodicResult.data as unknown as EpisodicRow[])
      }
      if (profileResult?.ok && Array.isArray(profileResult.data)) {
        setProfile(profileResult.data as unknown as ProfileRow[])
      }
      if (taskResult?.ok && Array.isArray(taskResult.data)) {
        setTaskRows(taskResult.data as unknown as TaskRow[])
      }
    } catch {
      // el inspector degrada a vacio, nunca rompe la app
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const invalidate = async (id: string) => {
    await window.ariaDesktop?.memoryInvalidate?.({ id })
    void refresh()
  }

  const removePreference = async (keyName: string) => {
    await window.ariaDesktop?.memoryDeletePreference?.({ keyName })
    void refresh()
  }

  const registerDecision = async () => {
    const order = ledgerOrder.trim()
    const opinion = ledgerOpinion.trim()
    const justification = ledgerJustification.trim()
    if (!order || !opinion) {
      setLedgerMsg('Falta la orden o tu opinion. La justificacion es tu armadura: complétala también.')
      return
    }
    setLedgerSaving(true)
    try {
      const stamp = new Date().toISOString()
      const log = await window.ariaDesktop?.memoryLog?.({
        scope: 'personal',
        author: 'user',
        category: 'decision',
        summary: `Orden ajena ejecutada: ${order}`,
        rationale: `Mi opinion: ${opinion}. Justificacion: ${justification || 'pendiente de armar'}.`,
      })
      await window.ariaDesktop?.memoryForensicLog?.({
        eventType: 'raw_log',
        scope: 'personal',
        sessionId: 'decision-ledger',
        payload: `[decision-ledger ${stamp}]\nORDEN: ${order}\nMI OPINION: ${opinion}\nJUSTIFICACION: ${justification || 'pendiente'}\nEJECUTADA: si`,
        metadata: { order, opinion, justification, stamp },
      })
      if (log?.ok) {
        setLedgerMsg('Registrada con sello de tiempo y hash verifiable.')
        setLedgerOrder('')
        setLedgerOpinion('')
        setLedgerJustification('')
        void refresh()
      } else {
        setLedgerMsg(`No se pudo registrar: ${log?.error ?? 'sin respuesta'}`)
      }
    } finally {
      setLedgerSaving(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: HUD_EASE }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 90,
            background: 'rgba(2, 6, 12, 0.72)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22, ease: HUD_EASE }}
            onClick={(event) => event.stopPropagation()}
            style={{
              width: 'min(860px, 100%)',
              maxHeight: '82vh',
              display: 'flex',
              flexDirection: 'column',
              background: theme.bgDeep,
              border: `1px solid ${theme.primaryDim}`,
              borderRadius: 18,
              boxShadow: `0 0 42px ${theme.primaryDim}44`,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '14px 18px',
                borderBottom: `1px solid ${theme.primaryDim}`,
              }}
            >
              <Brain size={17} style={{ color: theme.primary }} />
              <span className="orbitron" style={{ fontSize: 12, letterSpacing: 2, color: theme.primary }}>
                MEMORIA / KIVA
              </span>
              {status && (
                <span style={{ fontSize: 10, color: theme.textMuted, marginLeft: 8 }}>
                  {String(status.episodicActive)} activas · {String(status.profileFacts)} hechos ·{' '}
                  {String(status.taskEntries ?? 0)} en tarea ·{' '}
                  {status.onnx ? 'ONNX local' : 'fallback'} {String(status.dimensions)}d
                </span>
              )}
              <div style={{ flex: 1 }} />
              <button
                type="button"
                onClick={() => void refresh()}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: theme.textMuted, display: 'flex' }}
                title="Refrescar"
              >
                <RefreshCw size={15} />
              </button>
              <button
                type="button"
                onClick={onClose}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: theme.textMuted, display: 'flex' }}
                title="Cerrar"
              >
                <X size={17} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, padding: '10px 18px 0' }}>
              {(['memorias', 'hechos', 'tarea', 'decisiones'] as InspectorTab[]).map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  onClick={() => setTab(candidate)}
                  className="orbitron"
                  style={{
                    fontSize: 10,
                    letterSpacing: 1.6,
                    padding: '7px 14px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    border: `1px solid ${tab === candidate ? theme.primary : theme.primaryDim}`,
                    color: tab === candidate ? theme.primary : theme.textMuted,
                    background: tab === candidate ? `${theme.primary}14` : 'transparent',
                  }}
                >
                  {candidate.toUpperCase()}
                </button>
              ))}
              {tab === 'memorias' && (
                <div
                  style={{
                    marginLeft: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    border: `1px solid ${theme.primaryDim}`,
                    borderRadius: 8,
                    padding: '4px 10px',
                  }}
                >
                  <Search size={13} style={{ color: theme.textMuted }} />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar en la memoria..."
                    style={{
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: theme.textPrimary,
                      fontSize: 12,
                      width: 200,
                    }}
                  />
                </div>
              )}
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 18px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {loading && (
                <div style={{ fontSize: 11, color: theme.textMuted, padding: 12 }}>Cargando memoria...</div>
              )}

              {tab === 'memorias' &&
                !loading &&
                episodic.map((item) => (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: HUD_EASE }}
                    style={{
                      border: `1px solid ${theme.primaryDim}66`,
                      borderRadius: 10,
                      padding: '10px 12px',
                      display: 'flex',
                      gap: 10,
                      alignItems: 'flex-start',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                        <span
                          className="orbitron"
                          style={{ fontSize: 9, letterSpacing: 1, color: theme.primary, border: `1px solid ${theme.primaryDim}`, borderRadius: 5, padding: '2px 6px' }}
                        >
                          {item.category}
                        </span>
                        <span style={{ fontSize: 10, color: theme.textMuted }}>
                          {item.timestamp.slice(0, 10)} · {item.scope}
                          {item.projectId ? `/${item.projectId}` : ''}
                        </span>
                        <span style={{ fontSize: 9, color: STATUS_COLORS[item.status] ?? theme.textMuted, letterSpacing: 0.5 }}>
                          {item.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: theme.textPrimary, lineHeight: 1.45 }}>{item.summary}</div>
                      {item.rationale && (
                        <div style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 3, lineHeight: 1.4 }}>{item.rationale}</div>
                      )}
                    </div>
                    {item.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void invalidate(item.id)}
                        title="Invalidar (queda en el ledger para auditoria)"
                        style={{
                          background: 'transparent',
                          border: `1px solid ${theme.primaryDim}`,
                          borderRadius: 7,
                          cursor: 'pointer',
                          color: theme.textMuted,
                          display: 'flex',
                          padding: 6,
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </motion.div>
                ))}

              {tab === 'memorias' && !loading && episodic.length === 0 && (
                <div style={{ fontSize: 11, color: theme.textMuted, padding: 12 }}>
                  Sin memorias {query.trim() ? 'que coincidan con la busqueda' : 'todavia'}.
                </div>
              )}

              {tab === 'hechos' &&
                !loading &&
                profile.map((fact) => (
                  <motion.div
                    key={fact.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: HUD_EASE }}
                    style={{
                      border: `1px solid ${theme.primaryDim}66`,
                      borderRadius: 10,
                      padding: '10px 12px',
                      display: 'flex',
                      gap: 10,
                      alignItems: 'center',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 3 }}>
                        <span className="orbitron" style={{ fontSize: 9, letterSpacing: 1, color: theme.secondary }}>
                          {fact.category}
                        </span>
                        <span className="orbitron" style={{ fontSize: 10, color: theme.primary }}>
                          {fact.keyName}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: theme.textPrimary }}>{fact.factValue}</div>
                    </div>
                    <span style={{ fontSize: 9, color: theme.textMuted }}>conf {fact.confidence.toFixed(2)}</span>
                    <button
                      type="button"
                      onClick={() => void removePreference(fact.keyName)}
                      title="Eliminar hecho"
                      style={{
                        background: 'transparent',
                        border: `1px solid ${theme.primaryDim}`,
                        borderRadius: 7,
                        cursor: 'pointer',
                        color: theme.textMuted,
                        display: 'flex',
                        padding: 6,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </motion.div>
                ))}

              {tab === 'tarea' &&
                !loading &&
                taskRows.map((item, index) => (
                  <motion.div
                    key={`${item.scope}-${item.keyName}-${String(index)}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: HUD_EASE }}
                    style={{
                      border: `1px solid ${theme.primaryDim}66`,
                      borderRadius: 10,
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                      <span
                        className="orbitron"
                        style={{ fontSize: 9, letterSpacing: 1, color: theme.primary, border: `1px solid ${theme.primaryDim}`, borderRadius: 5, padding: '2px 6px' }}
                      >
                        {item.scope}
                      </span>
                      <span className="orbitron" style={{ fontSize: 10, color: theme.secondary }}>
                        {item.keyName}
                      </span>
                      <span style={{ fontSize: 9, color: theme.textMuted, marginLeft: 'auto' }}>
                        {item.updatedAt.slice(0, 10)}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: theme.textPrimary, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.valueJson.slice(0, 600)}</div>
                  </motion.div>
                ))}

              {tab === 'tarea' && !loading && taskRows.length === 0 && (
                <div style={{ fontSize: 11, color: theme.textMuted, padding: 12 }}>Sin estado de tarea por modo todavia. Se llena solo al conversar.</div>
              )}

              {tab === 'hechos' && !loading && profile.length === 0 && (
                <div style={{ fontSize: 11, color: theme.textMuted, padding: 12 }}>Sin hechos permanentes todavia.</div>
              )}

              {tab === 'decisiones' && (
                <div
                  style={{
                    border: `1px solid ${theme.primaryDim}66`,
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 10, color: theme.textMuted, lineHeight: 1.5 }}>
                    Alguien decidio sin pedirte opinion. Registra aqui: orden, tu postura y tu
                    justificacion. KIVA sella esto con fecha y hash: acatar sin perder autoría.
                  </div>
                  <input
                    value={ledgerOrder}
                    onChange={(event) => setLedgerOrder(event.target.value)}
                    placeholder="La orden: que decidieron, quien"
                    style={{ background: 'transparent', border: `1px solid ${theme.primaryDim}`, borderRadius: 8, padding: '8px 10px', color: theme.textPrimary, fontSize: 12, outline: 'none' }}
                  />
                  <input
                    value={ledgerOpinion}
                    onChange={(event) => setLedgerOpinion(event.target.value)}
                    placeholder="Mi opinion: que habria hecho yo"
                    style={{ background: 'transparent', border: `1px solid ${theme.primaryDim}`, borderRadius: 8, padding: '8px 10px', color: theme.textPrimary, fontSize: 12, outline: 'none' }}
                  />
                  <input
                    value={ledgerJustification}
                    onChange={(event) => setLedgerJustification(event.target.value)}
                    placeholder="Mi justificacion: por que mi opcion es mejor (tu armadura)"
                    style={{ background: 'transparent', border: `1px solid ${theme.primaryDim}`, borderRadius: 8, padding: '8px 10px', color: theme.textPrimary, fontSize: 12, outline: 'none' }}
                  />
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={() => void registerDecision()}
                      disabled={ledgerSaving}
                      className="orbitron"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 9,
                        letterSpacing: 1.4,
                        padding: '8px 14px',
                        borderRadius: 8,
                        cursor: ledgerSaving ? 'default' : 'pointer',
                        border: `1px solid ${theme.primaryDim}`,
                        color: theme.primary,
                        background: `${theme.primary}14`,
                        opacity: ledgerSaving ? 0.6 : 1,
                      }}
                    >
                      <Plus size={12} />
                      REGISTRAR
                    </button>
                    {ledgerMsg && <span style={{ fontSize: 10, color: theme.textMuted }}>{ledgerMsg}</span>}
                  </div>
                </div>
              )}

              {tab === 'decisiones' &&
                !loading &&
                episodic
                  .filter((item) => item.category === 'decision')
                  .map((item) => (
                    <div
                      key={item.id}
                      style={{
                        border: `1px solid ${theme.primaryDim}66`,
                        borderRadius: 10,
                        padding: '10px 12px',
                      }}
                    >
                      <div style={{ fontSize: 9, color: theme.textMuted, marginBottom: 3 }}>
                        {item.timestamp.slice(0, 10)} · decision
                      </div>
                      <div style={{ fontSize: 12, color: theme.textPrimary }}>{item.summary}</div>
                      {item.rationale && (
                        <div style={{ fontSize: 10.5, color: theme.textMuted, marginTop: 3, lineHeight: 1.45 }}>{item.rationale}</div>
                      )}
                    </div>
                  ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
