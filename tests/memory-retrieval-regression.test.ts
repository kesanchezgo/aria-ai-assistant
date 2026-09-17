import assert from 'node:assert/strict'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import {
  DEFAULT_MIN_RELEVANCE_FLOOR,
  HybridRetriever,
} from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools, SearchEpisodicMemorySchema } from '../src/aria-redesign/electron/memory/tools'

function setup(t: TestContext): {
  db: ReturnType<typeof openDatabase>
  embedder: HashingEmbedder
  retriever: HybridRetriever
  tools: MemoryTools
} {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => db.close())
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder)
  const tools = new MemoryTools(db, embedder, retriever)
  return { db, embedder, retriever, tools }
}

test('retrieval rejects unrelated vector-only canaries but keeps exact and paraphrase matches', async (t) => {
  const { embedder, retriever, tools } = setup(t)
  const relevant = await tools.logEpisodicMemory({
    category: 'decision',
    summary: 'PostgreSQL is the selected database for transactional storage',
  })
  await tools.logEpisodicMemory({
    category: 'event',
    summary: 'A birthday dinner happened with family on Saturday',
  })

  const exact = await retriever.search('PostgreSQL selected database transactional storage', { limit: 5 })
  assert.ok(exact.some((hit) => hit.id === relevant.id), 'exact relevant memory must remain retrievable')

  const paraphrase = await retriever.search('which database handles transactions', { limit: 5 })
  assert.ok(paraphrase.some((hit) => hit.id === relevant.id), 'paraphrase relevant memory must remain retrievable')

  const unrelated = await retriever.search('quantum bicycle weather', { limit: 5 })
  assert.deepEqual(unrelated, [], 'unrelated vector-only canaries must not be returned')

  // Exercise the final floor independently of the pre-fusion candidate floor.
  const floorStillHolds = await retriever.search('quantum bicycle weather', {
    limit: 5,
    minVectorRelevance: -1,
    minRelevanceFloor: DEFAULT_MIN_RELEVANCE_FLOOR,
  })
  assert.deepEqual(floorStillHolds, [], 'final relevance floor must reject weak vector-only candidates')

  const vectorOnly = retriever.vectorSearch(await embedder.embed('quantum bicycle weather'), {}, 20)
  assert.deepEqual(vectorOnly, [], 'candidate relevance floor must run before fusion')
})

test('category filters survive schema parsing and exclude other categories in both paths', async (t) => {
  const { embedder, retriever, tools } = setup(t)
  const summary = 'CATEGORY_FILTER_FIXTURE shared retrieval text'
  const decision = await tools.logEpisodicMemory({ category: 'decision', summary })
  const event = await tools.logEpisodicMemory({ category: 'event', summary })

  const parsed = SearchEpisodicMemorySchema.parse({ query: 'CATEGORY_FILTER_FIXTURE', category: 'decision' })
  assert.equal(parsed.category, 'decision')
  assert.throws(() => SearchEpisodicMemorySchema.parse({ query: 'CATEGORY_FILTER_FIXTURE', category: 'unsupported' }))

  const lexical = retriever.lexicalSearch(parsed.query, { category: parsed.category }, 20)
  assert.deepEqual(lexical.map((row) => row.id), [decision.id])

  const vector = retriever.vectorSearch(await embedder.embed(parsed.query), { category: parsed.category }, 20)
  assert.deepEqual(vector.map((hit) => hit.row.id), [decision.id])

  const hits = await tools.searchEpisodicMemory(parsed)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, decision.id)
  assert.equal(hits[0].category, 'decision')
  assert.equal(hits.find((hit) => hit.id === event.id), undefined)
})
