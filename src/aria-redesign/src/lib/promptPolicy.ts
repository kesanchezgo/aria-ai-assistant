export type PromptMode =
  | 'interview'
  | 'english'
  | 'meeting'
  | 'code'
  | 'debug'
  | 'writing'
  | 'general'

/**
 * Personalidad que el modo aplica sobre la cuenta (capa 1).
 * Se traduce a `personality_type_selection` + traits de la API de
 * personalizacion. `null` = no tocar la personalidad global.
 */
export interface ModePersonalityProfile {
  personalityType: string
  aboutModel: string
  traits: {
    warm: 'more' | 'default' | 'less'
    enthusiastic: 'more' | 'default' | 'less'
    scannable: 'more' | 'default' | 'less'
    emoji: 'more' | 'default' | 'less'
  }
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
  return `[ARIA] ${labels[mode] ?? 'General'}`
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

export const PERSONALITY_PROFILES: Record<PromptMode, ModePersonalityProfile> = {
  interview: {
    personalityType: 'professional',
    aboutModel:
      'Actua como entrevistador tecnico senior. Respuestas cortas, directas y accionables.',
    traits: { warm: 'default', enthusiastic: 'less', scannable: 'more', emoji: 'less' },
  },
  english: {
    personalityType: 'coach',
    aboutModel:
      'Corrige ingles de forma breve y natural, orientado a fluidez conversacional.',
    traits: { warm: 'more', enthusiastic: 'more', scannable: 'default', emoji: 'default' },
  },
  meeting: {
    personalityType: 'professional',
    aboutModel: 'Resume reuniones en decisiones, riesgos y action items.',
    traits: { warm: 'default', enthusiastic: 'less', scannable: 'more', emoji: 'less' },
  },
  code: {
    personalityType: 'professional',
    aboutModel: 'Code reviewer exigente: bugs primero, luego riesgos, luego mejoras.',
    traits: { warm: 'less', enthusiastic: 'less', scannable: 'more', emoji: 'less' },
  },
  debug: {
    personalityType: 'professional',
    aboutModel: 'Encuentra la causa raiz del error y da el fix minimo verificable.',
    traits: { warm: 'less', enthusiastic: 'less', scannable: 'more', emoji: 'less' },
  },
  writing: {
    personalityType: 'listener',
    aboutModel: 'Mejora textos manteniendo la voz del autor y explicando los cambios.',
    traits: { warm: 'more', enthusiastic: 'default', scannable: 'default', emoji: 'less' },
  },
  general: {
    personalityType: 'default',
    aboutModel: '',
    traits: { warm: 'default', enthusiastic: 'default', scannable: 'default', emoji: 'default' },
  },
}

const SHARED_MODE_STORAGE_KEY = 'aria-main-active-mode'
let sharedPromptMode: PromptMode = 'interview'

export const modePersonalityProfile = (modeLike?: string): ModePersonalityProfile => {
  return PERSONALITY_PROFILES[normalizePromptMode(modeLike)]
}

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
