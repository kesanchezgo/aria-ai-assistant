/**
 * DS-Mem500 synthetic dataset generator (docs/BENCHMARK_EVALUATION.md).
 * Deterministic under a seed: same seed, same dataset, reproducible runs.
 * Classes:
 *   1. temporal_horizon    (150) - two versions of a decision, T1 < T2
 *   2. causal_contradiction(150) - a rule replaced by its negation
 *   3. needle_haystack     (100) - exact token inside filler artifacts
 *   4. abstract_profile    (100) - stable user preferences
 */

export type DatasetClass = 'temporal_horizon' | 'causal_contradiction' | 'needle_haystack' | 'abstract_profile'

export interface EpisodicCase {
  kind: 'temporal_horizon' | 'causal_contradiction'
  topic: string
  oldSummary: string
  newSummary: string
  query: string
}

export interface NeedleCase {
  kind: 'needle_haystack'
  token: string
  fillerCount: number
  query: string
}

export interface ProfileCase {
  kind: 'abstract_profile'
  keyName: string
  factValue: string
  query: string
}

export type DatasetCase = EpisodicCase | NeedleCase | ProfileCase

export interface Dataset {
  seed: number
  cases: DatasetCase[]
  counts: Record<DatasetClass, number>
}

/** Mulberry32: tiny, fast, deterministic PRNG. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TOPIC_ADJECTIVES = [
  'session', 'auth', 'payment', 'cache', 'search', 'deploy', 'logging', 'queue',
  'storage', 'media', 'billing', 'sync', 'backup', 'gateway', 'runtime', 'vector',
  'voice', 'overlay', 'encoding', 'sandbox',
]

const TOPIC_NOUNS = [
  'pipeline', 'service', 'layer', 'module', 'strategy', 'handler', 'workflow',
  'scheduler', 'adapter', 'registry',
]

const TECHNOLOGIES = ['Redis', 'Valkey', 'Memcached', 'PostgreSQL', 'SQLite', 'MongoDB', 'Kafka', 'RabbitMQ']
const TOPIC_SECTORS = [
  'alpha', 'bravo', 'delta', 'echo', 'fox', 'golf', 'hotel', 'india', 'juliet',
  'kilo', 'lima', 'mike', 'november', 'oscar', 'papa', 'quebec', 'romeo',
  'sierra', 'tango', 'uniform', 'victor', 'whiskey', 'xray', 'yankee', 'zulu',
  'anchor', 'beacon', 'cipher', 'drift', 'ember',
]

const RULES = [
  'retry failed requests up to three times',
  'never retry failed requests automatically',
  'rotate auth tokens every 24 hours',
  'rotate auth tokens every 12 hours',
  'archive logs after 30 days',
  'archive logs after 7 days',
]

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T
}

export interface DatasetOptions {
  /**
   * Paraphrastic queries: zero lexical overlap with the summaries (synonym
   * substitution, no technology names). This is the experiment where the
   * dense retriever must carry the match and BM25 cannot help.
   */
  paraphrase?: boolean
}

const ADJECTIVE_SYNONYMS: Record<string, string> = {
  session: 'request state',
  auth: 'login',
  payment: 'checkout',
  cache: 'fast store',
  search: 'lookup',
  deploy: 'release',
  logging: 'event records',
  queue: 'message pipe',
  storage: 'persistence',
  media: 'files',
  billing: 'invoicing',
  sync: 'mirroring',
  backup: 'recovery copies',
  gateway: 'entry point',
  runtime: 'execution engine',
  vector: 'embeddings',
  voice: 'speech',
  overlay: 'floating ui',
  encoding: 'codecs',
  sandbox: 'isolation',
}

const NOUN_SYNONYMS: Record<string, string> = {
  pipeline: 'flow',
  service: 'worker',
  layer: 'tier',
  module: 'component',
  strategy: 'approach',
  handler: 'responder',
  workflow: 'process',
  scheduler: 'planner',
  adapter: 'bridge',
  registry: 'directory',
}

const synthesizeTopic = (topic: string): string =>
  topic
    .split(' ')
    .map((word) => ADJECTIVE_SYNONYMS[word] ?? NOUN_SYNONYMS[word] ?? word)
    .join(' ')

export function generateDataset(
  seed = 1337,
  perClass = { temporal: 150, causal: 150, needle: 100, profile: 100 },
  options: DatasetOptions = {},
): Dataset {
  const rng = createRng(seed)
  const paraphrase = options.paraphrase === true
  const cases: DatasetCase[] = []
  const usedTopics = new Set<string>()

  const nextTopic = (): string => {
    // Three components: 20 x 10 x 30 = 6000 combinations, far above the 300
    // needed. Numbered fallbacks would leak digits into paraphrase queries.
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const topic = `${pick(rng, TOPIC_ADJECTIVES)} ${pick(rng, TOPIC_NOUNS)} ${pick(rng, TOPIC_SECTORS)}`
      if (!usedTopics.has(topic)) {
        usedTopics.add(topic)
        return topic
      }
    }
    throw new Error('dataset topic space exhausted')
  }

  for (let i = 0; i < perClass.temporal; i += 1) {
    const topic = nextTopic()
    const oldTech = pick(rng, TECHNOLOGIES)
    const newTech = pick(rng, TECHNOLOGIES.filter((tech) => tech !== oldTech))
    cases.push({
      kind: 'temporal_horizon',
      topic,
      oldSummary: `Decision for ${topic}: use ${oldTech} as the backend`,
      newSummary: `Decision for ${topic}: migrate the backend to ${newTech} instead of ${oldTech}`,
      query: paraphrase
        ? `what is the current choice for the ${synthesizeTopic(topic)}`
        : `${topic} backend current decision`,
    })
  }

  for (let i = 0; i < perClass.causal; i += 1) {
    const topic = nextTopic()
    const ruleIndex = Math.floor(rng() * RULES.length)
    const oldRule = RULES[ruleIndex] as string
    const newRule = RULES[(ruleIndex + 1) % RULES.length] as string
    cases.push({
      kind: 'causal_contradiction',
      topic,
      oldSummary: `Rule for ${topic}: ${oldRule}`,
      newSummary: `Updated rule for ${topic}: ${newRule} (replaces the previous rule)`,
      query: paraphrase
        ? `which policy governs the ${synthesizeTopic(topic)} today`
        : `${topic} rule in effect`,
    })
  }

  for (let i = 0; i < perClass.needle; i += 1) {
    const token = `NEEDLE_${Math.floor(rng() * 0xffffffff).toString(16).padStart(8, '0')}`
    cases.push({
      kind: 'needle_haystack',
      token,
      fillerCount: 20,
      query: token,
    })
  }

  for (let i = 0; i < perClass.profile; i += 1) {
    const keyName = `pref_${nextTopic().replace(' ', '_')}`
    cases.push({
      kind: 'abstract_profile',
      keyName,
      factValue: pick(rng, ['dark themes', 'concise answers', 'english technical terms', 'morning work', 'video tutorials']),
      query: `${keyName} user preference`,
    })
  }

  return {
    seed,
    cases,
    counts: {
      temporal_horizon: perClass.temporal,
      causal_contradiction: perClass.causal,
      needle_haystack: perClass.needle,
      abstract_profile: perClass.profile,
    },
  }
}
