import type { MemoryContextPayload } from './runtimeBridge'

const MEMORY_BLOCK_CHAR_LIMIT = 5_600
const MEMORY_SUMMARY_LIMIT = 300
const MEMORY_KERNEL_LIMIT = 4_400

const compact = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)}…`

const buildMemoryBlock = (payload: MemoryContextPayload): string => {
  const sections: string[] = []
  const kernel = payload.kernel.trim()
  if (kernel) {
    sections.push(`# Identity (KIVA)\n${compact(kernel, MEMORY_KERNEL_LIMIT)}`)
  }
  sections.push(`# Current date\n${new Date().toISOString()}`)
  if (payload.facts.length > 0) {
    sections.push(
      `# Permanent facts about the user\n${payload.facts
        .map((fact) => `- [${fact.category}] ${fact.keyName}: ${fact.factValue}`)
        .join('\n')}`,
    )
  }
  if (payload.memories.length > 0) {
    sections.push(
      `# Retrieved memories (hybrid search)\n${payload.memories
        .map((memory, index) =>
          `- [M${index + 1}] (${memory.timestamp.slice(0, 10)} ${memory.category}) ${compact(memory.summary, MEMORY_SUMMARY_LIMIT)}`,
        )
        .join('\n')}`,
    )
  }
  return sections.join('\n\n').slice(0, MEMORY_BLOCK_CHAR_LIMIT)
}

const isMemoryEnabled = async (): Promise<boolean> => {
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
 */
export const buildMemoryInstructions = async (
  userPrompt: string,
  baseInstructions?: string,
): Promise<string | undefined> => {
  if (!(await isMemoryEnabled())) return baseInstructions
  try {
    const result = await window.ariaDesktop?.memoryContext?.({ query: userPrompt, limit: 5 })
    if (!result?.ok || !result.data) return baseInstructions
    const block = buildMemoryBlock(result.data)
    if (!block.trim()) return baseInstructions
    // Identity first: a persona claimed after the mode profile loses the
    // conflict and the model answers as the generic assistant.
    return baseInstructions ? `${block}\n\n${baseInstructions}` : block
  } catch {
    return baseInstructions
  }
}

/** Fire-and-forget episodic consolidation after a completed turn. */
export const consolidateTurn = async (prompt: string, reply: string): Promise<void> => {
  if (!(await isMemoryEnabled())) return
  try {
    await window.ariaDesktop?.memoryConsolidate?.({ prompt, reply })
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
