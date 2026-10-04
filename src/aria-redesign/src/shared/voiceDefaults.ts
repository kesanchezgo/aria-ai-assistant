// Fuente única de defaults de voz compartida entre el proceso principal y el
// renderer. Antes había tres valores distintos según dónde se mirara.
export const KNOWN_VOICE_ENGINES = ['F5', 'Chatterbox', 'Kokoro', 'System'] as const
export type KnownVoiceEngine = (typeof KNOWN_VOICE_ENGINES)[number]
export const DEFAULT_VOICE_ENGINE: KnownVoiceEngine = 'Kokoro'
export const DEFAULT_TRANSCRIPTION_ENGINE = 'BridgeSession'

export const isKnownVoiceEngine = (value: unknown): value is KnownVoiceEngine =>
  typeof value === 'string' && (KNOWN_VOICE_ENGINES as readonly string[]).includes(value)
