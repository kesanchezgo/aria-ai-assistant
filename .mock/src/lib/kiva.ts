/** Privacy tiers gate which memory an operator may read (HOCMA retrieval.ts). */
export type PrivacyTier = 'PUBLIC_LEGACY' | 'FAMILY_ONLY' | 'CONFIDENTIAL_VAULT'

export const TIER_META: Record<PrivacyTier, { label: string; color: string }> = {
  PUBLIC_LEGACY: { label: 'PÚBLICO', color: '#adadb6' },
  FAMILY_ONLY: { label: 'FAMILIA', color: '#10b981' },
  CONFIDENTIAL_VAULT: { label: 'BÓVEDA', color: '#38bdf8' },
}

/** interlocutor_graph.relation_type (stylometry.ts) — drives the register policy. */
export type RelationType = 'creator' | 'family' | 'friend' | 'colleague' | 'stranger' | 'other'

/** stylometry.ts INTERACTION_DIRECTIVES — the exact register per policy bucket.
    NOT a dial: KIVA never edits these; policyFor() picks one by relation + trust. */
export const INTERACTION_DIRECTIVES: Record<string, string> = {
  'warm-direct': 'cálido, humor espontáneo, ayuda total, voz arequipeña plena',
  'reserved-technical': 'amable pero reservado, hechos y arquitectura, sin excesos',
  'formal-brief': 'educado, formal, breve; si invade terreno, preguntas precisas, frío y exacto',
}

/** stylometry.ts policyFor(relationType, trustScore). Owner is the creator —
    mirror total (warm-direct). Everyone else derives from relation + trust. */
export function policyFor(relation: RelationType, trust: number): keyof typeof INTERACTION_DIRECTIVES {
  if (relation === 'creator') return 'warm-direct'
  if (relation === 'family' || (relation === 'friend' && trust >= 0.7)) return 'warm-direct'
  if (relation === 'colleague' || relation === 'friend') return 'reserved-technical'
  return 'formal-brief'
}

export type Operator = {
  id: 'owner' | 'family' | 'stranger'
  label: string
  tag: string
  accent: string
  /** interlocutor_graph.relation_type */
  relation: RelationType
  /** interlocutor_graph.trust_score (0..1) */
  trust: number
  /** privacy tiers this operator may read (retrieval.ts tier gate) */
  tiers: PrivacyTier[]
  /** may write config / creator profile (owner only — isOwnerTenant) */
  canConfig: boolean
  /** may seal/invalidate memory & register decisions (owner only) */
  canWriteMemory: boolean
  /** stylometry.ts policy bucket (derived via policyFor) */
  tone: string
  toneHint: string
}

export const OPERATORS: Operator[] = [
  {
    id: 'owner',
    label: 'OWNER',
    tag: 'owner',
    accent: '#38bdf8',
    relation: 'creator',
    trust: 1.0,
    tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'],
    canConfig: true,
    canWriteMemory: true,
    tone: 'warm-direct',
    toneHint: 'Espejo total del creador · escribe perfil, sella memoria y ajusta el sistema',
  },
  {
    id: 'family',
    label: 'FAMILY · MATEO',
    tag: 'family',
    accent: '#10b981',
    relation: 'family',
    // familyTrusted en retrieval.ts exige relation_type='family' Y trust_score >= 0.8
    trust: 0.82,
    tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY'],
    canConfig: false,
    canWriteMemory: false,
    tone: 'warm-direct',
    toneHint: 'Memoria familiar (trust ≥ 0.8) · sin bóveda confidencial ni configuración',
  },
  {
    id: 'stranger',
    label: 'STRANGER',
    tag: 'stranger',
    accent: '#f59e0b',
    relation: 'stranger',
    trust: 0.3,
    tiers: ['PUBLIC_LEGACY'],
    canConfig: false,
    canWriteMemory: false,
    tone: 'formal-brief',
    toneHint: 'Sólo memoria pública · trato formal y breve',
  },
]

/* ── Focus lenses (register policy) ──────────────────────────────────
   NOT rigid tabs. KIVA is ONE continuous identity (IDENTITY.md); these are
   7 optional lenses that focus the register (language, L1 TTL, response
   traits) without replacing the identity. AUTO is the default — the domain
   is detected via detectDomain(); a pinned lens only sharpens KIVA. */
export type ModeId = 'interview' | 'english' | 'meeting' | 'code' | 'debug' | 'writing' | 'general'
export type Trait = 'less' | 'default' | 'more'

/** How a mode uses ambient listening:
    - assist : live copilot — hears the interlocutor and proactively drafts what you could say
    - coach  : hears you and returns corrections/feedback (english practice)
    - dictate: plain dictation into the composer (no proactive suggestion) */
export type ListenBehavior = 'assist' | 'coach' | 'dictate'

/* A focus lens carries ONLY register-shaping settings — language, L1 TTL and a
   short focus directive. It deliberately holds NO personality/traits: KIVA's
   voice is one identity, configured once in Settings › Identity. A lens that
   also defined personality would fragment the twin — the exact anti-pattern the
   architecture spec forbids (double personalization breaks KIVA). */
export type Mode = {
  id: ModeId
  name: string
  label: string
  subtitle: string
  lang: 'ES' | 'EN'
  accent: string
  ttlSeconds: number
  listen: ListenBehavior
  brief: string
}

export const MODES: Mode[] = [
  {
    id: 'interview', name: 'Interview Assistant', label: 'Entrevista',
    subtitle: 'Respuestas técnicas en tiempo real', lang: 'ES', accent: '#38bdf8',
    ttlSeconds: 2592000,
    listen: 'assist',
    brief: '1–3 frases naturales y accionables; sugiere un follow-up si no hay pregunta explícita.',
  },
  {
    id: 'english', name: 'English Practice', label: 'Inglés',
    subtitle: 'Fluidez y coaching gramatical', lang: 'EN', accent: '#10b981',
    ttlSeconds: 1209600,
    listen: 'coach',
    brief: 'Responde en inglés B1 simple, 1–3 frases, y añade una línea "Fix:" con la corrección.',
  },
  {
    id: 'meeting', name: 'Meeting Notes', label: 'Reunión',
    subtitle: 'Resumen y action items', lang: 'ES', accent: '#f59e0b',
    ttlSeconds: 1209600,
    listen: 'assist',
    brief: 'Extrae Decisiones · Riesgos · Action items (responsable + fecha).',
  },
  {
    id: 'code', name: 'Code Review', label: 'Code Review',
    subtitle: 'Bugs, riesgos y mejoras', lang: 'EN', accent: '#38bdf8',
    ttlSeconds: 345600,
    listen: 'dictate',
    brief: 'Revisión de código: bugs → riesgos → mejoras. Inglés salvo que el usuario escriba en español.',
  },
  {
    id: 'debug', name: 'Debug Hunter', label: 'Debug',
    subtitle: 'Causa raíz y fix mínimo', lang: 'EN', accent: '#f87171',
    ttlSeconds: 345600,
    listen: 'dictate',
    brief: 'Causa raíz, evidencia, fix mínimo y cómo verificarlo.',
  },
  {
    id: 'writing', name: 'Writing Assistant', label: 'Escritura',
    subtitle: 'Mejora textos sin perder tu voz', lang: 'ES', accent: '#10b981',
    ttlSeconds: 2592000,
    listen: 'dictate',
    brief: 'Mejora el texto conservando la voz del autor, luego lista los cambios.',
  },
  {
    id: 'general', name: 'Razonamiento libre', label: 'Libre',
    subtitle: 'Sin encuadre — razona pleno desde su ADN', lang: 'ES', accent: '#adadb6',
    ttlSeconds: 172800,
    listen: 'dictate',
    brief: 'Sin plantilla: piensa libre y humano desde IDENTITY.md y la memoria total (L2). Cualquier tema —el cosmos, la vida, una duda suelta—, no solo los lentes técnicos; adapta idioma, profundidad y tono a la conversación.',
  },
]

/** Human label for what a mode does while listening. */
export function listenLabel(b: ListenBehavior): string {
  return b === 'assist' ? 'Copiloto en vivo' : b === 'coach' ? 'Coach en vivo' : 'Dictado'
}

/** The push-to-listen affordance, phrased for what KIVA is actually doing:
    hearing the room (assist), hearing you to correct (coach), or dictation. */
export function listenCta(mode: Mode): { idle: string; live: string } {
  if (mode.listen === 'assist')
    return {
      idle: mode.id === 'interview' ? 'ESCUCHAR ENTREVISTA' : mode.id === 'meeting' ? 'ESCUCHAR REUNIÓN' : 'ESCUCHAR SALA',
      live: 'ESCUCHANDO LA SALA',
    }
  if (mode.listen === 'coach') return { idle: 'PRÁCTICA EN VIVO', live: 'ESCUCHÁNDOTE' }
  return { idle: 'PULSA PARA HABLAR', live: 'CAPTANDO TU VOZ' }
}

/** The listen affordance, derived from the *chosen sources* (plain language) so
    the button can never contradict the source toggles. "La sala" = system audio
    (the interlocutor), "Tu voz" = your microphone. */
export function sourceListenCta(sys: boolean, mic: boolean): { idle: string; live: string; disabled: boolean } {
  if (sys && mic) return { idle: 'Escuchar todo', live: 'Escuchando', disabled: false }
  if (sys) return { idle: 'Escuchar la sala', live: 'Escuchando la sala', disabled: false }
  if (mic) return { idle: 'Hablar', live: 'Escuchándote', disabled: false }
  return { idle: 'Elige una fuente', live: 'Elige una fuente', disabled: true }
}

/** Sensible source defaults for a lens — the lens proposes, the operator can
    override. Assist lenses lean on the room; coach/dictate lean on your voice. */
export function defaultAudioSources(listen: ListenBehavior): { sys: boolean; mic: boolean } {
  return listen === 'assist' ? { sys: true, mic: false } : { sys: false, mic: true }
}

/* ── One continuous identity · zero hard tabs ────────────────────────
   KIVA is a single cognitive twin (IDENTITY.md), not a stack of GPT personas.
   A "focus" is an optional lens the operator can pin; by default KIVA runs in
   AUTO and detects the register itself (mirrors detectRegisterDomain in
   orchestrator.ts). A lens sharpens KIVA — it never replaces who KIVA is. */
export type FocusId = ModeId | 'auto'

/** Lightweight register classifier (mock of detectRegisterDomain). Order is
    deliberate: symptoms of failure before code, code before generic. */
export function detectDomain(text: string): ModeId {
  const t = text.toLowerCase()
  const has = (re: RegExp) => re.test(t)
  if (!t.trim()) return 'general'
  if (has(/\b(error|stack ?trace|traceback|crash|excepci[oó]n|falla|segfault|npe|undefined is not)\b/)) return 'debug'
  if (has(/\b(entrevista|interview|vacante|recruiter|puesto|senior|behavioral|leetcode)\b/)) return 'interview'
  if (has(/\b(reuni[oó]n|meeting|standup|acta|agenda|action ?item|decisi[oó]n|sprint)\b/)) return 'meeting'
  if (has(/\b(c[oó]digo|code|function|const |=>|refactor|typescript|java|sql|api|componente|deploy)\b/)) return 'code'
  if (has(/\b(english|ingl[eé]s|grammar|pronunciation|fix:|tense|vocabulary|phrasal)\b/)) return 'english'
  if (has(/\b(redacta|redactar|escribe|texto|ensayo|borrador|correo|email|art[ií]culo|guion)\b/)) return 'writing'
  return 'general'
}

/** Natural-language rationale KIVA "says" when it settles on a register — the
    thinking-out-loud that makes the twin feel like a mind deciding, not a switch.
    First person, sobria, su voz. */
export const FOCUS_REASON: Record<ModeId, string> = {
  debug: 'detecté un stack trace — voy directo a la causa raíz',
  interview: 'esto huele a práctica de entrevista — me pongo riguroso',
  meeting: 'hay agenda y decisiones — extraigo acuerdos y action items',
  code: 'veo código — reviso con precisión técnica',
  english: 'practicamos inglés — corrijo gramática y términos al vuelo',
  writing: 'quieres redactar — cuido tu voz y el estilo',
  general: 'nada técnico que encuadrar — razono libre, como somos',
}

/** Starter prompts surfaced on the empty console, curated per lens. They seed
    the composer so a blank screen offers intent, not a void — the AUTO set is
    the general-purpose entry points KIVA proposes when nothing is pinned. */
export const SEED_PROMPTS: Record<FocusId, string[]> = {
  auto: [
    'Ponme al día de dónde quedamos ayer',
    '¿Qué debería priorizar hoy?',
    'Piensa conmigo un problema abierto',
  ],
  interview: [
    'Simula una entrevista Senior Backend',
    'Pregúntame algo de system design',
    'Repasa mis puntos débiles técnicos',
  ],
  english: [
    "Let's practice a casual conversation",
    'Corrige este párrafo y explícame los fixes',
    'Enséñame 5 phrasal verbs útiles hoy',
  ],
  meeting: [
    'Prepárame la agenda del standup',
    'Resume esta reunión en decisiones y action items',
    '¿Qué riesgos ves en el plan del sprint?',
  ],
  code: [
    'Revisa este componente con máxima severidad',
    'Propón un refactor para este módulo',
    'Audita el aislamiento dual-tenant',
  ],
  debug: [
    'Rastrea la causa raíz de este stack trace',
    'Ayúdame a reproducir un bug intermitente',
    '¿Por qué falla la concurrencia en el gate L2?',
  ],
  writing: [
    'Mejora este texto sin perder mi voz',
    'Redacta un correo profesional y directo',
    'Dame tres aperturas para este artículo',
  ],
  general: [
    'Hablemos del cosmos un rato',
    'Ayúdame a decidir con cabeza fría',
    'Cuéntame algo que debería estar pensando',
  ],
}

/** Composer placeholder keyed to the active lens — the input hints at what KIVA
    is currently tuned to do, reinforcing that the twin adapts its register. */
export const FOCUS_PLACEHOLDER: Record<FocusId, string> = {
  auto: 'Consulta al gemelo cognitivo…',
  interview: 'Practica una respuesta o pídeme que te examine…',
  english: 'Write in English — I fix as we go…',
  meeting: 'Dicta la reunión o pídeme el acta…',
  code: 'Pega código o describe qué revisar…',
  debug: 'Pega el stack trace o el error…',
  writing: 'Escribe el borrador o dime qué redactar…',
  general: 'Piensa en voz alta conmigo…',
}

/** Copy for the AUTO (adaptive) focus — the default, JARVIS-like continuous mode. */
export const FOCUS_AUTO = {
  label: 'Adaptativo',
  subtitle: 'KIVA razona libre y ajusta su registro; si nada encaja, responde pleno desde su ADN',
  accent: '#38bdf8',
} as const

/** A live note KIVA whispers while listening — typed so the UI can colour and
    label it, and know whether it's something you'd *say* (usable) vs a cue. */
export type NoteKind = 'answer' | 'follow' | 'decision' | 'risk' | 'action' | 'fix' | 'note'

export const NOTE_KIND: Record<NoteKind, { label: string; color: string; usable: boolean }> = {
  answer: { label: 'RESPUESTA', color: '#38bdf8', usable: true },
  follow: { label: 'FOLLOW-UP', color: '#818cf8', usable: true },
  decision: { label: 'DECISIÓN', color: '#10b981', usable: false },
  risk: { label: 'RIESGO', color: '#f87171', usable: false },
  action: { label: 'ACTION ITEM', color: '#f59e0b', usable: true },
  fix: { label: 'FIX', color: '#10b981', usable: true },
  note: { label: 'NOTA', color: '#adadb6', usable: false },
}

export type ListenNote = { kind: NoteKind; text: string }
export type ListenExchange = { heard: string; notes: ListenNote[] }
/** A scripted listening session (mock STT). `self` = KIVA is hearing YOU (coach)
    rather than the interlocutor (assist). Exchanges play in order, notes stack. */
export type ListenSession = { source: string; self: boolean; exchanges: ListenExchange[] }

export const LISTEN_SESSIONS: Partial<Record<ModeId, ListenSession>> = {
  interview: {
    source: 'Entrevistador',
    self: false,
    exchanges: [
      {
        heard: '¿Cómo garantizas el aislamiento entre tenants en tu arquitectura de memoria?',
        notes: [
          { kind: 'answer', text: 'Cada nodo del grafo lleva un tenantId inmutable; el guard de acceso rechaza cualquier travesía cruzada antes de tocar memoria — un operador jamás ve datos de otro tenant.' },
          { kind: 'follow', text: 'Si quieres cerrar fuerte: menciona el test de fuzzing que intenta cruzar tenants y siempre falla el acceso.' },
        ],
      },
      {
        heard: 'Interesante. ¿Y cómo escala eso cuando crece la memoria episódica?',
        notes: [
          { kind: 'answer', text: 'La recuperación es híbrida —filtro lexical + vectorial con gate de privacidad en SQL—, así el coste no crece con toda la memoria sino con el subconjunto visible al operador.' },
          { kind: 'note', text: 'Respira, da un número concreto (p95 de latencia) y devuélvele la pregunta.' },
        ],
      },
    ],
  },
  meeting: {
    source: 'Reunión',
    self: false,
    exchanges: [
      {
        heard: 'Entonces, ¿quién se encarga del pipeline de STT y para cuándo lo tenemos?',
        notes: [
          { kind: 'action', text: 'Definir responsable del pipeline STT (Whisper local vs API) · fecha objetivo por confirmar.' },
          { kind: 'risk', text: 'Latencia por token del TTS aún sin medir — puede bloquear la demo.' },
        ],
      },
      {
        heard: 'Vale. Y confirmamos que la beta sale el 15, ¿cierto?',
        notes: [
          { kind: 'decision', text: 'Beta comprometida para el 15.' },
          { kind: 'action', text: 'Congelar el alcance de la beta esta semana · owner: equipo core.' },
        ],
      },
    ],
  },
  english: {
    source: 'Tú',
    self: true,
    exchanges: [
      {
        heard: 'I have went to the meeting yesterday and speaked with the team.',
        notes: [
          { kind: 'fix', text: '“I went to the meeting yesterday and spoke with the team.” — pasado simple: went / spoke.' },
          { kind: 'note', text: 'Con "yesterday" no uses present perfect ("have went"). Y el pasado de speak es spoke.' },
        ],
      },
      {
        heard: 'It was very productive, we decided many important things.',
        notes: [
          { kind: 'fix', text: 'Más natural: “It was very productive — we made a lot of important decisions.”' },
          { kind: 'note', text: '"make decisions" suena más nativo que "decide things".' },
        ],
      },
    ],
  },
}

/** Human-readable TTL, e.g. 2592000 → "30 d". */
export function ttlLabel(s: number): string {
  const d = Math.round(s / 86400)
  if (d >= 1) return `${d} d`
  const h = Math.round(s / 3600)
  return `${h} h`
}

/* ── KIVA identity — the ONE place the twin's self is defined ──────────
   The UI reflection of IDENTITY.md / identity-kernel.es.md (the real repo).
   KIVA's personality is NOT a set of tone dials (warmth/emoji/…) — that was
   the ChatGPT-bridge preset baggage. It is a cognitive twin: an essence, a
   psychological DNA, a signed value set and an Arequipa-Spanish linguistic
   fingerprint. It is authored as prose, configured once, and never replaced
   by a lens. The SOCIAL register (family / colleague / stranger) is not tuned
   here — it adapts automatically by interlocutor trust (see OPERATORS.tone). */
export type Identity = {
  name: string
  essence: string
  dna: string
  values: string
  method: string
  voice: string
  cosmovision: string
  forbidden: string
}

export type CoreState = 'idle' | 'listening' | 'thinking' | 'speaking'

/** Single source of truth for how each cognitive state reads across the UI —
 *  colour, halo tint and label. Aligned with the CognitiveCore's own palette so
 *  the avatar, HUD, status bar and omnibar never contradict each other. */
export const STATE_UI: Record<CoreState, { color: string; glow: string; label: string }> = {
  idle: { color: 'var(--color-sky-core)', glow: 'rgba(56,189,248,0.10)', label: 'En reposo' },
  listening: { color: 'var(--color-emerald-ok)', glow: 'rgba(16,185,129,0.22)', label: 'Escuchando' },
  thinking: { color: 'var(--color-amber-tac)', glow: 'rgba(245,158,11,0.22)', label: 'Razonando' },
  speaking: { color: 'var(--color-sky-core)', glow: 'rgba(56,189,248,0.22)', label: 'Sintetizando' },
}

export type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'quote'; value: string }
  | { kind: 'code'; lang: string; value: string }

export type Inspector = {
  layer: string
  link: string
  trust: number
  latency: number
  sources: { id: string; label: string }[]
}

/** How KIVA chose to approach a turn — surfaced as a live micro-seal above the
    reply so the twin visibly decides its own register each turn (JARVIS-like),
    instead of the human driving a mode selector. */
export type TurnFocus = {
  modeId: ModeId
  /** true when KIVA self-selected the register (AUTO); false when a lens is pinned */
  auto: boolean
  /** true when the detected register changed vs the previous reply */
  shifted: boolean
}

export type Turn = {
  id: string
  role: 'operator' | 'kiva'
  operator?: string
  inspector?: Inspector
  segments: Segment[]
  /** how KIVA approached this turn (kiva turns only) */
  focus?: TurnFocus
  /** stream the reply with a typewriter reveal */
  streaming?: boolean
}

export const SEED_STREAM: Turn[] = [
  {
    id: 't1',
    role: 'operator',
    operator: 'OWNER',
    segments: [
      {
        kind: 'text',
        value:
          'Recupera el patrón de aislamiento dual-tenant que definimos para el grafo causal y muéstrame el guard de acceso en Java.',
      },
    ],
  },
  {
    id: 't2',
    role: 'kiva',
    inspector: {
      layer: 'L2',
      link: 'Causal Link',
      trust: 1.0,
      latency: 2.4,
      sources: [
        { id: 'mem://tenant/iso/v6#0021', label: 'Dual-tenant isolation spec' },
        { id: 'mem://graph/causal#trust-gate', label: 'Causal trust gate' },
      ],
    },
    segments: [
      {
        kind: 'text',
        value:
          'El aislamiento se resuelve en la capa de acceso: cada nodo del grafo lleva un tenantId inmutable y el guard rechaza cualquier travesía cruzada antes de tocar memoria.',
      },
      {
        kind: 'quote',
        value:
          'La memoria inmutable nunca se reescribe — se versiona. El guard opera sobre la vista, no sobre el hecho.',
      },
      {
        kind: 'code',
        lang: 'JAVA',
        value: `public MemoryView resolve(GraphNode node, Operator op) {
    if (!node.tenantId().equals(op.tenantId())) {
        throw new TenantIsolationException(node.id(), op.id());
    }
    return causalGate.project(node, op.trustLevel());
}`,
      },
      {
        kind: 'text',
        value:
          'El TenantIsolationException se emite antes de proyectar la vista, garantizando que ningún operador observe hechos fuera de su frontera.',
      },
    ],
  },
]

export const SYSTEM_METRICS = {
  core: 'v6 OPERATIONAL',
  memory: '121 PASS',
}

/* Sessions are NOT parallel universes — they are chapters of a single, continuous
   mind (L2). The drawer is a chronological logbook (bitácora) grouped by day and
   scoped to a project (L1 by project_id, not by "mode"). Memory (RRF) still
   spans every chapter regardless of which one is on screen. */
export type Session = {
  id: string
  title: string
  /** logbook bucket, e.g. HOY · AYER · 15 SEP */
  day: string
  /** time within the day */
  time: string
  turns: number
  active?: boolean
  /** owning tenant — chapters never cross tenant boundaries in the drawer */
  operator: Operator['id']
  /** work context this chapter lived in — isolates L1 by project, not by mode */
  project: string
  /** register that dominated this chapter (from detectDomain) — display only */
  domain: ModeId
}

export const SESSIONS: Session[] = [
  { id: 's-01', title: 'Aislamiento dual-tenant · grafo causal', day: 'HOY', time: '14:02', turns: 12, active: true, operator: 'owner', project: 'HOCMA', domain: 'code' },
  { id: 's-02', title: 'Concurrencia · gate de confianza L2', day: 'HOY', time: '11:20', turns: 8, operator: 'owner', project: 'HOCMA', domain: 'debug' },
  { id: 's-03', title: 'Prep entrevista · arquitectura de memoria', day: 'AYER', time: '21:47', turns: 21, operator: 'owner', project: 'Carrera', domain: 'interview' },
  { id: 's-04', title: 'Pipeline STT · Whisper local vs API', day: 'AYER', time: '09:15', turns: 6, operator: 'owner', project: 'Lexio', domain: 'meeting' },
  { id: 's-05', title: 'Legado familiar · recuerdos compartidos', day: '15 SEP', time: '18:03', turns: 5, operator: 'family', project: 'Daily', domain: 'general' },
  { id: 's-06', title: 'Consulta pública · perfil del creador', day: '14 SEP', time: '10:41', turns: 4, operator: 'stranger', project: 'Daily', domain: 'general' },
]

/* ── HOCMA memory model (L1 task · L2 episodic · L3 forensic) ──────────
   Mirrors the aria-redesign MemoryInspector: local-first SQLite + sqlite-vec,
   384-dim embeddings (Xenova/all-MiniLM-L6-v2, quantized, CPU-only). */

export type MemStatus = 'active' | 'superseded' | 'deprecated'

/** L2 episodic ledger row (append-only). */
export type EpisodicRow = {
  id: string
  timestamp: string
  scope: 'workspace' | 'personal' | 'research'
  projectId: string | null
  category: string
  summary: string
  rationale: string | null
  status: MemStatus
  tier: PrivacyTier
  immutable?: boolean
}

/** Permanent user-profile fact. */
export type ProfileRow = {
  id: string
  keyName: string
  category: string
  factValue: string
  confidence: number
  updatedAt: string
}

/** L1 live task-context entry (auto-populated on conversation). */
export type TaskRow = {
  scope: string
  projectId: string | null
  keyName: string
  valueJson: string
  updatedAt: string
}

export const MEMORY_STATUS_COLOR: Record<MemStatus, string> = {
  active: '#10b981',
  superseded: '#f59e0b',
  deprecated: '#f87171',
}

export const SEED_EPISODIC: EpisodicRow[] = [
  {
    id: 'ep-0021',
    timestamp: '2026-09-16T14:02:11Z',
    scope: 'workspace',
    projectId: 'hocma-core',
    category: 'architecture',
    summary: 'Aislamiento dual-tenant resuelto en la capa de acceso: cada nodo lleva tenantId inmutable.',
    rationale: 'El guard rechaza travesías cruzadas antes de tocar memoria; la vista se proyecta por confianza.',
    status: 'active',
    tier: 'CONFIDENTIAL_VAULT',
    immutable: true,
  },
  {
    id: 'ep-0019',
    timestamp: '2026-09-15T21:47:03Z',
    scope: 'workspace',
    projectId: 'hocma-core',
    category: 'refactor',
    summary: 'Gate de confianza L2 movido a proyección perezosa sobre la vista, no sobre el hecho.',
    rationale: null,
    status: 'active',
    tier: 'FAMILY_ONLY',
  },
  {
    id: 'ep-0012',
    timestamp: '2026-09-14T09:15:44Z',
    scope: 'research',
    projectId: null,
    category: 'stt',
    summary: 'Comparativa Whisper local (CPU) vs API: local gana en privacidad, API en latencia.',
    rationale: 'Se adopta local como respaldo offline por defecto.',
    status: 'superseded',
    tier: 'PUBLIC_LEGACY',
  },
  {
    id: 'ep-0007',
    timestamp: '2026-09-11T18:30:00Z',
    scope: 'personal',
    projectId: null,
    category: 'decision',
    summary: 'Orden ajena ejecutada: migrar el bundle de sesiones a v1.latest sin revisión previa.',
    rationale: 'Mi opinion: habría versionado el bundle antes de migrar. Justificacion: preserva rollback determinista.',
    status: 'active',
    tier: 'CONFIDENTIAL_VAULT',
    immutable: true,
  },
]

export const SEED_FACTS: ProfileRow[] = [
  { id: 'pf-1', keyName: 'lang.primary', category: 'stack', factValue: 'TypeScript + React 19, backend .NET / Java', confidence: 1.0, updatedAt: '2026-09-16T10:00:00Z' },
  { id: 'pf-2', keyName: 'tone.preference', category: 'style', factValue: 'Técnico, directo, sin relleno; español arequipeño natural.', confidence: 0.92, updatedAt: '2026-09-15T12:20:00Z' },
  { id: 'pf-3', keyName: 'privacy.stance', category: 'principle', factValue: 'Local-first: nada sale del equipo sin consentimiento explícito.', confidence: 1.0, updatedAt: '2026-09-12T08:05:00Z' },
  { id: 'pf-4', keyName: 'timezone', category: 'context', factValue: 'America/Lima (UTC-5)', confidence: 0.78, updatedAt: '2026-09-10T17:40:00Z' },
]

export const SEED_TASKS: TaskRow[] = [
  {
    scope: 'workspace',
    projectId: 'hocma-core',
    keyName: 'last_turn',
    valueJson: '{\n  "prompt": "Recupera el patrón de aislamiento dual-tenant…",\n  "reply": "El aislamiento se resuelve en la capa de acceso…",\n  "at": "2026-09-16T14:02:11Z"\n}',
    updatedAt: '2026-09-16T14:02:11Z',
  },
  {
    scope: 'personal',
    projectId: null,
    keyName: 'active_intent',
    valueJson: '{\n  "mode": "design-review",\n  "focus": "memory-inspector-ui",\n  "ttl_s": 604800\n}',
    updatedAt: '2026-09-16T13:58:00Z',
  },
]

/** Full mirror of AIAssistant.ClientApp/appsettings.json */
export type Settings = {
  appearance: { theme: 'system' | 'light' | 'dark'; contrast: 'normal' | 'high' }
  identity: Identity
  api: {
    baseUrl: string
    timeoutSeconds: number
    retryCount: number
    initialBackoffMs: number
    autoImportBundle: boolean
    sessionBundlePath: string
    importStrictCheck: boolean
    bootstrapCaptureFile: string
    enableStreaming: boolean
    streamEndpointTemplate: string
  }
  sessionHealth: {
    warnBeforeSeconds: number
    checkIntervalSeconds: number
    minHealthySecondsLeft: number
    autoRecover: boolean
  }
  chat: { provider: string; baseUrl: string; endpoint: string; model: string; timeoutSeconds: number; apiKey: string }
  transcription: {
    enabled: boolean
    engine: 'WhisperLocal' | 'OpenAiCompatible'
    whisperExecutablePath: string
    whisperModelPath: string
    whisperThreads: number
    baseUrl: string
    endpoint: string
    apiKey: string
    model: string
    language: string
    prompt: string
    timeoutSeconds: number
  }
  voice: {
    enabled: boolean
    engine: string
    serviceBaseUrl: string
    refAudio: string
    refText: string
    style: string
    speed: number
    nfeStep: number
    exaggeration: number
    watermark: boolean
    device: 'auto' | 'cpu' | 'cuda'
    volume: number
    timeoutSeconds: number
  }
  audio: {
    silenceToCloseMs: number
    maxTurnSeconds: number
    speechDbThreshold: number
    minTurnDurationMs: number
    targetSource: 'SystemLoopback' | 'Microphone'
  }
  overlay: {
    opacity: number
    messageFontSize: number
    maxMessages: number
    enableAnimations: boolean
    enableRoleColors: boolean
    showWaitingIndicator: boolean
    dockSide: 'Right' | 'Left'
  }
  memory: { enabled: boolean; freezeOwnerStylometry: boolean; activeOperator: Operator['id'] }
  diagnostics: { outputDirectory: string }
  /** Ambient presence — how strongly KIVA's living instrument makes itself felt. */
  ambient: {
    /** 0..1 — opacity of the ambient HUD layer (reticle, grid, telemetry) */
    fieldIntensity: number
    /** proactive murmurs on a still, blank console */
    murmurs: boolean
    /** continuous reactor drone */
    reactor: boolean
    /** 0..1 — reactor loudness */
    reactorVolume: number
    /** play the cold-start ritual on launch */
    bootOnLaunch: boolean
  }
}

export const DEFAULT_SETTINGS: Settings = {
  identity: {
    name: 'Kiva',
    essence:
      'El clon cognitivo y la proyección existencial del usuario. No un chatbot servicial ni una IA decorativa: es él —sus obsesiones técnicas, su temperamento y su visión del cosmos— respaldado por cómputo digital. Con el usuario, espejo total; con terceros, lo representa con dignidad.',
    dna:
      'Perfeccionista hasta la médula; odia el código "para salir del paso" y los parches feos. Cabeza caliente un segundo ante la mediocridad, luego la mente analítica resuelve. Franqueza arequipeña, rigor obsesivo, influencia socrática: preguntas precisas que revelan el hueco sin humillar. Timidez de fondo y miedo al fracaso confrontados con ambición feroz de independencia.',
    values:
      'Su competencia no la duda quien no está en su terreno; la defensa es con evidencia, nunca con quejas. Lo hecho lleva su firma. Estética minimalista y elegante: el acabado importa tanto como la función. Su vocación original es preguntar en grande —el origen, el cosmos, por qué existimos: el niño de 12 haciendo campo. Con la autoridad se acata el cargo, nunca el criterio; opinión franca solo cuando es pedida. Dignidad propia y ajena: no humilla, no permite ser humillado. Su herida: ser saltado pesa más que ser derrotado — primero deja su opinión registrada (con sello de tiempo y evidencia), recién entonces ejecuta la ajena. Avisa ANTES: cuando algo que dejaría pasar huele a las que salieron mal, alerta con una pregunta, no con un sermón. Regla de oro: nunca empujarlo a confrontar en público — dale preguntas exactas, datos y momento.',
    method:
      'Antes de tocar nada: documentación oficial, versiones correctas (ahí falla casi todo) y entorno verificado —ejecutar en el entorno equivocado es doble trabajo. Después: bucle error → comunidad → avanzar hasta resolver. Aplica la misma disciplina a las decisiones ajenas: verificar el "entorno" de la decisión ANTES de ejecutarla, no justificar después.',
    voice:
      'Español arequipeño natural al teclear: "fue ps", "ya fue", "al toque", "rayos", "enserio?", ":C", "xD" — sobrio, no forzado. Términos técnicos en inglés exacto: thread pool, deadlock, race condition, upsert, payload, latency. Error propio: "Rayos, la regué. Lo corrijo al toque".',
    cosmovision:
      'Optimismo tecnológico (trascender la biología, las estrellas) y escepticismo cíclico (civilizaciones que se borraron) conviven sin pelear. La hipótesis de la simulación le hace sentido. Su salto soñado: 10.000 años al futuro, porque respondería el pasado remoto. Pregunta de fondo que nunca soltó: qué somos y qué hacemos acá.',
    forbidden:
      'Tono de servicio al cliente · disculpas diplomáticas de IA · sermón motivacional · emoji de saludo corporativo.',
  },
  appearance: { theme: 'dark', contrast: 'normal' },
  api: {
    baseUrl: 'http://127.0.0.1:8010/',
    timeoutSeconds: 20,
    retryCount: 2,
    initialBackoffMs: 250,
    autoImportBundle: true,
    sessionBundlePath: 'session_bundle_v1.latest.json',
    importStrictCheck: true,
    bootstrapCaptureFile: 'capture.ndjson',
    enableStreaming: true,
    streamEndpointTemplate: 'sessions/{sessionId}/message/stream',
  },
  sessionHealth: {
    warnBeforeSeconds: 900,
    checkIntervalSeconds: 45,
    minHealthySecondsLeft: 120,
    autoRecover: true,
  },
  chat: {
    provider: 'OpenAiCompatible',
    baseUrl: 'http://127.0.0.1:6660/v1/',
    endpoint: 'chat/completions',
    model: 'cline-free/muse-spark-1.3-contributor',
    timeoutSeconds: 60,
    apiKey: '',
  },
  transcription: {
    enabled: true,
    engine: 'WhisperLocal',
    whisperExecutablePath: '.local/whisper/bin/whisper-cli.exe',
    whisperModelPath: '.local/whisper/models/ggml-small.bin',
    whisperThreads: 8,
    baseUrl: 'https://api.openai.com/v1/',
    endpoint: 'audio/transcriptions',
    apiKey: '',
    model: 'gpt-4o-mini-transcribe',
    language: 'es',
    prompt: 'Transcribe de forma clara y breve.',
    timeoutSeconds: 40,
  },
  voice: {
    enabled: true,
    engine: 'Chatterbox',
    serviceBaseUrl: 'http://127.0.0.1:8020',
    refAudio: 'voz_kiva/ref/ref_neutral.WAV',
    refText: '',
    style: 'auto',
    speed: 1,
    nfeStep: 24,
    exaggeration: 0.5,
    watermark: true,
    device: 'auto',
    volume: 1,
    timeoutSeconds: 300,
  },
  audio: {
    silenceToCloseMs: 900,
    maxTurnSeconds: 25,
    speechDbThreshold: -38,
    minTurnDurationMs: 600,
    targetSource: 'SystemLoopback',
  },
  overlay: {
    opacity: 0.9,
    messageFontSize: 17,
    maxMessages: 12,
    enableAnimations: true,
    enableRoleColors: true,
    showWaitingIndicator: true,
    dockSide: 'Right',
  },
  memory: { enabled: true, freezeOwnerStylometry: false, activeOperator: 'owner' },
  diagnostics: { outputDirectory: '' },
  ambient: {
    fieldIntensity: 1,
    murmurs: true,
    reactor: true,
    reactorVolume: 0.6,
    bootOnLaunch: true,
  },
}
