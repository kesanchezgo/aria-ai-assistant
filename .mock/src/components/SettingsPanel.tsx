import { useState, type ReactNode } from 'react'
import { Field, Num, Segmented, Slider, Text, Toggle } from './Controls'
import { InstrumentFrame } from './InstrumentFrame'
import { KivaWordmark } from './KivaMark'
import { useModalChrome } from '../lib/useModalChrome'
import { DEFAULT_SETTINGS, INTERACTION_DIRECTIVES, OPERATORS, policyFor, TIER_META, type Operator, type Settings } from '../lib/kiva'

/** Multi-line text for identity prose (the twin's essence, DNA, voice).
 *  Matches the mono input styling so the config panel stays cohesive. */
function Area({ value, onChange, rows = 3 }: { value: string; onChange: (v: string) => void; rows?: number }) {
  return (
    <textarea
      rows={rows}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full resize-none rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-100 placeholder:text-ink-600 transition-colors focus:border-sky-core/40 focus:outline-none"
    />
  )
}

/**
 * A mock diagnostic action (mirrors the repo's "Probar…" / "Listar…" buttons).
 * Runs a simulated round-trip and reports a transient OK so the console feels live.
 */
function MockAction({ label, tone = 'sky' }: { label: string; tone?: 'sky' | 'amber' | 'emerald' }) {
  const [status, setStatus] = useState<'idle' | 'running' | 'ok'>('idle')
  const run = () => {
    if (status === 'running') return
    setStatus('running')
    setTimeout(() => {
      setStatus('ok')
      setTimeout(() => setStatus('idle'), 1400)
    }, 900)
  }
  const color =
    status === 'ok'
      ? 'var(--color-emerald-ok)'
      : tone === 'amber'
        ? 'var(--color-amber-tac)'
        : tone === 'emerald'
          ? 'var(--color-emerald-ok)'
          : 'var(--color-sky-core)'
  return (
    <button
      onClick={run}
      className="group inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.03] active:scale-[0.98]"
      style={{ borderColor: 'var(--color-hairline)', color }}
    >
      <span
        className="size-1.5 rounded-full transition-all"
        style={{
          backgroundColor: color,
          boxShadow: status === 'idle' ? 'none' : `0 0 6px ${color}`,
          animation: status === 'running' ? 'core-pulse 0.9s ease-in-out infinite' : 'none',
        }}
      />
      {status === 'running' ? 'RUNNING…' : status === 'ok' ? 'OK ✓' : label}
    </button>
  )
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2 py-3">{children}</div>
}

/**
 * A guarded destructive action. First click arms it (you must confirm), the
 * second runs it. In this build there is no live memory store to wipe, so the
 * outcome is reported honestly as SIMULADO rather than faking a real success.
 */
function DangerAction({ label }: { label: string }) {
  const [phase, setPhase] = useState<'idle' | 'armed' | 'running' | 'done'>('idle')
  const color = phase === 'done' ? 'var(--color-emerald-ok)' : 'var(--color-amber-tac)'
  const run = () => {
    if (phase === 'idle') {
      setPhase('armed')
      setTimeout(() => setPhase((p) => (p === 'armed' ? 'idle' : p)), 3200)
      return
    }
    if (phase === 'armed') {
      setPhase('running')
      setTimeout(() => {
        setPhase('done')
        setTimeout(() => setPhase('idle'), 1800)
      }, 900)
    }
  }
  const text =
    phase === 'armed'
      ? '¿CONFIRMAR? · SIMULADO'
      : phase === 'running'
        ? 'RUNNING…'
        : phase === 'done'
          ? 'SIMULADO ✓'
          : label
  return (
    <button
      onClick={run}
      title="Sin almacén de memoria en vivo en esta build — la acción se simula"
      className="group inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.03] active:scale-[0.98]"
      style={{ borderColor: phase === 'armed' ? 'var(--color-amber-tac)' : 'var(--color-hairline)', color }}
    >
      <span
        className="size-1.5 rounded-full transition-all"
        style={{
          backgroundColor: color,
          boxShadow: phase === 'idle' ? 'none' : `0 0 6px ${color}`,
          animation: phase === 'running' ? 'core-pulse 0.9s ease-in-out infinite' : 'none',
        }}
      />
      {text}
    </button>
  )
}

/** Config is owner-only: secondary operators hit a tenant lock (mirrors
 *  `creator profile is immutable for secondary operator` in retrieval.ts). */
function LockOverlay({ operator, onSwitchOwner }: { operator: Operator; onSwitchOwner: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-surface/80 px-8 text-center backdrop-blur-xl">
      <span className="flex size-14 items-center justify-center rounded-2xl border border-amber-tac/30 text-amber-tac" style={{ boxShadow: '0 0 24px rgba(245,158,11,0.15)' }}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
          <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
          <circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <div>
        <div className="font-mono text-[12px] tracking-[0.2em] text-ink-100">CONFIGURACIÓN RESERVADA AL OWNER</div>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-ink-400">
          El operador activo <span style={{ color: operator.accent }}>{operator.tag}</span> no puede escribir el perfil
          del creador ni ajustar el sistema. El acceso a la memoria se limita a sus niveles de confianza.
        </p>
      </div>
      <button
        onClick={onSwitchOwner}
        className="inline-flex items-center gap-2 rounded-md border border-sky-core/40 px-4 py-2 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98]"
      >
        CAMBIAR A OWNER
      </button>
    </div>
  )
}

type Props = {
  open: boolean
  onClose: () => void
  settings: Settings
  onSettings: (s: Settings) => void
  operator: Operator
  onOperator: (id: Operator['id']) => void
  onThemeChange: (t: Settings['appearance']['theme']) => void
  onSave: () => void
  onReset: () => void
  onInspectMemory: () => void
}

const SECTIONS = [
  { id: 'general', label: 'GENERAL' },
  { id: 'identity', label: 'IDENTITY · KIVA' },
  { id: 'api', label: 'API' },
  { id: 'health', label: 'SESSION HEALTH' },
  { id: 'chat', label: 'CHAT · LLM' },
  { id: 'stt', label: 'TRANSCRIPTION · STT' },
  { id: 'tts', label: 'VOICE · TTS' },
  { id: 'audio', label: 'AUDIO CAPTURE' },
  { id: 'overlay', label: 'OVERLAY' },
  { id: 'ambient', label: 'AMBIENT · HUD' },
  { id: 'memory', label: 'MEMORY' },
  { id: 'diag', label: 'DIAGNOSTICS' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

export function SettingsPanel({
  open,
  onClose,
  settings,
  onSettings,
  operator,
  onOperator,
  onThemeChange,
  onSave,
  onReset,
  onInspectMemory,
}: Props) {
  const [tab, setTab] = useState<SectionId>('general')
  const [saved, setSaved] = useState(false)
  const panelRef = useModalChrome<HTMLDivElement>(open, onClose)
  if (!open) return null

  const save = () => {
    onSave() // persist to storage so changes survive a reload
    setSaved(true)
    setTimeout(() => {
      setSaved(false)
      onClose()
    }, 650)
  }

  // Guard against a stale settings shape (e.g. after hot-reload)
  const s: Settings = { ...DEFAULT_SETTINGS, ...settings }
  // patch a single group
  const p = <K extends keyof Settings>(key: K, patch: Partial<Settings[K]>) =>
    onSettings({ ...s, [key]: { ...s[key], ...patch } })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8">
      <div onClick={onClose} className="animate-scrim absolute inset-0 bg-obsidian/60 backdrop-blur-sm" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Configuración del sistema"
        tabIndex={-1}
        className="animate-settle relative flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface/90 shadow-e4 backdrop-blur-2xl outline-none sm:flex-row"
      >
        <InstrumentFrame />
        {!operator.canConfig && <LockOverlay operator={operator} onSwitchOwner={() => onOperator('owner')} />}
        {/* When locked, the panel behind the overlay is inert so Tab can't reach
            the hidden controls — only the LockOverlay's own actions stay focusable.
            display:contents keeps the flex row layout intact. */}
        <div style={{ display: 'contents' }} inert={!operator.canConfig || undefined}>
        {/* left rail */}
        <nav role="tablist" aria-label="Secciones de configuración" className="flex w-full shrink-0 flex-col border-b border-hairline sm:w-52 sm:border-r sm:border-b-0">
          {/* El wordmark ocupa demasiado en móvil — solo se muestra en el rail lateral (sm+) */}
          <div className="hidden border-b border-hairline px-4 py-3.5 sm:block">
            <KivaWordmark tagline="Cognitive Twin" />
          </div>
          <div className="flex flex-1 flex-row gap-1 overflow-x-auto p-2 sm:flex-col sm:gap-0.5 sm:overflow-y-auto">
            {SECTIONS.map((sec) => {
              const active = sec.id === tab
              return (
                <button
                  key={sec.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(sec.id)}
                  className="flex w-auto shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[10px] whitespace-nowrap tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.03] hover:text-ink-100 active:scale-[0.98] sm:w-full sm:shrink"
                  style={{
                    color: active ? 'var(--color-ink-100)' : 'var(--color-ink-400)',
                    backgroundColor: active ? 'var(--color-surface-deep)' : 'transparent',
                  }}
                >
                  <span
                    className="w-px rounded-full transition-all duration-200"
                    style={{
                      height: active ? '0.75rem' : '0.375rem',
                      backgroundColor: active ? 'var(--color-sky-core)' : 'var(--color-ink-600)',
                      boxShadow: active ? '0 0 6px var(--color-sky-core)' : 'none',
                    }}
                  />
                  {sec.label}
                </button>
              )
            })}
          </div>
          <button
            onClick={onReset}
            className="m-2 rounded-md border border-hairline py-1.5 font-mono text-[10px] tracking-[0.15em] text-amber-tac transition-colors hover:bg-amber-tac/5"
          >
            RESTORE DEFAULTS
          </button>
        </nav>

        {/* content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
            <div className="min-w-0">
              <span className="font-mono text-[12px] tracking-[0.24em] text-sky-core">
                {SECTIONS.find((x) => x.id === tab)?.label}
              </span>
              <span
                key={tab}
                className="mt-2 block h-px w-14 origin-left bg-gradient-to-r from-sky-core to-transparent"
                style={{ animation: 'sweep 0.42s cubic-bezier(0.22,1,0.36,1) both' }}
              />
            </div>
            <button
              onClick={onClose}
              className="flex size-6 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90"
              aria-label="Cerrar"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <div key={tab} role="tabpanel" className="animate-rise flex-1 divide-y divide-hairline overflow-y-auto px-6 py-1">
            {tab === 'general' && (
              <>
                <Field label="THEME" hint="Core Obsidian / Daylight / follow OS">
                  <Segmented
                    value={s.appearance.theme}
                    onChange={(v) => onThemeChange(v)}
                    options={[
                      { k: 'system', label: 'SYSTEM' },
                      { k: 'dark', label: 'OBSIDIAN' },
                      { k: 'light', label: 'DAYLIGHT' },
                    ]}
                  />
                </Field>
                <Field label="CONTRASTE" hint="Alto contraste — ink al máximo, bordes sólidos, foco reforzado (AAA)">
                  <Segmented
                    value={s.appearance.contrast ?? 'normal'}
                    onChange={(v) => p('appearance', { contrast: v as 'normal' | 'high' })}
                    options={[
                      { k: 'normal', label: 'ESTÁNDAR' },
                      { k: 'high', label: 'ALTO' },
                    ]}
                  />
                </Field>
              </>
            )}

            {tab === 'identity' && (
              <>
                <div className="py-3">
                  <p className="rounded-lg border border-sky-core/25 bg-sky-core/[0.06] px-3 py-2.5 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-400">
                    <span className="text-sky-core">Kernel de identidad.</span> Reflejo de{' '}
                    <span className="text-ink-100">IDENTITY.md</span> / identity-kernel.es.md. KIVA no es un
                    asistente servicial: es un clon cognitivo con carácter propio. Este kernel es{' '}
                    <span className="text-ink-100">estable</span> — solo lleva lo que nunca debe derivar; los
                    hechos dinámicos viven en <span className="text-ink-100">Memory</span> (user_core_profile /
                    episódica). Las lentes solo afinan el registro, nunca reemplazan quién es.
                  </p>
                </div>
                <Field label="NOMBRE DE LA ENTIDAD">
                  <Text value={s.identity.name} onChange={(v) => p('identity', { name: v })} />
                </Field>
                <Field label="ESENCIA" hint="Naturaleza ontológica — quién es KIVA" help="La definición de fondo de qué ES KIVA: no un asistente servicial, sino un clon cognitivo con carácter. Este texto ancla todo lo demás y rara vez debería cambiar." stacked>
                  <Area value={s.identity.essence} onChange={(v) => p('identity', { essence: v })} rows={3} />
                </Field>
                <Field label="ADN PSICOLÓGICO" hint="Carácter y patrones de conducta" help="Los rasgos de temperamento y los patrones de conducta que dan a KIVA su forma de reaccionar: qué le entusiasma, qué le irrita, cómo prioriza. Es la personalidad, no los datos." stacked>
                  <Area value={s.identity.dna} onChange={(v) => p('identity', { dna: v })} rows={4} />
                </Field>
                <Field label="VALORES FIRMADOS" hint="Auditados S1–S2 · su brújula" stacked help="Los principios innegociables que actúan como brújula moral de KIVA. Están auditados (S1–S2) para que no deriven; guían cada juicio y cada negativa.">
                  <Area value={s.identity.values} onChange={(v) => p('identity', { values: v })} rows={5} />
                </Field>
                <Field label="MÉTODO" hint="Cómo aborda un problema (y las decisiones ajenas)" help="La forma en que KIVA razona: cómo descompone un problema, cómo evalúa opciones y cómo cuestiona las decisiones ajenas. Define su estilo de pensamiento, no su tono." stacked>
                  <Area value={s.identity.method} onChange={(v) => p('identity', { method: v })} rows={3} />
                </Field>
                <Field label="VOZ · HUELLA LINGÜÍSTICA" hint="Cadencia arequipeña + rigor técnico en inglés" help="El sello lingüístico de KIVA: vocabulario, muletillas, cadencia y mezcla de idiomas. Es lo que hace que un texto suyo suene inconfundiblemente a ti, no a un modelo genérico." stacked>
                  <Area value={s.identity.voice} onChange={(v) => p('identity', { voice: v })} rows={3} />
                </Field>
                <Field label="COSMOVISIÓN" hint="Cómo especula en terreno reflexivo" help="El marco con el que KIVA especula sobre lo abstracto, lo filosófico o lo incierto: sus creencias de fondo sobre el mundo cuando no hay una respuesta correcta." stacked>
                  <Area value={s.identity.cosmovision} onChange={(v) => p('identity', { cosmovision: v })} rows={3} />
                </Field>
                <Field label="PROHIBIDO" hint="Registros que traicionan al gemelo" help="Registros, frases o comportamientos que traicionan la identidad del gemelo (p. ej. el tono servicial de asistente). KIVA los evita activamente." stacked>
                  <Area value={s.identity.forbidden} onChange={(v) => p('identity', { forbidden: v })} rows={2} />
                </Field>

                {/* Social register is NOT a dial — it adapts by interlocutor relation
                    + trust (stylometry.policyFor). Permissions are read-only, derived. */}
                <div className="pt-4 pb-1 font-mono text-[10px] tracking-[0.2em] text-ink-600">
                  FILTRO SOCIAL · PERMISOS POR INTERLOCUTOR
                </div>
                <p className="pb-2 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-600">
                  Derivado del grafo social (relación + trust). El registro y el acceso a memoria se
                  ajustan solos — <span className="text-ink-400">no se configuran a mano</span>. Solo el OWNER
                  edita este núcleo.
                </p>
                <div className="grid gap-2 pb-3">
                  {OPERATORS.map((op) => {
                    const policy = policyFor(op.relation, op.trust)
                    return (
                      <div
                        key={op.id}
                        className="rounded-lg border border-hairline bg-surface-deep/40 px-3 py-2.5"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: op.accent, boxShadow: `0 0 6px ${op.accent}` }} />
                          <span className="font-mono text-[10.5px] tracking-[0.12em] text-ink-100">{op.label}</span>
                          <span className="font-mono text-[9px] tracking-[0.1em] text-ink-600">
                            {op.relation} · trust {op.trust.toFixed(2)}
                          </span>
                          {op.canConfig && (
                            <span className="ml-auto rounded-sm bg-sky-core/15 px-1.5 py-0.5 font-mono text-[8px] tracking-[0.1em] text-sky-core" title="isOwnerTenant · escribe perfil y sella memoria">
                              CONFIG + SEAL
                            </span>
                          )}
                        </div>
                        {/* register directive (INTERACTION_DIRECTIVES) */}
                        <div className="mt-1.5 flex items-baseline gap-1.5 pl-4.5">
                          <span className="shrink-0 font-mono text-[9px] tracking-[0.08em] text-ink-600">{policy}:</span>
                          <span className="font-mono text-[10px] leading-relaxed tracking-[0.02em] text-ink-400">
                            {INTERACTION_DIRECTIVES[policy]}
                          </span>
                        </div>
                        {/* tier access grants (retrieval.ts tier gate) */}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-4.5">
                          {(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] as const).map((t) => {
                            const granted = op.tiers.includes(t)
                            const meta = TIER_META[t]
                            return (
                              <span
                                key={t}
                                className="rounded-sm px-1.5 py-0.5 font-mono text-[8px] tracking-[0.1em]"
                                style={{
                                  color: granted ? meta.color : 'var(--color-ink-600)',
                                  backgroundColor: granted ? `${meta.color}1a` : 'transparent',
                                  border: granted ? 'none' : '1px dashed var(--color-hairline)',
                                  textDecoration: granted ? 'none' : 'line-through',
                                  opacity: granted ? 1 : 0.5,
                                }}
                                title={granted ? `Lee ${meta.label}` : `Sin acceso a ${meta.label}`}
                              >
                                {meta.label}
                              </span>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {tab === 'api' && (
              <>
                <Field label="BASE URL" help="Dirección del backend HOCMA con el que habla KIVA. Apunta a tu servidor local (p. ej. http://localhost:8080) o a la instancia remota que orquesta memoria y razonamiento." stacked>
                  <Text wide value={s.api.baseUrl} onChange={(v) => p('api', { baseUrl: v })} />
                </Field>
                <Field label="TIMEOUT">
                  <Num value={s.api.timeoutSeconds} unit="s" onChange={(v) => p('api', { timeoutSeconds: v })} />
                </Field>
                <Field label="RETRY COUNT" help="Cuántas veces se reintenta una petición fallida antes de rendirse. Cada reintento espera un poco más (ver INITIAL BACKOFF).">
                  <Num value={s.api.retryCount} onChange={(v) => p('api', { retryCount: v })} />
                </Field>
                <Field label="INITIAL BACKOFF" help="Espera base (en ms) antes del primer reintento. Crece de forma exponencial en cada intento posterior para no saturar un backend que se está recuperando.">
                  <Num value={s.api.initialBackoffMs} unit="ms" onChange={(v) => p('api', { initialBackoffMs: v })} />
                </Field>
                <Field label="ENABLE STREAMING" hint="Show first token sooner via /message/stream" help="Muestra la respuesta token a token según llega, en vez de esperar al mensaje completo. Se siente más vivo y reduce la latencia percibida.">
                  <Toggle on={s.api.enableStreaming} onChange={(v) => p('api', { enableStreaming: v })} />
                </Field>
                <Field label="STREAM ENDPOINT" help="Plantilla de ruta para el canal de streaming (p. ej. /message/stream). Solo se usa cuando ENABLE STREAMING está activo." stacked>
                  <Text wide value={s.api.streamEndpointTemplate} onChange={(v) => p('api', { streamEndpointTemplate: v })} />
                </Field>
                <Field label="AUTO-IMPORT BUNDLE" hint="When sessions = 0" help="Si al arrancar no hay sesiones, KIVA carga automáticamente un paquete de sesiones semilla desde SESSION BUNDLE PATH para no empezar en blanco.">
                  <Toggle on={s.api.autoImportBundle} onChange={(v) => p('api', { autoImportBundle: v })} />
                </Field>
                <Field label="SESSION BUNDLE PATH" help="Ruta al archivo de sesiones que se importa cuando AUTO-IMPORT BUNDLE está activo." stacked>
                  <Text wide value={s.api.sessionBundlePath} onChange={(v) => p('api', { sessionBundlePath: v })} />
                </Field>
                <Field label="IMPORT STRICT CHECK" help="Valida la integridad del paquete al importarlo y rechaza sesiones corruptas o con esquema incompatible en vez de cargarlas a medias.">
                  <Toggle on={s.api.importStrictCheck} onChange={(v) => p('api', { importStrictCheck: v })} />
                </Field>
                <Field label="BOOTSTRAP CAPTURE FILE" help="Archivo donde se vuelca la traza de arranque para diagnóstico. Útil para reproducir problemas de inicialización." stacked>
                  <Text wide value={s.api.bootstrapCaptureFile} onChange={(v) => p('api', { bootstrapCaptureFile: v })} />
                </Field>
                <ActionRow>
                  <MockAction label="TEST API + SESSIONS" />
                </ActionRow>
              </>
            )}

            {tab === 'health' && (
              <>
                <Field label="WARN BEFORE" hint="Warn before session expiry" help="Con cuánta antelación (en segundos) KIVA te avisa de que la sesión está por caducar, para que puedas renovarla sin perder contexto.">
                  <Num value={s.sessionHealth.warnBeforeSeconds} unit="s" onChange={(v) => p('sessionHealth', { warnBeforeSeconds: v })} />
                </Field>
                <Field label="CHECK INTERVAL" help="Cada cuántos segundos KIVA sondea el estado de la sesión. Intervalos más cortos detectan problemas antes a cambio de un poco más de tráfico.">
                  <Num value={s.sessionHealth.checkIntervalSeconds} unit="s" onChange={(v) => p('sessionHealth', { checkIntervalSeconds: v })} />
                </Field>
                <Field label="MIN HEALTHY LEFT" help="Umbral mínimo de vida restante para considerar la sesión sana. Por debajo de este valor se marca como en riesgo y, si procede, se recupera.">
                  <Num value={s.sessionHealth.minHealthySecondsLeft} unit="s" onChange={(v) => p('sessionHealth', { minHealthySecondsLeft: v })} />
                </Field>
                <Field label="AUTO RECOVER" help="Renueva o reabre la sesión automáticamente cuando cae por debajo del umbral sano, sin que tengas que intervenir.">
                  <Toggle on={s.sessionHealth.autoRecover} onChange={(v) => p('sessionHealth', { autoRecover: v })} />
                </Field>
              </>
            )}

            {tab === 'chat' && (
              <>
                <Field label="PROVIDER" help="Qué motor de lenguaje razona por KIVA. OPENAI-COMPAT sirve para cualquier API con ese formato; ANTHROPIC para modelos Claude; LOCAL para un modelo que corre en tu máquina sin salir a internet.">
                  <Segmented
                    value={s.chat.provider}
                    onChange={(v) => p('chat', { provider: v })}
                    options={[
                      { k: 'OpenAiCompatible', label: 'OPENAI-COMPAT' },
                      { k: 'Anthropic', label: 'ANTHROPIC' },
                      { k: 'Local', label: 'LOCAL' },
                    ]}
                  />
                </Field>
                <Field label="BASE URL" stacked>
                  <Text wide value={s.chat.baseUrl} onChange={(v) => p('chat', { baseUrl: v })} />
                </Field>
                <Field label="ENDPOINT" stacked>
                  <Text wide value={s.chat.endpoint} onChange={(v) => p('chat', { endpoint: v })} />
                </Field>
                <Field label="MODEL" help="Identificador del modelo a usar (p. ej. gpt-4o, claude-opus-4-8). Debe existir en el proveedor seleccionado; usa LIST MODELS para ver los disponibles." stacked>
                  <Text wide value={s.chat.model} onChange={(v) => p('chat', { model: v })} />
                </Field>
                <Field label="TIMEOUT">
                  <Num value={s.chat.timeoutSeconds} unit="s" onChange={(v) => p('chat', { timeoutSeconds: v })} />
                </Field>
                <Field
                  label="API KEY"
                  hint={s.chat.apiKey ? 'Encrypted key stored · never returned to renderer' : 'Stored via OS secure storage'}
                  help="Credencial para autenticar con el proveedor de lenguaje. Se guarda cifrada en el almacén seguro del sistema operativo y nunca se devuelve al interfaz. Déjala vacía si usas un modelo LOCAL."
                  stacked
                >
                  <div className="flex items-center gap-2">
                    <Text wide password placeholder="sk-…" value={s.chat.apiKey} onChange={(v) => p('chat', { apiKey: v })} />
                    {s.chat.apiKey && (
                      <button
                        onClick={() => p('chat', { apiKey: '' })}
                        className="shrink-0 rounded-md border border-amber-tac/30 px-2.5 py-1.5 font-mono text-[10px] tracking-[0.12em] text-amber-tac transition-colors hover:bg-amber-tac/5"
                      >
                        CLEAR
                      </button>
                    )}
                  </div>
                </Field>
                <ActionRow>
                  <MockAction label="LIST MODELS" />
                  <MockAction label="TEST CHAT" tone="emerald" />
                </ActionRow>
              </>
            )}

            {tab === 'stt' && (
              <>
                <Field label="ENABLE STT" help="Activa el oído de KIVA: convierte el audio (tu micrófono o el sistema) en texto para que pueda escuchar reuniones, entrevistas o dictado.">
                  <Toggle on={s.transcription.enabled} onChange={(v) => p('transcription', { enabled: v })} />
                </Field>
                <Field label="ENGINE" help="Dónde se transcribe el audio. WHISPER · CPU corre localmente y privado, sin subir tu voz a la nube; OPENAI · API es más rápido y preciso pero envía el audio a un servicio externo.">
                  <Segmented
                    value={s.transcription.engine}
                    onChange={(v) => p('transcription', { engine: v })}
                    options={[
                      { k: 'WhisperLocal', label: 'WHISPER · CPU' },
                      { k: 'OpenAiCompatible', label: 'OPENAI · API' },
                    ]}
                  />
                </Field>
                {s.transcription.engine === 'WhisperLocal' ? (
                  <>
                    <Field label="WHISPER EXECUTABLE" help="Ruta al binario de whisper.cpp instalado en tu equipo. KIVA lo invoca para transcribir sin salir a internet." stacked>
                      <Text wide value={s.transcription.whisperExecutablePath} onChange={(v) => p('transcription', { whisperExecutablePath: v })} />
                    </Field>
                    <Field label="WHISPER MODEL" help="Ruta al archivo de pesos del modelo (.bin/.gguf). Modelos más grandes transcriben mejor pero consumen más CPU y RAM." stacked>
                      <Text wide value={s.transcription.whisperModelPath} onChange={(v) => p('transcription', { whisperModelPath: v })} />
                    </Field>
                    <Field label="THREADS (CPU)" help="Núcleos de CPU dedicados a la transcripción local. Más hilos = más rápido, pero deja algunos libres para no ahogar el resto del sistema.">
                      <Num value={s.transcription.whisperThreads} min={1} max={32} onChange={(v) => p('transcription', { whisperThreads: v })} />
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label="BASE URL" stacked>
                      <Text wide value={s.transcription.baseUrl} onChange={(v) => p('transcription', { baseUrl: v })} />
                    </Field>
                    <Field label="ENDPOINT" stacked>
                      <Text wide value={s.transcription.endpoint} onChange={(v) => p('transcription', { endpoint: v })} />
                    </Field>
                    <Field label="API KEY" help="Credencial para el servicio de transcripción por API. Se guarda cifrada en el almacén seguro del sistema." stacked>
                      <Text wide password placeholder="sk-…" value={s.transcription.apiKey} onChange={(v) => p('transcription', { apiKey: v })} />
                    </Field>
                    <Field label="MODEL" stacked>
                      <Text wide value={s.transcription.model} onChange={(v) => p('transcription', { model: v })} />
                    </Field>
                  </>
                )}
                <Field label="LANGUAGE" help="Idioma esperado del audio como código ISO (es, en) o 'auto' para detección automática. Fijarlo mejora la precisión.">
                  <Text value={s.transcription.language} onChange={(v) => p('transcription', { language: v })} />
                </Field>
                <Field label="PROMPT" help="Pista de contexto que se pasa al transcriptor para acertar con nombres propios, jerga o siglas frecuentes en tu dominio (p. ej. 'HOCMA, KIVA, Arequipa')." stacked>
                  <Text wide mono={false} value={s.transcription.prompt} onChange={(v) => p('transcription', { prompt: v })} />
                </Field>
                <Field label="TIMEOUT">
                  <Num value={s.transcription.timeoutSeconds} unit="s" onChange={(v) => p('transcription', { timeoutSeconds: v })} />
                </Field>
                <ActionRow>
                  <MockAction label={s.transcription.engine === 'WhisperLocal' ? 'TEST STT · LOCAL' : 'TEST STT · API'} />
                </ActionRow>
              </>
            )}

            {tab === 'tts' && (
              <>
                <Field label="ENABLE VOICE" help="Da voz a KIVA: sintetiza sus respuestas en audio hablado en vez de solo mostrarlas como texto.">
                  <Toggle on={s.voice.enabled} onChange={(v) => p('voice', { enabled: v })} />
                </Field>
                <Field label="ENGINE" help="Motor de síntesis de voz a usar (p. ej. F5-TTS, Chatterbox). Determina qué opciones de abajo tienen efecto." stacked>
                  <Text wide value={s.voice.engine} onChange={(v) => p('voice', { engine: v })} />
                </Field>
                <Field label="SERVICE BASE URL" stacked>
                  <Text wide value={s.voice.serviceBaseUrl} onChange={(v) => p('voice', { serviceBaseUrl: v })} />
                </Field>
                <Field label="REFERENCE AUDIO" help="Clip de tu voz que el motor clona para que KIVA suene como tú. Bastan unos segundos de audio limpio." stacked>
                  <Text wide value={s.voice.refAudio} onChange={(v) => p('voice', { refAudio: v })} />
                </Field>
                <Field label="REFERENCE TEXT" hint="Transcript of the reference clip (optional)" help="Transcripción exacta del clip de referencia. Ayuda al clonado a alinear voz y texto; déjalo vacío para que se detecte automáticamente." stacked>
                  <Text wide mono={false} placeholder="(auto-detect)" value={s.voice.refText} onChange={(v) => p('voice', { refText: v })} />
                </Field>
                <Field label="STYLE" help="Registro emocional o de entrega de la voz (p. ej. neutral, cálido, enérgico), si el motor lo soporta.">
                  <Text value={s.voice.style} onChange={(v) => p('voice', { style: v })} />
                </Field>
                <Field label="SPEED">
                  <Slider value={s.voice.speed} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => p('voice', { speed: v })} />
                </Field>
                <Field label="NFE STEP" help="Pasos de refinado del sintetizador. Más pasos = audio más limpio y natural, a cambio de tardar más en generarse.">
                  <Slider value={s.voice.nfeStep} min={8} max={48} step={1} onChange={(v) => p('voice', { nfeStep: v })} />
                </Field>
                <Field label="EXAGGERATION" help="Cuánta expresividad y variación prosódica se aplica. 0 es plano y sobrio; valores altos dan una entrega más dramática.">
                  <Slider value={s.voice.exaggeration} min={0} max={1} step={0.05} onChange={(v) => p('voice', { exaggeration: v })} />
                </Field>
                <Field label="VOLUME">
                  <Slider value={s.voice.volume} min={0} max={2} step={0.05} unit="×" onChange={(v) => p('voice', { volume: v })} />
                </Field>
                <Field label="DEVICE" help="Hardware que ejecuta la síntesis. CUDA usa tu GPU (mucho más rápido); CPU funciona en cualquier equipo; AUTO elige lo mejor disponible.">
                  <Segmented
                    value={s.voice.device}
                    onChange={(v) => p('voice', { device: v })}
                    options={[
                      { k: 'auto', label: 'AUTO' },
                      { k: 'cpu', label: 'CPU' },
                      { k: 'cuda', label: 'CUDA' },
                    ]}
                  />
                </Field>
                <Field label="WATERMARK" hint="Embed inaudible provenance tag" help="Inserta una marca inaudible en el audio generado para poder identificarlo después como voz sintética. Recomendado por trazabilidad.">
                  <Toggle on={s.voice.watermark} onChange={(v) => p('voice', { watermark: v })} />
                </Field>
                <Field label="TIMEOUT">
                  <Num value={s.voice.timeoutSeconds} unit="s" onChange={(v) => p('voice', { timeoutSeconds: v })} />
                </Field>
                <ActionRow>
                  <MockAction label="TEST VOICE" tone="emerald" />
                </ActionRow>
              </>
            )}

            {tab === 'audio' && (
              <>
                <Field label="TARGET SOURCE" hint="Loopback = all PC audio · Mic = your voice" help="Qué audio escucha KIVA. SYS · LOOPBACK captura todo lo que suena en el PC (ideal para reuniones y videollamadas); MIC captura solo tu micrófono (dictado y notas de voz).">
                  <Segmented
                    value={s.audio.targetSource}
                    onChange={(v) => p('audio', { targetSource: v })}
                    options={[
                      { k: 'SystemLoopback', label: 'SYS · LOOPBACK' },
                      { k: 'Microphone', label: 'MIC' },
                    ]}
                  />
                </Field>
                <Field label="SPEECH DB THRESHOLD" help="Volumen (en dB) a partir del cual el audio se considera voz y no ruido de fondo. Más cerca de 0 exige que hables más fuerte; más negativo capta hasta susurros pero también ruido.">
                  <Slider value={s.audio.speechDbThreshold} min={-60} max={-10} step={1} unit="dB" onChange={(v) => p('audio', { speechDbThreshold: v })} />
                </Field>
                <Field label="SILENCE TO CLOSE" help="Cuánto silencio (en ms) marca el fin de un turno de habla. Valores cortos cierran frases rápido; largos evitan cortarte cuando haces pausas al pensar.">
                  <Slider value={s.audio.silenceToCloseMs} min={200} max={2000} step={50} unit="ms" onChange={(v) => p('audio', { silenceToCloseMs: v })} />
                </Field>
                <Field label="MIN TURN DURATION" help="Duración mínima (en ms) para que un fragmento cuente como turno. Descarta toses, chasquidos y ruidos breves que no son habla real.">
                  <Slider value={s.audio.minTurnDurationMs} min={100} max={1500} step={50} unit="ms" onChange={(v) => p('audio', { minTurnDurationMs: v })} />
                </Field>
                <Field label="MAX TURN LENGTH" help="Duración máxima (en s) de un turno continuo antes de trocearlo. Evita bloques de transcripción gigantes en monólogos largos.">
                  <Slider value={s.audio.maxTurnSeconds} min={5} max={120} step={5} unit="s" onChange={(v) => p('audio', { maxTurnSeconds: v })} />
                </Field>
              </>
            )}

            {tab === 'overlay' && (
              <>
                <Field label="OPACITY">
                  <Slider value={s.overlay.opacity} min={0.3} max={1} step={0.05} onChange={(v) => p('overlay', { opacity: v })} />
                </Field>
                <Field label="MESSAGE FONT SIZE">
                  <Slider value={s.overlay.messageFontSize} min={11} max={24} step={1} unit="px" onChange={(v) => p('overlay', { messageFontSize: v })} />
                </Field>
                <Field label="MAX MESSAGES" help="Cuántos mensajes se mantienen visibles a la vez; los más antiguos se retiran al superar este límite.">
                  <Num value={s.overlay.maxMessages} min={1} max={50} onChange={(v) => p('overlay', { maxMessages: v })} />
                </Field>
                <Field label="DOCK SIDE">
                  <Segmented
                    value={s.overlay.dockSide}
                    onChange={(v) => p('overlay', { dockSide: v })}
                    options={[
                      { k: 'Left', label: 'LEFT' },
                      { k: 'Right', label: 'RIGHT' },
                    ]}
                  />
                </Field>
                <Field label="ANIMATE MESSAGES" hint="Bottom-up reveal">
                  <Toggle on={s.overlay.enableAnimations} onChange={(v) => p('overlay', { enableAnimations: v })} />
                </Field>
                <Field label="ROLE COLORS" help="Tiñe cada mensaje según quién habla (tú vs. KIVA) para distinguir de un vistazo el hilo de la conversación.">
                  <Toggle on={s.overlay.enableRoleColors} onChange={(v) => p('overlay', { enableRoleColors: v })} />
                </Field>
                <Field label="WAITING INDICATOR">
                  <Toggle on={s.overlay.showWaitingIndicator} onChange={(v) => p('overlay', { showWaitingIndicator: v })} />
                </Field>
              </>
            )}

            {tab === 'ambient' && (
              <>
                <div className="py-3">
                  <p className="rounded-lg border border-sky-core/25 bg-sky-core/[0.06] px-3 py-2.5 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-400">
                    <span className="text-sky-core">Capa de instrumento.</span> La sala en la que vive KIVA:
                    retícula, reglas de borde, telemetría en los márgenes y el reactor de fondo. Ajusta su
                    presencia sin tocar la conversación. Todo aplica <span className="text-ink-100">en vivo</span>.
                  </p>
                </div>
                <Field label="FIELD INTENSITY" hint="Opacidad global del HUD ambiental" help="Cuán presente está la capa de instrumento (retícula, grid, reglas, telemetría). A 0 desaparece por completo dejando solo la conversación; a 1 el HUD se ve al máximo.">
                  <Slider value={s.ambient.fieldIntensity} min={0} max={1} step={0.05} onChange={(v) => p('ambient', { fieldIntensity: v })} />
                </Field>
                <Field label="AMBIENT MURMURS" hint="Observaciones proactivas en reposo" help="Cuando la consola está quieta, KIVA lanza observaciones breves y no solicitadas — como un copiloto que piensa en voz alta. Desactívalo si prefieres silencio hasta que preguntes.">
                  <Toggle on={s.ambient.murmurs} onChange={(v) => p('ambient', { murmurs: v })} />
                </Field>
                <Field label="REACTOR DRONE" hint="Lecho sonoro de 'encendido'" help="Un zumbido casi subliminal que hace que la consola se sienta viva y con energía, en vez de muda hasta que la tocas. Sube y baja según KIVA piensa o habla. Requiere sonido activo.">
                  <Toggle on={s.ambient.reactor} onChange={(v) => p('ambient', { reactor: v })} />
                </Field>
                {s.ambient.reactor && (
                  <Field label="REACTOR VOLUME" help="Sonoridad del lecho del reactor. Mantenlo bajo para que sea presencia y no ruido.">
                    <Slider value={s.ambient.reactorVolume} min={0} max={1} step={0.05} onChange={(v) => p('ambient', { reactorVolume: v })} />
                  </Field>
                )}
                <Field label="BOOT ON LAUNCH" hint="Ritual de arranque por sesión" help="Muestra la secuencia de encendido (cold-start) la primera vez que abres la consola en cada sesión del navegador. Desactívalo para entrar directo sin la ceremonia.">
                  <Toggle on={s.ambient.bootOnLaunch} onChange={(v) => p('ambient', { bootOnLaunch: v })} />
                </Field>
              </>
            )}

            {tab === 'memory' && (
              <>
                <Field label="ENABLE MEMORY" hint="Advanced memory OS · causal graph" help="Activa el sistema de memoria HOCMA: recuerdos episódicos, perfil del usuario y grafo causal que conectan hechos entre sí. Sin esto, KIVA olvida todo al cerrar la sesión.">
                  <Toggle on={s.memory.enabled} onChange={(v) => p('memory', { enabled: v })} />
                </Field>
                <Field label="FREEZE OWNER STYLOMETRY" hint="Lock owner writing fingerprint" help="Congela la huella de escritura del propietario para que nuevas conversaciones no la contaminen. Útil una vez calibrada tu voz: evita que la imitación derive con el tiempo.">
                  <Toggle on={s.memory.freezeOwnerStylometry} onChange={(v) => p('memory', { freezeOwnerStylometry: v })} />
                </Field>
                <Field label="ACTIVE OPERATOR" help="Quién está interactuando ahora con KIVA. Determina el tono, los permisos y los niveles de memoria accesibles según la confianza de esa persona.">

                  <div className="flex rounded-md border border-hairline p-0.5">
                    {OPERATORS.map((op) => {
                      const active = op.id === s.memory.activeOperator
                      return (
                        <button
                          key={op.id}
                          onClick={() => {
                            p('memory', { activeOperator: op.id })
                            onOperator(op.id)
                          }}
                          className="rounded px-2 py-1 font-mono text-[10px] tracking-[0.1em] transition-colors"
                          style={{
                            color: active ? 'var(--color-obsidian)' : 'var(--color-ink-400)',
                            backgroundColor: active ? op.accent : 'transparent',
                          }}
                        >
                          {op.tag}
                        </button>
                      )
                    })}
                  </div>
                </Field>
                <Field label="MEMORY ACCESS" hint="Niveles legibles según la confianza del operador" help="Qué niveles de memoria puede leer el operador activo. Se derivan de su relación y confianza: PUBLIC es abierto, FAMILY es cercano y CONFIDENTIAL es tu bóveda privada. Es de solo lectura — se ajusta solo." stacked>
                  {(() => {
                    const op = OPERATORS.find((o) => o.id === s.memory.activeOperator) ?? operator
                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] as const).map((t) => {
                            const on = op.tiers.includes(t)
                            const meta = TIER_META[t]
                            return (
                              <span
                                key={t}
                                className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] tracking-[0.12em]"
                                style={{
                                  borderColor: on ? `${meta.color}55` : 'var(--color-hairline)',
                                  color: on ? meta.color : 'var(--color-ink-600)',
                                  opacity: on ? 1 : 0.5,
                                }}
                              >
                                {on ? '● ' : '○ '}{meta.label}
                              </span>
                            )
                          })}
                          <span className="ml-1 font-mono text-[9.5px] tracking-wide text-ink-600 tabular-nums">
                            trust {op.trust.toFixed(2)}
                          </span>
                        </div>
                        <p className="font-mono text-[10px] leading-relaxed tracking-wide text-ink-600">
                          Tono <span className="text-ink-400">{op.tone}</span> · {op.toneHint}
                        </p>
                      </div>
                    )
                  })()}
                </Field>
                <ActionRow>
                  <button
                    onClick={onInspectMemory}
                    className="group inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98]"
                    style={{ borderColor: 'rgba(56,189,248,0.4)', color: 'var(--color-sky-core)' }}
                  >
                    <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)' }} />
                    INSPECT MEMORY
                  </button>
                  <DangerAction label="FACTORY RESET MEMORY" />
                </ActionRow>
              </>
            )}

            {tab === 'diag' && (
              <Field label="OUTPUT DIRECTORY" hint="Diagnostic capture dump path" help="Carpeta donde KIVA vuelca las capturas de diagnóstico (logs, trazas, estados internos) para depurar problemas. Déjalo vacío para desactivar la captura." stacked>
                <Text wide placeholder="(none)" value={s.diagnostics.outputDirectory} onChange={(v) => p('diagnostics', { outputDirectory: v })} />
              </Field>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-hairline px-5 py-2.5">
            <span className="font-mono text-[10px] tracking-wide text-ink-600">
              API · STT · AUDIO require restart · theme/overlay apply live
            </span>
            <button
              onClick={save}
              className="rounded-md px-4 py-1.5 font-mono text-[10px] tracking-[0.15em] text-obsidian transition-colors"
              style={{ backgroundColor: saved ? 'var(--color-emerald-ok)' : 'var(--color-sky-core)' }}
            >
              {saved ? 'SAVED ✓' : 'SAVE CHANGES'}
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}
