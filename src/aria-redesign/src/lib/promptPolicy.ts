export type PromptMode = 'interview' | 'english'

const INTERVIEW_PROMPT_PREFIX = [
  'Modo: Entrevista Asistida (espanol).',
  'Objetivo: Responde en 1 a 3 frases cortas, naturales y accionables.',
  'Estilo: Profesional, directo, sin tono de libro.',
  'Si no hay pregunta explicita, sugiere una frase para continuar la conversacion.',
  'Entrada del entrevistador o contexto:',
]

const ENGLISH_PROMPT_PREFIX = [
  'Mode: English Practice.',
  'Goal: Reply in simple B1 English in 1 to 3 short sentences.',
  'Style: Friendly and natural, easy to say out loud.',
  "At the end add one short correction line starting with 'Fix:'.",
  'User input:',
]

let sharedPromptMode: PromptMode = 'interview'

export const normalizePromptMode = (modeLike?: string): PromptMode => {
  return modeLike?.trim().toLowerCase() === 'english' ? 'english' : 'interview'
}

export const setSharedPromptMode = (modeLike?: string) => {
  sharedPromptMode = normalizePromptMode(modeLike)
  return sharedPromptMode
}

export const getSharedPromptMode = () => {
  return sharedPromptMode
}

export const buildPromptForMode = (mode: PromptMode, transcript: string) => {
  const cleaned = transcript.trim()
  if (!cleaned) {
    return ''
  }

  const prefix = mode === 'english' ? ENGLISH_PROMPT_PREFIX : INTERVIEW_PROMPT_PREFIX
  return [...prefix, cleaned].join('\n')
}

export const buildPromptFromUiMode = (modeLike: string | undefined, transcript: string) => {
  return buildPromptForMode(normalizePromptMode(modeLike), transcript)
}

export const buildFallbackReply = (modeLike: string | undefined, input: string) => {
  const normalized = modeLike?.trim().toLowerCase()

  if (normalized === 'meeting') {
    return 'Resumen rapido: decision clara, riesgos visibles y siguiente accion asignada. Si quieres, convierto tu input en checklist ejecutable.'
  }

  if (normalizePromptMode(modeLike) === 'english') {
    return `Great point. In interviews I would answer in three steps: context, decision, trade-off. Then I close with one metric. Your prompt was: ${input}`
  }

  return 'Buen enfoque. Lo responderia con arquitectura + trade-off + resultado medible. Si quieres, lo reformulo en version entrevista de 30 segundos.'
}
