/** Extraccion L1 pura: apta para renderer, sin dependencias de Electron/Node. */
const DENSE_FACT_PATTERNS: Array<{ key: string; pattern: RegExp }> = [
  { key: 'db_port', pattern: /puerto\s+(\d{2,5})|port\s*[:=]?\s*(\d{2,5})|:(\d{2,5})\b/i },
  { key: 'version', pattern: /\bv(?:ersion)?\s*(\d+\.\d+(?:\.\d+)?)|version\s+(\d+\.\d+(?:\.\d+)?)/i },
  { key: 'path', pattern: /((?:[A-Za-z]:)?[\\/](?:[\w.-]+[\\/])+[\w.-]+\.\w+)/ },
  { key: 'endpoint', pattern: /(https?:\/\/[^\s"']+|\/[a-z0-9_\-./]+(?:\?[\w=&%-]+)?)/ },
]

export function extractDenseFacts(text: string): Array<{ key: string; value: string }> {
  const found: Array<{ key: string; value: string }> = []
  const lower = text.toLowerCase()
  for (const { key, pattern } of DENSE_FACT_PATTERNS) {
    // Puertos: exige contexto operativo para no capturar anos ni cantidades.
    if (key === 'db_port' && !/(puerto|port|base|db|postgres|redis|worker|conect|corre en)\b/.test(lower)) continue
    const globalPattern = new RegExp(pattern.source, pattern.global ? pattern.flags : `${pattern.flags}g`)
    let value = ''
    for (const match of text.matchAll(globalPattern)) {
      value = (match.slice(1).find((group) => group) ?? match[0]).trim()
    }
    if (value) found.push({ key, value: value.slice(0, 200) })
  }
  return found
}

export function buildRollingSummary(turns: Array<{ role: string; content: string }>): string {
  const dense = new Map<string, string>()
  for (const turn of turns.slice(-12)) {
    // Solo el usuario fija hechos: el assistant puede repetir datos obsoletos.
    if (turn.role !== 'user') continue
    for (const fact of extractDenseFacts(turn.content)) {
      dense.set(fact.key, fact.value)
    }
  }
  const unique = [...dense.entries()].map(([k, v]) => `${k}=${v}`).slice(0, 10)
  const lastUser = [...turns].reverse().find((t) => t.role === 'user')?.content.slice(0, 200) ?? ''
  return [...unique, ...(lastUser ? [`ultima_intencion: ${lastUser}`] : [])].join(' | ').slice(0, 800)
}
