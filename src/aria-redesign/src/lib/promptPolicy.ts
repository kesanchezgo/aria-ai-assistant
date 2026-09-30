export type PromptMode =
  | 'interview'
  | 'english'
  | 'meeting'
  | 'code'
  | 'debug'
  | 'writing'
  | 'general'

/**
 * A focus lens changes the requested output format only. It is deliberately
 * not a model personality and must never overwrite the HOCMA identity kernel.
 */
export type FocusId = PromptMode | 'auto'

/** Contextual composer placeholder keyed to the active lens (reference copy). */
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


/** Titulo con el que se nombra el chat remoto de este modo. */
export const modeChatTitle = (mode: PromptMode): string => {
  const labels: Record<PromptMode, string> = {
    interview: 'Entrevista',
    english: 'Ingles',
    meeting: 'Reunion',
    code: 'Code Review',
    debug: 'Debug',
    writing: 'Escritura',
    general: 'General',
  }
  return `[KIVA] ${labels[mode] ?? 'General'}`
}

const PROMPT_PREFIXES: Record<PromptMode, string[]> = {
  interview: [
    'Modo: Entrevista Asistida (espanol).',
    'Objetivo: Responde en 1 a 3 frases cortas, naturales y accionables.',
    'Estilo: Profesional, directo, sin tono de libro.',
    'Si no hay pregunta explicita, sugiere una frase para continuar la conversacion.',
    'Entrada del entrevistador o contexto:',
  ],
  english: [
    'Mode: English Practice.',
    'Goal: Reply in simple B1 English in 1 to 3 short sentences.',
    'Style: Friendly and natural, easy to say out loud.',
    "At the end add one short correction line starting with 'Fix:'.",
    'User input:',
  ],
  meeting: [
    'Modo: Meeting Notes (espanol).',
    'Objetivo: Extrae decisiones, riesgos y action items del contenido.',
    'Formato: Titulo breve, luego secciones "Decisiones", "Riesgos" y "Action items".',
    'Cada action item lleva responsable y fecha cuando esten disponibles.',
    'Entrada de la reunion:',
  ],
  code: [
    'Mode: Code Review.',
    'Goal: Review the code and report issues in priority order.',
    'Format: Bugs first, then risks, then improvements. Be concrete.',
    'Reply in English unless the user writes in Spanish.',
    'Code or question:',
  ],
  debug: [
    'Mode: Debug / Error Hunter.',
    'Goal: Find the root cause of the error and give the minimal fix.',
    'Format: Causa raiz, evidencia, fix minimo, como verificarlo.',
    'Reply in English unless the user writes in Spanish.',
    'Error or stack trace:',
  ],
  writing: [
    'Modo: Writing Assistant (espanol).',
    'Objetivo: Mejora el texto manteniendo la voz del autor.',
    'Formato: Primero la version mejorada, luego una lista breve de cambios.',
    'No reescribas todo si el original ya funciona.',
    'Texto del usuario:',
  ],
  general: [
    'Modo: Asistente General.',
    'Objetivo: Responde de forma clara, util y breve.',
    'Estilo: Directo, sin relleno. Adapta el idioma al del usuario.',
    'Entrada del usuario:',
  ],
}


const SHARED_MODE_STORAGE_KEY = 'aria-main-active-mode'
let sharedPromptMode: PromptMode = 'interview'


const KNOWN_MODES: PromptMode[] = [
  'interview',
  'english',
  'meeting',
  'code',
  'debug',
  'writing',
  'general',
]

export const normalizePromptMode = (modeLike?: string): PromptMode => {
  const key = modeLike?.trim().toLowerCase() ?? ''
  const match = KNOWN_MODES.find((mode) => mode === key)
  return match ?? 'general'
}

export const setSharedPromptMode = (modeLike?: string) => {
  sharedPromptMode = normalizePromptMode(modeLike)
  return sharedPromptMode
}

export const getSharedPromptMode = () => {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(SHARED_MODE_STORAGE_KEY)
      if (stored) {
        sharedPromptMode = normalizePromptMode(stored)
      }
    } catch {
      // Usa la copia en memoria si el storage no esta disponible.
    }
  }

  return sharedPromptMode
}

export const buildPromptForMode = (mode: PromptMode, transcript: string) => {
  const cleaned = transcript.trim()
  if (!cleaned) {
    return ''
  }

  return [...PROMPT_PREFIXES[mode], cleaned].join('\n')
}

export const buildPromptFromUiMode = (modeLike: string | undefined, transcript: string) => {
  return buildPromptForMode(normalizePromptMode(modeLike), transcript)
}

export const buildFocusDirective = (focus: FocusId, transcript: string): string => {
  const cleaned = transcript.trim()
  if (!cleaned) return ''
  if (focus === 'auto') return cleaned

  const directives: Record<PromptMode, string> = {
    interview: 'FOCUS LENS: Interview. Act as a rigorous technical interviewer; preserve KIVA identity and HOCMA memory.',
    english: 'FOCUS LENS: English. Audit grammar and technical English; preserve KIVA identity and HOCMA memory.',
    meeting: 'FOCUS LENS: Meeting. Extract decisions, risks and action items; preserve KIVA identity and HOCMA memory.',
    code: 'FOCUS LENS: Code. Review correctness first, then risks and improvements; preserve KIVA identity and HOCMA memory.',
    debug: 'FOCUS LENS: Debug. Separate evidence, root cause, fix and verification; preserve KIVA identity and HOCMA memory.',
    writing: 'FOCUS LENS: Writing. Improve clarity without replacing the author\'s voice; preserve KIVA identity and HOCMA memory.',
    general: 'FOCUS LENS: General. Answer clearly and directly; preserve KIVA identity and HOCMA memory.',
  }

  return `${directives[focus]}\nDo not replace the identity kernel with a new personality.\n\n${cleaned}`
}

export const buildFallbackReply = (modeLike: string | undefined, input: string) => {
  const mode = normalizePromptMode(modeLike)

  if (mode === 'meeting') {
    return 'Resumen rapido: decision clara, riesgos visibles y siguiente accion asignada. Si quieres, convierto tu input en checklist ejecutable.'
  }

  if (mode === 'code') {
    return 'I would start with correctness bugs, then edge cases, then readability. Paste the code and I will review it in that order.'
  }

  if (mode === 'debug') {
    return 'Paste the error and I will separate symptoms from root cause, then give the minimal fix plus how to verify it.'
  }

  if (mode === 'writing') {
    return 'Pegame el texto y te devuelvo una version mejorada manteniendo tu voz, con la lista de cambios al final.'
  }

  if (mode === 'english') {
    return `Great point. In interviews I would answer in three steps: context, decision, trade-off. Then I close with one metric. Your prompt was: ${input}`
  }

  if (mode === 'general') {
    return `Recibi tu mensaje: ${input}. Decime que necesitas y lo resolvemos paso a paso.`
  }

  return 'Buen enfoque. Lo responderia con arquitectura + trade-off + resultado medible. Si quieres, lo reformulo en version entrevista de 30 segundos.'
}


/**
 * Display-only domain detection — mirrors the reference console's live lens
 * readout in the FOCUS pill while the operator types. This does NOT change
 * the prompt that gets built (the auto path still uses the general register);
 * it only makes the pill reflect what KIVA would detect, like the mock.
 */
export function detectDomain(text: string): PromptMode {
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
