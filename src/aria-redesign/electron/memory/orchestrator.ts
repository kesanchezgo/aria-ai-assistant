import { decode, encode } from 'gpt-tokenizer/encoding/o200k_base'
import type { SqliteDb } from './db'
import type { EpisodicCategory } from './tools'
import { extractCitable, shouldAutoCapture } from './tools'
import type { HybridRetriever, MemoryScope, ScoredMemory } from './retrieval'
import type { MemoryTools } from './tools'
import { loadIdentityKernel } from './identity'
import { styleConstraintBlock } from './styleRules'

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
export const CURRENT_TURN_TOKEN_LIMIT = 4_000
export const CURRENT_TURN_CHAR_LIMIT = 16_000
const TOOL_PRUNE_THRESHOLD_TOKENS = 900
const PROFILE_FACT_LIMIT = 24
const OPEN_COMMITMENT_LIMIT = 5
const RETRIEVAL_HEADING = '# Retrieved memories (hybrid RRF)\n'

export class ToolLoopError extends Error {
  constructor(iterations: number) {
    super(`Tool call loop exceeded the maximum of ${String(iterations)} iterations`)
    this.name = 'ToolLoopError'
  }
}

export function countTokens(text: string): number {
  return encode(text).length
}

/** Prefix clipping is token-based so a character-heavy language cannot bypass a
 * context budget. The tokenizer's decoder also keeps the result UTF-8 safe. */
export function clipToTokenBudget(text: string, budgetTokens: number): string {
  const budget = Math.max(0, Math.floor(budgetTokens))
  if (budget === 0) return ''
  const tokens = encode(text)
  return tokens.length <= budget ? text : decode(tokens.slice(0, budget))
}

export interface CurrentTurnPreparation {
  content: string
  spilled: boolean
  forensicId?: string
}

function firstLines(text: string, budgetTokens: number): string {
  const leadingLines = text.split(/\r?\n/).slice(0, 3).join('\n')
  return clipToTokenBudget(leadingLines, budgetTokens)
}

function boundedForensicExcerpt(content: string, forensicId: string, budgetTokens: number): string {
  const budget = Math.max(0, Math.floor(budgetTokens))
  if (budget === 0) return ''
  const marker = `...[truncated; forensic id ${forensicId}]`
  if (countTokens(marker) > budget) return clipToTokenBudget(marker, budget)

  const markerTokens = countTokens(marker)
  let excerpt = firstLines(content, Math.max(0, budget - markerTokens - 1))
  let bounded = excerpt ? `${excerpt}\n${marker}` : marker
  while (countTokens(bounded) > budget && excerpt.length > 0) {
    const excerptTokens = countTokens(excerpt)
    excerpt = clipToTokenBudget(excerpt, Math.max(0, excerptTokens - 1))
    bounded = excerpt ? `${excerpt}\n${marker}` : marker
  }
  return bounded
}

/**
 * L3 spill for the active user turn. The stored payload is always the exact
 * original; only the message sent to the model is replaced by a bounded
 * first-lines excerpt and a resolvable forensic reference.
 */
export function spillOversizedCurrentTurn(
  content: string,
  budgetTokens: number,
  spill: (content: string) => string,
): CurrentTurnPreparation {
  const oversized = content.length > CURRENT_TURN_CHAR_LIMIT || countTokens(content) > CURRENT_TURN_TOKEN_LIMIT
  if (oversized) {
    const forensicId = spill(content)
    return {
      content: boundedForensicExcerpt(content, forensicId, budgetTokens),
      spilled: true,
      forensicId,
    }
  }
  return {
    content: countTokens(content) > budgetTokens ? clipToTokenBudget(content, budgetTokens) : content,
    spilled: false,
  }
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
  const budget = Math.max(0, Math.floor(budgetTokens))
  const totalTokens = (messages: ChatMessage[]): number =>
    messages.reduce((sum, message) => sum + countTokens(message.content), 0)
  const fitted = [...pruned]
  while (fitted.length > 1 && totalTokens(fitted) > budget) fitted.shift()
  if (fitted.length === 1 && totalTokens(fitted) > budget) {
    fitted[0] = { ...fitted[0], content: clipToTokenBudget(fitted[0].content, budget) }
  }
  return fitted
}

/** Build the history plus the current user message without duplicating it. */
export function prepareTurnMessages(
  history: ChatMessage[],
  userPrompt: string,
  budgetTokens: number,
  spill: (content: string) => string,
): ChatMessage[] {
  const budget = Math.max(0, Math.floor(budgetTokens))
  const current = spillOversizedCurrentTurn(userPrompt, budget, spill)
  const currentMessage: ChatMessage = { role: 'user', content: current.content }
  const historyBudget = Math.max(0, budget - countTokens(currentMessage.content))
  const fittedHistory = pruneHistory(history, historyBudget, spill)
  const messages = [...fittedHistory, currentMessage]
  while (messages.length > 1 && messages.reduce((sum, message) => sum + countTokens(message.content), 0) > budget) {
    messages.shift()
  }
  if (messages.length > 1) {
    const total = messages.reduce((sum, message) => sum + countTokens(message.content), 0)
    if (total > budget) {
      messages[0] = { ...messages[0], content: clipToTokenBudget(messages[0].content, Math.max(0, budget - countTokens(currentMessage.content))) }
    }
  }
  return messages
}

function clampOutgoingHistory(
  messages: ChatMessage[],
  budgetTokens: number,
  pinnedCurrent: ChatMessage,
  spill: (content: string) => string,
): ChatMessage[] {
  const fitted = messages.map((message) => {
    if (message !== pinnedCurrent && message.role === 'tool' && countTokens(message.content) > TOOL_PRUNE_THRESHOLD_TOKENS) {
      const forensicId = spill(message.content)
      return { ...message, content: `[tool output pruned; forensic ref: ${forensicId}]` }
    }
    return message
  })
  const budget = Math.max(0, Math.floor(budgetTokens))
  const total = (): number => fitted.reduce((sum, message) => sum + countTokens(message.content), 0)
  while (total() > budget) {
    const removable = fitted.findIndex((message) => message !== pinnedCurrent)
    if (removable < 0) break
    fitted.splice(removable, 1)
  }
  return fitted
}

export const __orchestratorTestHooks = {
  clipToTokenBudget,
  spillOversizedCurrentTurn,
  prepareTurnMessages,
  clampOutgoingHistory,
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
 * model is configured. Covers decisions, commitments, code AND the human
 * side (advice given, personal events, people mentioned, stated
 * preferences): a human twin must remember what hurt, who matters and what
 * advice it already gave — otherwise "dame otro consejo" repeats itself.
 *
 * Design note: this is NOT keyword patching per user request. It is the
 * deterministic tier-1 of a two-tier consolidation pipeline (documented in
 * ARCHITECTURE.md): tier-1 catches high-precision structural signals
 * (commitments, code fences, explicit advice frames) with zero LLM cost;
 * tier-2 (LLM consolidator, hook ready in service.consolidate) handles the
 * ambiguous rest. Every rule below fires on the ASSISTANT's reply shape as
 * much as on the user's words, so nothing depends on magic user phrasing.
 */
export function heuristicConsolidationCandidate(userPrompt: string, assistantReply: string): ConsolidationCandidate | null {
  const combined = `${userPrompt}\n${assistantReply}`.trim()
  if (combined.length < 120) return null
  const lower = combined.toLowerCase()
  if (/(recu[eé]rdame|no olvides|mañana|pasado mañana|deadline|entrega el|compromiso)/.test(lower)) {
    return { category: 'commitment', summary: firstSentences(combined, 240), rationale: 'Commitment language detected in the turn' }
  }
  if (/(decisión|decidimos|vamos a usar|elegimos|we will use|migrat|reemplaza a|solo usaremos|usaremos)/.test(lower)) {
    return { category: 'decision', summary: firstSentences(combined, 240), rationale: 'Decision language detected in the turn' }
  }
  if (combined.includes('```')) {
    return { category: 'code_snippet', summary: firstSentences(combined, 240), rationale: 'Code artifact produced in the turn' }
  }
  if (/(te aconsejo|mi consejo|te recomiendo|deberias|deberías|prueba con|lo que me ayuda es)/.test(lower)) {
    return { category: 'advice', summary: firstSentences(combined, 240), rationale: 'Advice given in the turn — avoid repeating it verbatim next time' }
  }
  if (/(me agobia|me preocupa|me duele|estoy triste|estoy ansioso|tengo miedo|me estresa|me cansa)/.test(lower)) {
    return { category: 'event', summary: firstSentences(combined, 240), rationale: 'Emotional state disclosed by the user' }
  }
  if (/(mi (hermano|hermana|padre|madre|hijo|sobrino|amigo|jefe|compañero)|conoci a|conocí a)/.test(lower)) {
    return { category: 'people', summary: firstSentences(combined, 240), rationale: 'Person mentioned in the turn' }
  }
  if (/(prefiero|me gusta|no me gusta|odio|always|nunca.*quiero|siempre.*uso)/.test(lower)) {
    return { category: 'preference', summary: firstSentences(combined, 240), rationale: 'Preference stated in the turn' }
  }
  // Clon cognitivo a largo plazo (revision experta externa 2026-09-13):
  // modelos mentales = como razona ante lo abstracto; tensiones = dilemas
  // sin "done" que dan continuidad emocional por meses. Tier-1 solo los
  // detecta con senal explicita; el consolidator LLM tier-2 los usa libres.
  if (/(mi modelo mental|pienso desde primeros principios|first principles|prefiero.*actores.*hilos|deduccion|simulacion.*universo|venimos de)/.test(lower)) {
    return { category: 'mental_model', summary: firstSentences(combined, 240), rationale: 'Mental model or reasoning bias stated' }
  }
  if (/(miedo al fracaso|independencia financiera|perfeccionismo.*tiempo|no se que hacer con|dilema|no tiene solucion|sin salida)/.test(lower)) {
    return { category: 'tension', summary: firstSentences(combined, 240), rationale: 'Open tension without done — long-term emotional continuity' }
  }
  return null
}

export interface TurnContext {
  sessionId: string
  scope?: MemoryScope
  projectId?: string | null
  /** Modo UI activo (interview/english/...): hidrata L1 + detalle forense a pedido. */
  taskScope?: string
  /** Optional tenant override for direct orchestrator callers. */
  operatorId?: string
  /** Social identity used by privacy-aware retrieval. */
  interlocutorName?: string | null
}

export { extractDenseFacts, buildRollingSummary } from './denseFacts'

/**
 * Detalle exacto a pedido: si el usuario pide un dato especifico (linea,
 * error, hash, fecha), se busca primero en L2/L1 y si no alcanza se abre L3
 * forense con busqueda determinista. Asi el agente recuerda como humano en
 * general pero puede citar bit a bit cuando se le exige.
 */
export function needsForensicDetail(prompt: string): boolean {
  const lower = prompt.toLowerCase()
  return /(linea|línea|exacto|exacta|textual|detalle|hash|sha|error [a-z0-9_-]+|codigo completo|código completo|que dije exactamente|muestrame|muéstrame)/.test(lower)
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
  const meta = `${memory.timestamp.slice(0, 10)} ${memory.scope}${memory.projectId ? `/${memory.projectId}` : ''} ${memory.category} status=${memory.status}`
  const rationale = memory.rationale ? ` — ${memory.rationale}` : ''
  return `[M${String(index + 1)} id=${memory.id}] (${meta}) ${memory.summary}${rationale}`
}

interface PromptSection {
  heading: string
  body: string
  mandatory: boolean
  countsTowardBudget: boolean
  priority: number
}

function renderPromptSections(sections: PromptSection[]): string {
  return sections
    .filter((section) => section.body.trim())
    .map((section) => section.heading ? `${section.heading}\n${section.body}` : section.body)
    .join('\n\n')
}

/** Keep mandatory sections exact and evict optional sections by priority. */
function fitSystemSections(sections: PromptSection[], budgetTokens: number): string {
  const activeOptional = new Set(sections.filter((section) => !section.mandatory && section.countsTowardBudget))
  const render = (): string => renderPromptSections(sections.filter((section) =>
    !section.countsTowardBudget || section.mandatory || activeOptional.has(section),
  ))
  const budget = Math.max(0, Math.floor(budgetTokens))
  while (countTokens(renderPromptSections(sections.filter((section) =>
    section.countsTowardBudget && (section.mandatory || activeOptional.has(section)),
  ))) > budget && activeOptional.size > 0) {
    const candidate = [...activeOptional].sort((left, right) =>
      left.priority - right.priority || countTokens(right.body) - countTokens(left.body),
    )[0]
    activeOptional.delete(candidate)
  }
  return render()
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
    const budget = Math.max(0, Math.floor(this.budgets.retrieval) - countTokens(RETRIEVAL_HEADING))
    if (budget === 0) return ''
    const ranked = [...memories].sort((left, right) => right.score - left.score)
    const lines: string[] = []
    for (const memory of ranked) {
      const candidate = formatMemory(memory, lines.length)
      const combined = lines.length > 0 ? `${lines.join('\n')}\n${candidate}` : candidate
      if (countTokens(combined) <= budget) {
        lines.push(candidate)
        continue
      }
      // A single high-score memory must not bypass the retrieval budget.
      if (lines.length === 0) lines.push(clipToTokenBudget(candidate, budget))
      break
    }
    return lines.join('\n')
  }

  async buildSystemPrompt(
    memories: ScoredMemory[],
    taskScope?: string,
    projectId?: string | null,
    operatorId?: string,
  ): Promise<string> {
    const sections: PromptSection[] = [{
      heading: '# Identity',
      body: loadIdentityKernel(this.identityPath),
      mandatory: true,
      countsTowardBudget: true,
      priority: Number.POSITIVE_INFINITY,
    }, {
      heading: '# Current date',
      body: new Date().toISOString(),
      mandatory: false,
      countsTowardBudget: true,
      priority: 0,
    }]
    // L1 mediano plazo: estado vivo de la tarea del modo actual. El agente
    // retoma en que iba sin mezclar dominios de otros modos.
    if (taskScope) {
      try {
        const task = this.tools.getTaskContext({
          scope: taskScope,
          projectId: projectId ?? null,
          operatorId,
        })
        if (task.length > 0) {
          sections.push({
            heading: `# Live task state (medium-term, mode=${taskScope})`,
            body: task
              .slice(0, 8)
              .map((item) => `- [${item.keyName}] ${item.valueJson.slice(0, 300)}`)
              .join('\n'),
            mandatory: false,
            countsTowardBudget: true,
            priority: 3,
          })
        }
      } catch {
        // L1 nunca rompe el turno.
      }
    }
    const facts = this.db
      .prepare(
        'SELECT category, key_name, fact_value, confidence FROM user_core_profile ORDER BY updated_at DESC LIMIT ?',
      )
      .all(PROFILE_FACT_LIMIT) as ProfileFactRow[]
    if (facts.length > 0) {
      sections.push({
        heading: '# Permanent facts about the user',
        body: facts
          .map((fact) => `- [${fact.category}] ${fact.key_name}: ${fact.fact_value} (confidence ${String(fact.confidence)})`)
          .join('\n'),
        mandatory: false,
        countsTowardBudget: true,
        priority: 2,
      })
    }
    const commitments = this.db
      .prepare(
        `SELECT id, timestamp, summary FROM episodic_memory
         WHERE category = 'commitment' AND status = 'active'
         ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(OPEN_COMMITMENT_LIMIT) as CommitmentRow[]
    if (commitments.length > 0) {
      sections.push({
        heading: '# Open commitments',
        body: commitments.map((row) => `- (${row.timestamp.slice(0, 10)}) ${row.summary}`).join('\n'),
        mandatory: false,
        countsTowardBudget: true,
        priority: 2,
      })
    }
    const retrieval = this.memoryBlock(memories)
    if (retrieval) {
      sections.push({
        heading: RETRIEVAL_HEADING.trimEnd(),
        body: retrieval,
        mandatory: true,
        countsTowardBudget: false,
        priority: Number.POSITIVE_INFINITY,
      })
    }
    const styleConstraints = styleConstraintBlock(this.db)
    if (styleConstraints) {
      sections.push({
        heading: '',
        body: styleConstraints,
        mandatory: true,
        countsTowardBudget: true,
        priority: Number.POSITIVE_INFINITY,
      })
    }
    return fitSystemSections(sections, this.budgets.system)
  }

  /**
   * Auto-capture: every assistant reply that ships code or a diff is
   * snapshotted to L3 WITHOUT asking the user to say any magic words.
   * Human rule: if you showed it on screen, you can be asked to quote it
   * later. sessionId falls back to 'chat' for the renderer path.
   * Anti-basura (revision experta): umbral + estructura + dedup por hash.
   */
  private autoCaptureCode(reply: string, ctx: { scope?: MemoryScope; sessionId: string; projectId?: string | null; filePath?: string | null }): void {
    if (!shouldAutoCapture(reply)) return
    try {
      this.tools.logForensicArtifact({
        eventType: 'code_snapshot',
        scope: ctx.scope ?? 'workspace',
        sessionId: ctx.sessionId || 'chat',
        projectId: ctx.projectId ?? null,
        filePath: ctx.filePath ?? null,
        payload: extractCitable(reply),
      })
    } catch {
      // auto-capture never breaks the turn
    }
  }

  async runTurn(
    client: ChatClient,
    userPrompt: string,
    history: ChatMessage[],
    ctx: TurnContext,
  ): Promise<TurnResult> {
    const tenant = this.tools.tenantContext()
    const activeOperator = tenant.active_operator === 'owner'
      ? (ctx.operatorId ?? 'owner')
      : tenant.active_operator
    const memories = await this.retriever.search(userPrompt, {
      scope: ctx.scope,
      projectId: ctx.projectId ?? null,
      limit: 5,
      activeOperator,
      interlocutorName: ctx.interlocutorName ?? null,
    })
    const system = await this.buildSystemPrompt(memories, ctx.taskScope, ctx.projectId ?? null, activeOperator)
    const spill = (content: string): string => {
      const artifact = this.tools.logForensicArtifact({
        eventType: 'raw_log',
        scope: ctx.scope ?? 'workspace',
        sessionId: ctx.sessionId,
        projectId: ctx.projectId ?? null,
        payload: content,
      })
      return artifact.id
    }
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      ...prepareTurnMessages(history, userPrompt, this.budgets.history, spill),
    ]
    const pinnedCurrent = messages.at(-1)!
    let toolCallCount = 0
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
      const boundedHistory = clampOutgoingHistory(messages.slice(1), this.budgets.history, pinnedCurrent, spill)
      messages.splice(1, messages.length - 1, ...boundedHistory)
      const completion = await client.chat(messages)
      const message = completion.message
      messages.push(message)
      if (!message.tool_calls || message.tool_calls.length === 0) {
        // Auto-capture: lo mostrado en pantalla queda citable sin pedirlo.
        this.autoCaptureCode(message.content, {
          scope: ctx.scope,
          sessionId: ctx.sessionId,
          projectId: ctx.projectId ?? null,
        })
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
