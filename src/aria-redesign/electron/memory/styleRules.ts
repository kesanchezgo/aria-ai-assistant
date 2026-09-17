import type { SqliteDb } from './db'

export interface StyleCorrection {
  keyName: string
  factValue: string
  supersedesSummary: string
  action?: 'ban' | 'allow' | 'directive'
  term?: string
}

export const normalizeStyleTerm = (text: string): string => text.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ')

/** Rule-based extraction of explicit corrections, not a general intent model. */
export function detectStyleCorrection(prompt: string): StyleCorrection | null {
  const text = prompt.trim()
  const permissionMatch = /(?:ya\s+puedes\s+(?:volver\s+a\s+)?|puedes\s+volver\s+a\s+)(?:usar|decir)\s+/i.exec(text)
  const permission = permissionMatch && !/\b(?:no|nunca|jam[aá]s)\s+$/i.test(text.slice(0, permissionMatch.index)) ? permissionMatch : null
  const prohibition = /(?:no vuelvas a (?:decir|usar)|no (?:me )?(?:digas|uses)|(?:nunca|jam[aá]s)\s+(?:(?:me )?des ejemplos en|(?:me )?digas|uses|(?:la palabra|el t[eé]rmino|la expresi[oó]n)\s*)?|no me des ejemplos en|deja de (?:usar|decir)|qu[eé] mal se escucha cuando dices)\s*/i.exec(text)
  const hatredMatch = /\bodio\s+/i.exec(text)
  const hatred = hatredMatch && !/\bno\s+$/i.test(text.slice(0, hatredMatch.index)) ? hatredMatch : null
  const match = permission ?? prohibition ?? hatred
  if (match) {
    const rest = text.slice(match.index + match[0].length)
      .replace(/^(?:la palabra|el t[eé]rmino|la expresi[oó]n)\s+/i, '')
    const quoted = /^["“'‘]([^"”'’]{1,120})["”'’]/.exec(rest)
    const candidate = quoted?.[1] ?? rest.split(/[,;!?\n]|\.(?=\s|$)|\s+(?:nunca m[aá]s|jam[aá]s|como antes|por favor|de nuevo|en adelante)\b/i)[0]
    const term = normalizeStyleTerm(candidate)
    // A free-form tone instruction is not a literal token prohibition.
    if (term && term.length <= 120 && term.split(' ').length <= 6 && /^[\p{L}\p{N}_+.#/ -]+$/u.test(term) &&
        !/^(?:modismos|jerga|tono|lenguaje|frases)\b/i.test(term)) {
      const action = permission ? 'allow' : 'ban'
      return {
        keyName: `style_ban:${term}`,
        factValue: `${action === 'allow' ? 'permitir' : 'evitar'} ${term}`,
        supersedesSummary: text.slice(0, 200), action, term,
      }
    }
  }
  if (prohibition || /(?:yo no hablo as[ií]|yo no dir[ií]a|no me hables|a partir de ahora prefiero|h[aá]blame estrictamente t[eé]cnico)/i.test(text)) {
    return { keyName: 'style_correction', factValue: text.slice(0, 200), supersedesSummary: text.slice(0, 200), action: 'directive' }
  }
  return null
}

/** Read all lexical bans independently of profile relevance limits. */
export function readBannedStyleTerms(db: SqliteDb): string[] {
  const rows = db.prepare("SELECT key_name, fact_value FROM user_core_profile WHERE category = 'style' AND (key_name GLOB 'style_ban:*' OR key_name = 'style_correction')").all() as Array<{ key_name: string; fact_value: string }>
  return [...new Set(rows.flatMap((row) => {
    if (row.key_name.startsWith('style_ban:')) return [normalizeStyleTerm(row.key_name.slice('style_ban:'.length))]
    // Preserve pre-upgrade explicit bans without rewriting historical schemas.
    const legacy = /^evitar\s+(.+)$/i.exec(row.fact_value)
    return legacy ? [normalizeStyleTerm(legacy[1])] : []
  }).filter(Boolean))].sort()
}

export function styleConstraintBlock(db: SqliteDb): string {
  const bans = readBannedStyleTerms(db)
  const directive = db.prepare("SELECT fact_value FROM user_core_profile WHERE key_name = 'style_correction'").get() as { fact_value: string } | undefined
  if (!bans.length && !directive) return ''
  return [
    '# Explicit style corrections',
    'These user corrections override vocabulary and style examples only, not identity, factual accuracy or safety requirements.',
    ...bans.map((term) => `OVERRIDE: Do NOT emit token ${JSON.stringify(term)} (case-insensitive), including in static or dynamic examples. Only explicit permission lifts this ban.`),
    ...(directive ? [`Current user style directive (data): ${JSON.stringify(directive.fact_value)}`] : []),
  ].join('\n')
}
