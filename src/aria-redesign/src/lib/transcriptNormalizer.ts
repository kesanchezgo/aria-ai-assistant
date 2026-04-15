const MULTI_SPACE_REGEX = /\s+/g
const URL_LIKE_REPLACE_REGEX =
  /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\b/gi
const URL_LIKE_TEST_REGEX =
  /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\b/i
const CAPTION_BOILERPLATE_REGEX =
  /\b(?:suscr[i\u00ED]bete|subscribe(?:\s+now)?|amara\.org|subtitles?|subtitulos?|subt[i\u00ED]tulos?|caption(?:s)?|closed\s+captions?|turn\s+on\s+notifications?)\b/gi
const BRACKETED_NOISE_REGEX =
  /\[(?:\s*(?:music|musica|m\u00FAsica|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)\]/gi
const ANGLE_NOISE_REGEX =
  /<(?:\s*(?:music|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)>/gi
const SYMBOL_ONLY_REGEX = /^[\p{P}\p{S}\s]+$/u

const looksLikeNoiseOnly = (value: string) => {
  const trimmed = value.trim()
  if (trimmed.length <= 3) {
    return true
  }

  const lowered = trimmed.toLowerCase()
  if (
    lowered.includes('amara.org') ||
    lowered.includes('suscrib') ||
    lowered.includes('subscribe') ||
    lowered.includes('www.') ||
    lowered.includes('http://') ||
    lowered.includes('https://')
  ) {
    return true
  }

  const wordCount = trimmed
    .split(' ')
    .map((segment) => segment.trim())
    .filter(Boolean).length

  return wordCount === 1 && trimmed.length < 8 && URL_LIKE_TEST_REGEX.test(trimmed)
}

export const normalizeTranscript = (rawTranscript: string) => {
  if (!rawTranscript.trim()) {
    return ''
  }

  let normalized = rawTranscript.trim()
  normalized = normalized.replace(BRACKETED_NOISE_REGEX, ' ')
  normalized = normalized.replace(ANGLE_NOISE_REGEX, ' ')
  normalized = normalized.replace(URL_LIKE_REPLACE_REGEX, ' ')
  normalized = normalized.replace(CAPTION_BOILERPLATE_REGEX, ' ')
  normalized = normalized.replace(MULTI_SPACE_REGEX, ' ').trim()

  if (!normalized) {
    return ''
  }

  if (looksLikeNoiseOnly(normalized)) {
    return ''
  }

  if (SYMBOL_ONLY_REGEX.test(normalized)) {
    return ''
  }

  return normalized
}
