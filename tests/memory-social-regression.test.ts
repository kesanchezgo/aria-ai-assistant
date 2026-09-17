import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'

import test, { type TestContext } from 'node:test'
import { migrate, openDatabase } from '../src/aria-redesign/electron/memory/db'
import type { SqliteDb } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import { FRICTION_PENALTY, policyFor, SocialGraph } from '../src/aria-redesign/electron/memory/stylometry'

const requireMemory = createRequire(new URL('../src/aria-redesign/electron/memory/db.ts', import.meta.url))
const Database = requireMemory('better-sqlite3') as new (file: string) => SqliteDb
const { getLoadablePath } = requireMemory('sqlite-vec') as { getLoadablePath(): string }
const memoryDir = new URL('../src/aria-redesign/electron/memory/', import.meta.url)

function legacyV3Database(t: TestContext): SqliteDb {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.loadExtension(getLoadablePath())
  for (const [index, file] of ['schema.sql', 'migration-v2.sql', 'migration-v3.sql'].entries()) {
    db.transaction(() => {
      db.exec(fs.readFileSync(new URL(file, memoryDir), 'utf8'))
      db.pragma(`user_version = ${index + 1}`)
    })()
  }
  return db
}

function serviceFor(t: TestContext): MemoryService {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => db.close())
  const embedder = new HashingEmbedder()
  return Reflect.construct(MemoryService, [db, embedder, new HybridRetriever(db, embedder), ':memory:']) as MemoryService
}

test('v6 preserves v5 social rows and the v3 name constraint remains removed', (t) => {
  const db = legacyV3Database(t)
  db.prepare(`
    INSERT INTO interlocutor_graph (id, name, relation_type, trust_score, interaction_policy, friction_history, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('legacy-carlos', 'Carlos', 'colleague', 0.8, 'reserved-technical', '["legacy friction"]', 'legacy note')

  migrate(db)

  assert.equal(db.pragma('user_version', { simple: true }), 6)
  const row = db.prepare('SELECT id, name, context_tag, trust_score, friction_history, notes FROM interlocutor_graph').get() as {
    id: string
    name: string
    context_tag: string | null
    trust_score: number
    friction_history: string
    notes: string | null
  }
  assert.deepEqual(row, {
    id: 'legacy-carlos',
    name: 'Carlos',
    context_tag: null,
    trust_score: 0.8,
    friction_history: '["legacy friction"]',
    notes: 'legacy note',
  })

  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'interlocutor_graph'").get() as { sql: string }
  assert.doesNotMatch(table.sql, /name TEXT NOT NULL UNIQUE/)
  const nameIndex = (db.pragma('index_list(interlocutor_graph)') as Array<{ name: string; unique: number }>)
    .find((index) => index.name === 'idx_interlocutor_name')
  assert.equal(nameIndex?.unique, 0)
})

test('social graph keeps Carlos candidates distinct and applies friction atomically', (t) => {
  const service = serviceFor(t)
  const work = service.upsertInterlocutor({
    name: 'Carlos',
    contextTag: 'work',
    relationType: 'colleague',
    trustScore: 0.8,
    interactionPolicy: 'caller-policy',
  })
  const family = service.upsertInterlocutor({
    name: 'Carlos',
    contextTag: 'family',
    relationType: 'family',
    trustScore: 0.95,
    interactionPolicy: 'caller-policy',
  })

  assert.notEqual(work.id, family.id)
  const candidates = service.getInterlocutorCandidates('Carlos')
  assert.equal(candidates.length, 2)
  assert.deepEqual(new Set(candidates.map((candidate) => candidate.contextTag)), new Set(['work', 'family']))
  assert.equal(service.getInterlocutor('Carlos'), null)
  assert.equal(service.social.get('Carlos', 'work')?.id, work.id)
  assert.equal(service.social.get('Carlos', 'family')?.id, family.id)

  const ordinary = service.upsertInterlocutor({
    name: 'Carlos',
    contextTag: 'family',
    relationType: 'family',
    trustScore: 0.4,
    interactionPolicy: 'caller-policy',
  })
  assert.equal(ordinary.id, family.id)
  assert.equal(ordinary.trustScore, 0.4)
  assert.equal(ordinary.interactionPolicy, policyFor('family', 0.4))

  const afterFriction = service.upsertInterlocutor({
    name: 'Carlos',
    contextTag: 'work',
    friction: 'missed the deadline',
    interactionPolicy: 'caller-policy',
  })
  assert.equal(afterFriction.id, work.id)
  const expectedTrust = Number((0.8 - FRICTION_PENALTY).toFixed(10))
  assert.equal(afterFriction.trustScore, expectedTrust)
  assert.equal(afterFriction.interactionPolicy, policyFor('colleague', expectedTrust))
  assert.deepEqual(afterFriction.frictionHistory, ['missed the deadline'])

  const validated = service.getInterlocutorCandidates('Carlos')
  assert.equal(validated.find((candidate) => candidate.contextTag === 'work')?.trustScore, 0.7)
  assert.equal(validated.find((candidate) => candidate.contextTag === 'family')?.trustScore, 0.4)
})

test('SocialGraph upsert uses an explicit context tag as the identity selector', (t) => {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => db.close())
  const graph = new SocialGraph(db)
  const untagged = graph.upsert({ name: 'Carlos', relationType: 'stranger', trustScore: 0.2 })
  const tagged = graph.upsert({ name: 'Carlos', contextTag: 'school', relationType: 'friend', trustScore: 0.6 })

  assert.notEqual(untagged.id, tagged.id)
  assert.equal(graph.get('Carlos'), null)
  assert.equal(graph.getCandidates('Carlos').length, 2)
  assert.equal(graph.get('Carlos', null)?.id, untagged.id)
  assert.equal(graph.get('Carlos', 'school')?.id, tagged.id)
})
