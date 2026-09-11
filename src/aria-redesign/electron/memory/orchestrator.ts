import { encode } from 'gpt-tokenizer/encoding/o200k_base'
import type { SqliteDb } from './db'
import type { EpisodicCategory } from './tools'
import type { HybridRetriever, MemoryScope, ScoredMemory } from './retrieval'
import type { MemoryTools } from './tools'
import { loadIdentityKernel } from './identity'

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCallRequest {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ChatMessage {
  role: ChatRole
  content: string
  tool_calls?: ToolCallRequest[]
  tool_call_id?: string
}

export interface ChatClient {
  chat(messages: ChatMessage[]): Promise<{ message: ChatMessage }>
}

export interface TokenBudgets {
  system: number
  retrieval: number
  history: number
}

/** Quotas for a 32k window (PIPELINE_IMPLEMENTATION.md); >=4k left for generation. */
export const DEFAULT_TOKEN_BUDGETS: TokenBudgets = {
  system: 2_000,
  retrieval: 4_000,
  history: 22_000,
}

export const MAX_TOOL_ITERATIONS = 8
const TOOL_PRUNE_THRESHOLD_TOKENS = 900
const PROFILE_FACT_LIMIT = 24
const OPEN_COMMITMENT_LIMIT = 5

export class ToolLoopError extends Error {
  constructor(iterations: number) {
    super(`Tool call loop exceeded the maximum of ${String(iterations)} iterations`)
    this.name = 'ToolLoopError'
  }
}

export function countTokens(text: string): number {
  return encode(text).length
}

/**
 * L0 pruning: replace oversized historical tool outputs with a forensic
 * reference (full content spilled to the immutable L3 store), then drop the
 * oldest turns until the window fits the budget. The trailing user message
 * is never dropped.
 */
export function pruneHistory(
  history: ChatMessage[],
  budgetTokens: number,
  spill: (content: string) => string,
): ChatMessage[] {
  const pruned = history.map((message, index) => {
    const isOld = index < history.length - 2
    if (isOld && message.role === 'tool' && countTokens(message.content) > TOOL_PRUNE_THRESHOLD_TOKENS) {
      const forensicId = spill(message.content)
      return { ...message, content: `[tool output pruned; forensic ref: ${forensicId}]` }
    }
    return message
  })
  const totalTokens = (messages: ChatMessage[]): number =>
    messages.reduce((sum, message) => sum + countTokens(message.content), 0)
  const fitted = [...pruned]
  while (fitted.length > 1 && totalTokens(fitted) > budgetTokens) fitted.shift()
  return fitted
}

export interface ConsolidationCandidate {
  category: EpisodicCategory
  summary: string
  rationale: string
}

function firstSentences(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const sentences = flat.split(/(?<=[.!?])\s+/)
  let out = ''
  for (const sentence of sentences) {
    if (out.length + sentence.length > maxChars) break
    out = out.length === 0 ? sentence : `${out} ${sentence}`
  }
  return out.length > 0 ? out : flat.slice(0, maxChars)
}

/**
 * Heuristic offline consolidation: classifies a turn into an episodic
 * candidate without an LLM. Used as the fallback when no consolidation
 * model is configured.
 */
export function heuristicConsolidationCandidate(userPrompt: string, assistantReply: string): ConsolidationCandidate | null {
  const combined = `${userPrompt}\n${assistantReply}`.trim()
  if (combined.length < 120) return null
  const lower = combined.toLowerCase()
  if (/(recu[eé]rdame|no olvides|mañana|pasado mañana|deadline|entrega el|compromiso)/.test(lower)) {
    return { category: 'commitment', summary: firstSentences(combined, 240), rationale: 'Commitment language detected in the turn' }
  }
  if (/(decisión|decidimos|vamos a usar|elegimos|we will use|migrat|reemplaza a)/.test(lower)) {
    return { category: 'decision', summary: firstSentences(combined, 240), rationale: 'Decision language detected in the turn' }
  }
  if (combined.includes('```')) {
    return { category: 'code_snippet', summary: firstSentences(combined, 240), rationale: 'Code artifact produced in the turn' }
  }
  return null
}

export interface TurnContext {
  sessionId: string
  scope?: MemoryScope
  projectId?: string | null
}

export interface TurnResult {
  reply: string
  toolCallCount: number
  memories: ScoredMemory[]
}

export interface TurnOrchestratorOptions {
  db: SqliteDb
  retriever: HybridRetriever
  tools: MemoryTools
  identityPath?: string
  budgets?: Partial<TokenBudgets>
}

interface ProfileFactRow {
  category: string
  key_name: string
  fact_value: string
  confidence: number
}

interface CommitmentRow {
  id: string
  timestamp: string
  summary: string
}

function formatMemory(memory: ScoredMemory, index: number): string {
  const meta = `${memory.timestamp.slice(0, 10)} ${memory.scope}${memory.projectId ? `/${memory.projectId}` : ''} ${memory.category}`
  const rationale = memory.rationale ? ` — ${memory.rationale}` : ''
  return `[M${String(index + 1)} id=${memory.id}] (${meta}) ${memory.summary}${rationale}`
}

export class TurnOrchestrator {
  private readonly db: SqliteDb
  private readonly retriever: HybridRetriever
  readonly tools: MemoryTools
  private readonly identityPath?: string
  private readonly budgets: TokenBudgets

  constructor(options: TurnOrchestratorOptions) {
    this.db = options.db
    this.retriever = options.retriever
    this.tools = options.tools
    this.identityPath = options.identityPath
    this.budgets = { ...DEFAULT_TOKEN_BUDGETS, ...options.budgets }
  }

  private memoryBlock(memories: ScoredMemory[]): string {
    const lines = memories.map((memory, index) => formatMemory(memory, index))
    let block = lines.join('\n')
    while (lines.length > 1 && countTokens(block) > this.budgets.retrieval) {
      lines.pop()
      block = lines.join('\n')
    }
    return block
  }

  async buildSystemPrompt(memories: ScoredMemory[]): Promise<string> {
    const sections: string[] = []
    sections.push(`# Identity\n${loadIdentityKernel(this.identityPath)}`)
    sections.push(`# Current date\n${new Date().toISOString()}`)
    const facts = this.db
      .prepare(
        'SELECT category, key_name, fact_value, confidence FROM user_core_profile ORDER BY updated_at DESC LIMIT ?',
      )
      .all(PROFILE_FACT_LIMIT) as ProfileFactRow[]
    if (facts.length > 0) {
      const rendered = facts
        .map((fact) => `- [${fact.category}] ${fact.key_name}: ${fact.fact_value} (confidence ${String(fact.confidence)})`)
        .join('\n')
      sections.push(`# Permanent facts about the user\n${rendered}`)
    }
    const commitments = this.db
      .prepare(
        `SELECT id, timestamp, summary FROM episodic_memory
         WHERE category = 'commitment' AND status = 'active'
         ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(OPEN_COMMITMENT_LIMIT) as CommitmentRow[]
    if (commitments.length > 0) {
      const rendered = commitments.map((row) => `- (${row.timestamp.slice(0, 10)}) ${row.summary}`).join('\n')
      sections.push(`# Open commitments\n${rendered}`)
    }
    if (memories.length > 0) {
      sections.push(`# Retrieved memories (hybrid RRF)\n${this.memoryBlock(memories)}`)
    }
    return sections.join('\n\n')
  }

  async runTurn(
    client: ChatClient,
    userPrompt: string,
    history: ChatMessage[],
    ctx: TurnContext,
  ): Promise<TurnResult> {
    const memories = await this.retriever.search(userPrompt, {
      scope: ctx.scope,
      projectId: ctx.projectId ?? null,
      limit: 5,
    })
    const system = await this.buildSystemPrompt(memories)
    const fitted = pruneHistory(history, this.budgets.history, (content) => {
      const artifact = this.tools.logForensicArtifact({
        eventType: 'raw_log',
        scope: ctx.scope ?? 'workspace',
        sessionId: ctx.sessionId,
        projectId: ctx.projectId ?? null,
        payload: content,
      })
      return `forensic:${artifact.id}`
    })
    const messages: ChatMessage[] = [{ role: 'system', content: system }, ...fitted, { role: 'user', content: userPrompt }]
    let toolCallCount = 0
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
      const completion = await client.chat(messages)
      const message = completion.message
      messages.push(message)
      if (!message.tool_calls || message.tool_calls.length === 0) {
        return { reply: message.content, toolCallCount, memories }
      }
      for (const call of message.tool_calls) {
        toolCallCount += 1
        let resultJson: string
        try {
          resultJson = JSON.stringify(await this.tools.execute(call.function.name, call.function.arguments))
        } catch (error) {
          resultJson = JSON.stringify({ error: error instanceof Error ? error.message : String(error) })
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: resultJson })
      }
    }
    throw new ToolLoopError(MAX_TOOL_ITERATIONS)
  }
}
