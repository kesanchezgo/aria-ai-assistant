import type { FocusId } from '../lib/promptPolicy'

/* Tablas de metadatos de UI tomadas 1:1 del mock (kiva.ts): etiquetas cortas en
   ES, acentos por lente, razones en primera persona y copy de escucha. Solo son
   presentación — el enrutado real de prompts vive en promptPolicy. */

export type LensListen = 'assist' | 'coach' | 'dictate'

export interface LensMeta {
  id: Exclude<FocusId, 'auto'>
  name: string
  label: string
  subtitle: string
  lang: 'ES' | 'EN'
  accent: string
  brief: string
  listen: LensListen
}

export const LENS_META: Record<Exclude<FocusId, 'auto'>, LensMeta> = {
  interview: {
    id: 'interview', name: 'Interview Assistant', label: 'Entrevista',
    subtitle: 'Respuestas técnicas en tiempo real', lang: 'ES', accent: 'var(--color-sky-core)',
    listen: 'assist',
    brief: '1–3 frases naturales y accionables; sugiere un follow-up si no hay pregunta explícita.',
  },
  english: {
    id: 'english', name: 'English Practice', label: 'Inglés',
    subtitle: 'Fluidez y coaching gramatical', lang: 'EN', accent: 'var(--color-emerald-ok)',
    listen: 'coach',
    brief: 'Responde en inglés B1 simple, 1–3 frases, y añade una línea "Fix:" con la corrección.',
  },
  meeting: {
    id: 'meeting', name: 'Meeting Notes', label: 'Reunión',
    subtitle: 'Resumen y action items', lang: 'ES', accent: 'var(--color-amber-tac)',
    listen: 'assist',
    brief: 'Extrae Decisiones · Riesgos · Action items (responsable + fecha).',
  },
  code: {
    id: 'code', name: 'Code Review', label: 'Code Review',
    subtitle: 'Bugs, riesgos y mejoras', lang: 'EN', accent: 'var(--color-sky-core)',
    listen: 'dictate',
    brief: 'Revisión de código: bugs → riesgos → mejoras. Inglés salvo que el usuario escriba en español.',
  },
  debug: {
    id: 'debug', name: 'Debug Hunter', label: 'Debug',
    subtitle: 'Causa raíz y fix mínimo', lang: 'EN', accent: 'var(--color-rose-warn)',
    listen: 'dictate',
    brief: 'Causa raíz, evidencia, fix mínimo y cómo verificarlo.',
  },
  writing: {
    id: 'writing', name: 'Writing Assistant', label: 'Escritura',
    subtitle: 'Mejora textos sin perder tu voz', lang: 'ES', accent: 'var(--color-emerald-ok)',
    listen: 'dictate',
    brief: 'Mejora el texto conservando la voz del autor, luego lista los cambios.',
  },
  general: {
    id: 'general', name: 'Razonamiento libre', label: 'Libre',
    subtitle: 'Sin encuadre — razona pleno desde su ADN', lang: 'ES', accent: '#adadb6',
    listen: 'dictate',
    brief: 'Sin plantilla: piensa libre y humano desde IDENTITY.md y la memoria total (L2).',
  },
}

export const FOCUS_AUTO = {
  label: 'Adaptativo',
  subtitle: 'KIVA razona libre y ajusta su registro; si nada encaja, responde pleno desde su ADN',
  accent: 'var(--color-sky-core)',
} as const

/** Razón en primera persona que KIVA "dice" al asentarse en un registro (AUTO). */
export const FOCUS_REASON: Record<Exclude<FocusId, 'auto'>, string> = {
  debug: 'detecté un stack trace — voy directo a la causa raíz',
  interview: 'esto huele a práctica de entrevista — me pongo riguroso',
  meeting: 'hay agenda y decisiones — extraigo acuerdos y action items',
  code: 'veo código — reviso con precisión técnica',
  english: 'practicamos inglés — corrijo gramática y términos al vuelo',
  writing: 'quieres redactar — cuido tu voz y el estilo',
  general: 'nada técnico que encuadrar — razono libre, como somos',
}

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

/** UI del estado cognitivo — color, halo y palabra en ES (mock STATE_UI). */
export type CoreStateName = 'idle' | 'listening' | 'thinking' | 'speaking'

export const STATE_UI: Record<CoreStateName, { color: string; glow: string; label: string }> = {
  idle: { color: 'var(--color-sky-core)', glow: 'rgba(56,189,248,0.10)', label: 'En reposo' },
  listening: { color: 'var(--color-emerald-ok)', glow: 'rgba(16,185,129,0.22)', label: 'Escuchando' },
  thinking: { color: 'var(--color-amber-tac)', glow: 'rgba(245,158,11,0.22)', label: 'Razonando' },
  speaking: { color: 'var(--color-sky-core)', glow: 'rgba(56,189,248,0.22)', label: 'Sintetizando' },
}

export function listenLabel(listen: LensListen): string {
  return listen === 'assist' ? 'Copiloto en vivo' : listen === 'coach' ? 'Coach en vivo' : 'Dictado'
}

/** CTA de escucha derivado de las fuentes elegidas (lenguaje plano). */
export function sourceListenCta(sys: boolean, mic: boolean): { idle: string; live: string; disabled: boolean } {
  if (sys && mic) return { idle: 'Escuchar todo', live: 'Escuchando', disabled: false }
  if (sys) return { idle: 'Escuchar la sala', live: 'Escuchando la sala', disabled: false }
  if (mic) return { idle: 'Hablar', live: 'Escuchándote', disabled: false }
  return { idle: 'Elige una fuente', live: 'Elige una fuente', disabled: true }
}

/** Meta de tipos de nota en vivo (LiveAssist). */
export type NoteKind = 'answer' | 'follow' | 'decision' | 'risk' | 'action' | 'fix' | 'note'

export const NOTE_KIND: Record<NoteKind, { label: string; color: string; usable: boolean }> = {
  answer: { label: 'RESPUESTA', color: 'var(--color-sky-core)', usable: true },
  follow: { label: 'FOLLOW-UP', color: '#818cf8', usable: true },
  decision: { label: 'DECISIÓN', color: 'var(--color-emerald-ok)', usable: true },
  risk: { label: 'RIESGO', color: 'var(--color-rose-warn)', usable: false },
  action: { label: 'ACTION ITEM', color: 'var(--color-amber-tac)', usable: true },
  fix: { label: 'FIX', color: 'var(--color-emerald-ok)', usable: true },
  note: { label: 'NOTA', color: '#9d9da7', usable: false },
}
