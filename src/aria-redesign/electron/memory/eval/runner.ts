import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../db'
import type { SqliteDb } from '../db'
import { createDefaultEmbedder } from '../embeddings'
import type { EmbeddingEngine } from '../embeddings'
import { HybridRetriever } from '../retrieval'
import { MemoryTools } from '../tools'
import { generateDataset } from './dataset'
import type { Dataset, DatasetOptions, EpisodicCase, ProfileCase } from './dataset'
import { forensicFidelity, hitAtK, meanReciprocalRank, top1Accuracy } from './metrics'
import { buildJudgePrompt, parseJudgeAnswer } from './judge'
import type { JudgeClient } from './judge'

export interface ClassReport {
  cases: number
  top1: number
  hitAt5: number
  mrr: number
}

export interface SystemReport {
  temporal_horizon: ClassReport
  causal_contradiction: ClassReport
  needle_haystack: ClassReport
  abstract_profile: ClassReport
}

export interface MembenchReport {
  seed: number
  paraphrase: boolean
  coverageAlpha: number
  totalCases: number
  embedder: string
  generatedAt: string
  notes: string
  forensicFfr: { cases: number; mean: number; minimum: number }
  latencyMs: Record<string, { mean: number; p50: number; p95: number }>
  judge: { enabled: boolean; cases: number; tcAcc: number }
  systems: {
    lexical: SystemReport
    vector: SystemReport
    hybrid: SystemReport
    hybridAdaptive: SystemReport
    noCausal: SystemReport
  }
}

type RetrievalSystem = 'lexical' | 'vector' | 'hybrid' | 'hybridAdaptive' | 'noCausal'

const rankOf = (ids: string[], targetId: string): number | null => {
  const index = ids.indexOf(targetId)
  return index === -1 ? null : index + 1
}

const summarize = (ranks: Array<number | null>): ClassReport => ({
  cases: ranks.length,
  top1: top1Accuracy(ranks),
  hitAt5: hitAtK(ranks, 5),
  mrr: meanReciprocalRank(ranks),
})

interface Populated {
  db: SqliteDb
  embedder: EmbeddingEngine
  retriever: HybridRetriever
  tools: MemoryTools
  episodicTargets: Map<string, string>
  needleTargets: Map<string, string>
  profileTargets: Map<string, string>
}

async function populate(dataset: Dataset, embedder: EmbeddingEngine): Promise<Populated> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-membench-'))
  const db = openDatabase({ path: path.join(dir, 'aria.db') })
  const retriever = new HybridRetriever(db, embedder)
  const tools = new MemoryTools(db, embedder, retriever)
  const episodicTargets = new Map<string, string>()
  const needleTargets = new Map<string, string>()
  const profileTargets = new Map<string, string>()

  for (const testCase of dataset.cases) {
    if (testCase.kind === 'temporal_horizon' || testCase.kind === 'causal_contradiction') {
      const episodic = testCase as EpisodicCase
      const old = await tools.logEpisodicMemory({
        scope: 'workspace',
        projectId: 'membench',
        category: 'decision',
        summary: episodic.oldSummary,
      })
      const fresh = await tools.logEpisodicMemory({
        scope: 'workspace',
        projectId: 'membench',
        category: 'decision',
        summary: episodic.newSummary,
        rationale: 'Supersedes the previous decision in the benchmark',
        supersedesId: old.id,
      })
      episodicTargets.set(episodic.newSummary, fresh.id)
    } else if (testCase.kind === 'needle_haystack') {
      for (let filler = 0; filler < testCase.fillerCount; filler += 1) {
        tools.logForensicArtifact({
          eventType: 'raw_log',
          sessionId: 'membench',
          payload: `filler log line ${filler} for session membench with routine output text and no signal`,
        })
      }
      const needle = tools.logForensicArtifact({
        eventType: 'raw_log',
        sessionId: 'membench',
        payload: `critical event ${testCase.token} captured at pool.acquire during deploy`,
      })
      needleTargets.set(testCase.token, needle.id)
    } else {
      const profileCase = testCase as ProfileCase
      tools.updateUserPreference({
        category: 'benchmark',
        keyName: profileCase.keyName,
        factValue: profileCase.factValue,
      })
      profileTargets.set(profileCase.keyName, profileCase.factValue)
    }
  }

  return { db, embedder, retriever, tools, episodicTargets, needleTargets, profileTargets }
}

async function episodicIds(
  system: RetrievalSystem,
  query: string,
  populated: Populated,
  coverageAlpha?: number,
): Promise<string[]> {
  if (system === 'lexical') {
    return populated.retriever.lexicalSearch(query, { projectId: 'membench' }, 5).map((row) => row.id)
  }
  if (system === 'noCausal') {
    const vector = await populated.embedder.embed(query)
    const lexicalIds = populated.retriever
      .lexicalSearch(query, { projectId: 'membench', includeInactive: true }, 5)
      .map((row) => row.id)
    const vectorIds = populated.retriever
      .vectorSearch(vector, { projectId: 'membench', includeInactive: true }, 5)
      .map((hit) => hit.row.id)
    const scores = new Map<string, number>()
    for (const [index, id] of lexicalIds.entries()) scores.set(id, 1 / (60 + index + 1))
    for (const [index, id] of vectorIds.entries()) scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + index + 1))
    return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  }
  if (system === 'vector') {
    const vector = await populated.embedder.embed(query)
    return populated.retriever.vectorSearch(vector, { projectId: 'membench' }, 5).map((hit) => hit.row.id)
  }
  const results = await populated.retriever.search(query, {
    projectId: 'membench',
    limit: 5,
    adaptive: system === 'hybridAdaptive',
    coverageAlpha: system === 'hybridAdaptive' ? coverageAlpha : undefined,
  })
  return results.map((memory) => memory.id)
}

/**
 * Retrieval-layer benchmark over a seeded DS-Mem500-style dataset.
 * - Episodic classes (temporal horizon, causal contradiction): ground truth is
 *   the superseding (active) memory; measured per retrieval system.
 * - Needle (forensic FTS) and profile (core facts) classes are deterministic
 *   stores; measured once and mirrored into every system report.
 */
export async function runMembench(
  seed = 1337,
  options: DatasetOptions & { coverageAlpha?: number; judge?: JudgeClient } = {},
): Promise<MembenchReport> {
  const judgeClient = options.judge ?? null
  const dataset: Dataset = generateDataset(seed, { temporal: 150, causal: 150, needle: 100, profile: 100 }, options)
  const embedder = await createDefaultEmbedder(true)
  const populated = await populate(dataset, embedder)

  const episodicRanks: Record<RetrievalSystem, { temporal_horizon: Array<number | null>; causal_contradiction: Array<number | null> }> = {
    lexical: { temporal_horizon: [], causal_contradiction: [] },
    vector: { temporal_horizon: [], causal_contradiction: [] },
    hybrid: { temporal_horizon: [], causal_contradiction: [] },
    hybridAdaptive: { temporal_horizon: [], causal_contradiction: [] },
    noCausal: { temporal_horizon: [], causal_contradiction: [] },
  }
  const latencies: Record<RetrievalSystem, number[]> = {
    lexical: [],
    vector: [],
    hybrid: [],
    hybridAdaptive: [],
    noCausal: [],
  }
  const judgeRanks: Array<number | null> = []
  const needleRanks: Array<number | null> = []
  const needleFidelities: number[] = []
  const profileRanks: Array<number | null> = []

  for (const testCase of dataset.cases) {
    if (testCase.kind === 'temporal_horizon' || testCase.kind === 'causal_contradiction') {
      const episodic = testCase as EpisodicCase
      const targetId = populated.episodicTargets.get(episodic.newSummary) as string
      for (const system of ['lexical', 'vector', 'hybrid', 'hybridAdaptive', 'noCausal'] as const) {
        const startedAt = Date.now()
        const ids = await episodicIds(system, episodic.query, populated, options.coverageAlpha)
        latencies[system].push(Date.now() - startedAt)
        episodicRanks[system][testCase.kind].push(rankOf(ids, targetId))
      }
      if (judgeClient) {
        const candidateIds = (await episodicIds('hybrid', episodic.query, populated, options.coverageAlpha)).slice(0, 2)
        const candidates = candidateIds.map((id) => ({
          id,
          summary: (populated.db.prepare('SELECT summary FROM episodic_memory WHERE id = ?').get(id) as { summary: string }).summary,
        }))
        const answer = await judgeClient.complete(buildJudgePrompt(episodic.query, candidates))
        const judgedId = parseJudgeAnswer(answer, candidates)
        judgeRanks.push(judgedId ? rankOf(candidates.map((candidate) => candidate.id), judgedId) : null)
      }
    } else if (testCase.kind === 'needle_haystack') {
      const targetId = populated.needleTargets.get(testCase.token) as string
      const groundTruth = `critical event ${testCase.token} captured at pool.acquire during deploy`
      const hit = populated.tools.searchForensicStore({ query: testCase.token, maxChars: 500 })
      needleRanks.push(rankOf(hit.results.map((result) => result.id), targetId))
      const recovered = hit.results.find((result) => result.id === targetId)
      needleFidelities.push(forensicFidelity(recovered ? recovered.content : '', groundTruth))
    } else {
      const profileCase = testCase as ProfileCase
      const expected = populated.profileTargets.get(profileCase.keyName)
      const row = populated.db
        .prepare('SELECT fact_value FROM user_core_profile WHERE key_name = ?')
        .get(profileCase.keyName) as { fact_value: string } | undefined
      profileRanks.push(row && expected && row.fact_value === expected ? 1 : null)
    }
  }

  const latencyStats = (system: RetrievalSystem): { mean: number; p50: number; p95: number } => {
    const values = [...latencies[system]].sort((a, b) => a - b)
    if (values.length === 0) return { mean: 0, p50: 0, p95: 0 }
    const mean = values.reduce((acc, value) => acc + value, 0) / values.length
    const at = (fraction: number): number =>
      values[Math.min(values.length - 1, Math.ceil(fraction * values.length) - 1)] as number
    return { mean, p50: at(0.5), p95: at(0.95) }
  }

  const build = (system: RetrievalSystem): SystemReport => ({
    temporal_horizon: summarize(episodicRanks[system].temporal_horizon),
    causal_contradiction: summarize(episodicRanks[system].causal_contradiction),
    needle_haystack: summarize(needleRanks),
    abstract_profile: summarize(profileRanks),
  })

  const report: MembenchReport = {
    seed,
    paraphrase: options.paraphrase === true,
    coverageAlpha: options.coverageAlpha ?? 1,
    totalCases: dataset.cases.length,
    embedder: embedder.modelId,
    generatedAt: new Date().toISOString(),
    notes:
      'Retrieval-layer evaluation. Episodic ground truth = superseding active memory. ' +
      'Forensic and profile classes are deterministic stores mirrored across systems. ' +
      'k=5, RRF k=60. forensicFfr = mean Forensic Fidelity Rate (1 - normalized Levenshtein) ' +
      'of recovered L3 payloads vs ground truth.',
    forensicFfr: {
      cases: needleFidelities.length,
      mean: needleFidelities.reduce<number>((acc, value) => acc + value, 0) / Math.max(1, needleFidelities.length),
      minimum: needleFidelities.length > 0 ? Math.min(...needleFidelities) : 0,
    },
    latencyMs: {
      lexical: latencyStats('lexical'),
      vector: latencyStats('vector'),
      hybrid: latencyStats('hybrid'),
      hybridAdaptive: latencyStats('hybridAdaptive'),
      noCausal: latencyStats('noCausal'),
    },
    judge: {
      enabled: judgeClient !== null,
      cases: judgeRanks.length,
      tcAcc:
        judgeRanks.length > 0 ? judgeRanks.filter((rank) => rank === 1).length / judgeRanks.length : 0,
    },
    systems: {
      lexical: build('lexical'),
      vector: build('vector'),
      hybrid: build('hybrid'),
      hybridAdaptive: build('hybridAdaptive'),
      noCausal: build('noCausal'),
    },
  }

  populated.db.close()
  return report
}
