import { encode } from 'gpt-tokenizer/encoding/o200k_base'
import type { MemoryContextPayload } from './runtimeBridge'
import { getSharedPromptMode } from './promptPolicy'

const MEMORY_BLOCK_CHAR_LIMIT = 5_600
export const DEFAULT_MEMORY_BLOCK_TOKEN_LIMIT = 10_000

export interface MemoryBlockOptions {
  maxTokens?: number
  tokenBudget?: number
  tokenLimit?: number
  maxChars?: number
}

const countTokens = (text: string): number => encode(text).length

const resolveMemoryBlockOptions = (options: MemoryBlockOptions | number): { maxTokens: number; maxChars: number } => {
  if (typeof options === 'number') return {
    maxTokens: Math.max(0, Math.floor(options)),
    maxChars: MEMORY_BLOCK_CHAR_LIMIT,
  }
  return {
    maxTokens: Math.max(0, Math.floor(options.maxTokens ?? options.tokenBudget ?? options.tokenLimit ?? DEFAULT_MEMORY_BLOCK_TOKEN_LIMIT)),
    maxChars: Math.max(0, Math.floor(options.maxChars ?? MEMORY_BLOCK_CHAR_LIMIT)),
  }
}

const compact = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)}…`

export const buildMemoryBlock = (
  payload: MemoryContextPayload,
  options: MemoryBlockOptions | number = {},
): string => {
  const limits = resolveMemoryBlockOptions(options)
  const sections: Array<{ heading: string; body: string; weight: number; budget: number }> = []
  const add = (heading: string, body: string, weight = 1): void => {
    if (body.trim()) sections.push({ heading, body, weight, budget: body.length })
  }
  // Weight zero is mandatory: neither the identity nor explicit corrections
  // may be shortened, even when they alone exceed the nominal budget.
  add('# Identity (KIVA)', payload.kernel, 0)
  add('# Voice modulation (temporal, subordinate to Identity)', (payload.voice ?? '').trim())
  add('# Register modulation (temporal, subordinate to Identity)', (payload.register ?? '').trim())
  const inter = payload.interlocutor
  if (inter) {
    add('# Interlocutor modulation (temporal, subordinate to Identity)',
      `${inter.name} (${inter.relationType}, confianza ${inter.trustScore})\nDirectriz: ${inter.interactionPolicy}`)
  }
  const asps = Array.isArray(payload.aspirations) ? payload.aspirations : []
  add('# Aspiraciones resonantes', asps.map((a) => `- [${a.category}/${a.status}] ${a.statement}`).join('\n'))
  add('# Current date', new Date().toISOString(), 0)
  // The service already selects relevant facts, mode-local L1 and ranked L2.
  // Share space across these sources before spending it on extra modulation.
  const task = Array.isArray(payload.task) ? payload.task : []
  add('# Live task state (medium-term, this mode)',
    task.map((item) => `- [${item.keyName}] ${item.valueJson}`).join('\n'), 2)
  add('# Permanent facts about the user',
    payload.facts.map((fact) => `- [${fact.category}] ${fact.keyName}: ${fact.factValue}`).join('\n'), 2)
  add('# Retrieved memories (hybrid search)',
    payload.memories.map((memory, index) =>
      `- [M${index + 1} id=${memory.id}] (${memory.timestamp.slice(0, 10)} ${memory.category} status=${memory.status ?? 'unknown'}) ${memory.summary}${memory.rationale ? ` — ${memory.rationale}` : ''}`,
    ).join('\n'), 2)
  add('', payload.styleConstraints ?? '', 0)

  const render = (): string => sections.filter((section) => section.budget > 0).map((section) => {
    const body = section.budget >= section.body.length ? section.body : compact(section.body, section.budget - 1)
    return section.heading ? `${section.heading}\n${body}` : body
  }).join('\n\n')
  const withinLimits = (text: string): boolean => text.length <= limits.maxChars && countTokens(text) <= limits.maxTokens
  const full = render()
  if (withinLimits(full)) return full

  const optional = sections.filter((section) => section.weight > 0).sort((a, b) => b.weight - a.weight)
  for (const section of optional) section.budget = 0
  let remaining = Math.max(0, limits.maxChars - render().length)
  // Reserve a useful excerpt per source; no leading section can starve all
  // later sections. Heading and separator costs count toward the same budget.
  for (const section of optional) {
    const minimum = Math.min(section.body.length, section.weight === 2 ? 160 : 80)
    const cost = section.heading.length + 3 + minimum
    if (cost > remaining) continue
    section.budget = minimum
    remaining -= cost
  }
  // Redistribute unused shares from short sections, favoring L1/profile/L2.
  while (remaining > 0) {
    const growing = optional.filter((section) => section.budget > 0 && section.budget < section.body.length)
    if (growing.length === 0) break
    const weight = growing.reduce((sum, section) => sum + section.weight, 0)
    const available = remaining
    for (const section of growing) {
      const extra = Math.min(remaining, section.body.length - section.budget,
        Math.max(1, Math.floor(available * section.weight / weight)))
      section.budget += extra
      remaining -= extra
    }
  }
  let output = render()
  // Character allocation above is retained for backwards compatibility, but
  // tokens are the physical limit. Evict lower-value optional material until
  // both limits pass; mandatory kernel/corrections remain byte-for-byte exact.
  while (!withinLimits(output)) {
    const growing = optional.filter((section) => section.budget > 0)
    if (growing.length === 0) break
    const section = [...growing].sort((a, b) => a.weight - b.weight || b.budget - a.budget)[0]
    const reduction = Math.max(1, Math.ceil(section.budget * 0.2))
    section.budget = Math.max(0, section.budget - reduction)
    output = render()
  }
  return output
}

export const isMemoryEnabled = async (): Promise<boolean> => {
  try {
    const bridge = window.ariaDesktop
    if (!bridge) return false
    const config = await bridge.getRuntimeConfig()
    return config.memory?.enabled !== false
  } catch {
    return false
  }
}

/**
 * Assembles the memory-augmented instructions for a chat turn. Fails soft:
 * any problem returns the base instructions so chat never breaks.
 *
 * askForensicDetail: cuando el usuario pide dato exacto (linea, hash, codigo
 * textual), se adjunta el mejor artefacto forense verificado. Humano normal
 * por defecto, cita bit a bit solo a pedido.
 */
export const buildMemoryInstructions = async (
  userPrompt: string,
  baseInstructions?: string,
  taskScope?: string,
): Promise<string | undefined> => {
  if (!(await isMemoryEnabled())) return baseInstructions
  try {
    const scope = taskScope ?? getSharedPromptMode()
    const result = await window.ariaDesktop?.memoryContext?.({ query: userPrompt, limit: 5, taskScope: scope })
    if (!result?.ok || !result.data) return baseInstructions
    let block = buildMemoryBlock(result.data)
    const forensic = await fetchForensicDetail(userPrompt)
    if (forensic) block += `\n\n${forensic}`
    if (!block.trim()) return baseInstructions
    // Identity first: a persona claimed after the mode profile loses the
    // conflict and the model answers as the generic assistant.
    return baseInstructions ? `${block}\n\n${baseInstructions}` : block
  } catch {
    return baseInstructions
  }
}

const FORENSIC_DETAIL_PATTERN =
  /(linea|línea|exacto|exacta|textual|detalle|hash|sha|codigo completo|código completo|que dije exactamente|muestrame|muéstrame|como estaba antes|cómo estaba antes|comparar|dame las \d|antes de (esa|esta|ese|este))/i
  // Separate from case-insensitive intent: prose such as "error fatal" is not an error ID.
  const FORENSIC_ERROR_CODE_PATTERN = /\b(?:[Ee][Rr][Rr][Oo][Rr][ _-](?:[A-Z][A-Z0-9_-]+|\d+)|ERR_[A-Z0-9_]+)\b/

// Gatillo temporal SOLO (ayer, hace N semanas...): sin intencion exacta o
// comparativa NO abre L3. "Ayer fue un desastre, hoy empiezo fresco" no debe
// inyectar snapshots (context pollution). El temporal solo aporta el filtro
// de fecha cuando el gatillo exacto/comparativo ya disparo.
const TEMPORAL_ONLY_PATTERN =
  /(que (hicimos|tocamos|cambiamos)|hace \d+ (dias|días|semanas|meses)|\bayer\b|anteayer|la semana pasada)/i

/** L3 solo con intencion exacta/comparativa. Temporal solo = L2. */
function wantsForensicDetail(prompt: string): boolean {
  return FORENSIC_DETAIL_PATTERN.test(prompt) || FORENSIC_ERROR_CODE_PATTERN.test(prompt)
}

/** Extrae un rango de fechas ISO del prompt ("ayer", "hace 2 semanas", fecha explicita). */
function extractDateRange(prompt: string): { startDate?: string; endDate?: string } {
  const now = new Date()
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const lower = prompt.toLowerCase()
  if (/\bayer\b/.test(lower)) {
    const d = new Date(now)
    d.setDate(d.getDate() - 1)
    const day = iso(d)
    return { startDate: day, endDate: day }
  }
  const weeks = lower.match(/hace\s+(\d+)\s+semanas?/)
  if (weeks) {
    const end = new Date(now)
    end.setDate(end.getDate() - Number(weeks[1]) * 7 + 1)
    const start = new Date(now)
    start.setDate(start.getDate() - Number(weeks[1]) * 7 - 1)
    return { startDate: iso(start), endDate: iso(end) }
  }
  const explicit = lower.match(/(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+|del\s+)?(\d{4})/)
  if (explicit) {
    const months: Record<string, string> = {
      enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06',
      julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10',
      noviembre: '11', diciembre: '12',
    }
    const day = explicit[1].padStart(2, '0')
    const dayIso = `${explicit[3]}-${months[explicit[2]]}-${day}`
    return { startDate: dayIso, endDate: dayIso }
  }
  return {}
}

export const __memoryBridgeTestHooks = { buildMemoryBlock, wantsForensicDetail, TEMPORAL_ONLY_PATTERN, extractDateRange }

const fetchForensicDetail = async (userPrompt: string): Promise<string> => {
  try {
    if (!wantsForensicDetail(userPrompt)) return ''
    const bridge = window.ariaDesktop as unknown as {
      memoryForensicSearch?: (payload: Record<string, unknown>) => Promise<{
        ok: boolean
        data?: { results: Array<{ integrity: string; truncated: boolean; content: string; timestamp: string; filePath: string | null }> }
      }>
    } | undefined
    if (!bridge?.memoryForensicSearch) return ''
    const { startDate, endDate } = extractDateRange(userPrompt)
    const result = await bridge.memoryForensicSearch({
      query: userPrompt.slice(0, 300),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      maxChars: 4000,
    })
    const hits = result?.ok ? (result.data?.results ?? []) : []
    const verified = hits.filter((hit) => hit.integrity === 'verified').slice(0, 2)
    if (verified.length === 0) return ''
    return `# Exact record (forensic, hash-verified — quote, do not paraphrase)\n${verified
      .map((hit) => `[${hit.timestamp.slice(0, 10)}${hit.filePath ? ` ${hit.filePath}` : ''}]\n${hit.content.slice(0, 2000)}`)
      .join('\n\n')}`
  } catch {
    return ''
  }
}

/** Fire-and-forget episodic consolidation after a completed turn. */
export const consolidateTurn = async (prompt: string, reply: string, taskScope?: string): Promise<void> => {
  if (!(await isMemoryEnabled())) return
  try {
    await window.ariaDesktop?.memoryConsolidate?.({ prompt, reply })
    // L1 tambien se refresca por esta via para el path del puente
    // (MainWindow/Overlay llaman consolidateTurn directo).
    const bridge = window.ariaDesktop as unknown as {
      memoryTaskSet?: (payload: Record<string, unknown>) => Promise<unknown>
    } | undefined
    const scope = taskScope ?? getSharedPromptMode()
    if (bridge?.memoryTaskSet && scope) {
      const cleanReply = reply.replace(/\s+/g, ' ').trim().slice(0, 500)
      await bridge.memoryTaskSet({
        scope,
        keyName: 'last_turn',
        valueJson: JSON.stringify({ prompt: prompt.slice(0, 300), reply: cleanReply, at: new Date().toISOString() }),
        ttlSeconds: 604800,
      }).catch(() => undefined)
    }
  } catch {
    // memory must never break chat
  }
}

/**
 * Slow-moving identity text for the bridge's native personalization slot
 * (about_user_message via AI-REQUEST /personalization/account). The real
 * ChatGPT session receives the KIVA kernel natively. Empty string on any
 * failure: mode personality sync must never break.
 */
export const buildIdentityAboutUser = async (): Promise<string> => {
  if (!(await isMemoryEnabled())) return ''
  try {
    const result = await window.ariaDesktop?.memoryIdentity?.()
    if (!result?.ok || !result.data) return ''
    const payload = result.data
    const sections: string[] = []
    const kernel = payload.kernel.trim()
    if (kernel) sections.push(compact(kernel, 2_800))
    if (payload.facts.length > 0) {
      sections.push(
        `Hechos estables del usuario:\n${payload.facts
          .map((fact) => `- [${fact.category}] ${fact.keyName}: ${fact.factValue}`)
          .join('\n')}`,
      )
    }
    if (payload.commitments.length > 0) {
      sections.push(
        `Compromisos activos:\n${payload.commitments
          .map((commitment) => `- (${commitment.timestamp.slice(0, 10)}) ${compact(commitment.summary, 200)}`)
          .join('\n')}`,
      )
    }
    // B1: slice SUBE a 5_000 para que el kernel de ~3.9k entre con hechos y
    // compromisos; la normalizacion del puente no trunca (verificado). En
    // modo API key no se aplica este path (no hay POST de personalizacion).
    return sections.join('\n\n').slice(0, 5_000)
  } catch {
    return ''
  }
}
