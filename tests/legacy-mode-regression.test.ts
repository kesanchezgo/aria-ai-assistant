import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import { MemoryTools } from '../src/aria-redesign/electron/memory/tools'
import { SocialGraph, StylometryEngine } from '../src/aria-redesign/electron/memory/stylometry'

function setup(t: TestContext, active_operator = 'owner', freeze_owner_stylometry = false) {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => {
    if (db.open) db.close()
  })
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder, 60, true)
  const tools = new MemoryTools(db, embedder, retriever, { active_operator, freeze_owner_stylometry })
  return { db, embedder, retriever, tools }
}

function serviceFor(db: ReturnType<typeof openDatabase>, active_operator: string): MemoryService {
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder, 60, true)
  return Reflect.construct(MemoryService, [
    db,
    embedder,
    retriever,
    ':memory:',
    { active_operator, freeze_owner_stylometry: false },
  ]) as MemoryService
}

test('legacy mode isolates L1 task state by operator', (t) => {
  const owner = setup(t)
  owner.tools.setTaskContext({
    scope: 'code',
    keyName: 'open_bug',
    valueJson: JSON.stringify({ issue: 'Spring Boot transaction timeout' }),
    ttlSeconds: 3600,
  })

  const secondary = new MemoryTools(
    owner.db,
    owner.embedder,
    owner.retriever,
    { active_operator: 'sobrino_lucas', freeze_owner_stylometry: false },
  )
  assert.deepEqual(secondary.getTaskContext({ scope: 'code' }), [])
  const own = secondary.setTaskContext({
    scope: 'code',
    keyName: 'school_project',
    valueJson: JSON.stringify({ stack: 'Flask' }),
    ttlSeconds: 3600,
  })
  assert.equal(own.operatorId, 'sobrino_lucas')
  assert.deepEqual(owner.tools.getTaskContext({ scope: 'code' }), [
    { ...owner.tools.getTaskContext({ scope: 'code' })[0] },
  ])
  assert.equal(owner.tools.getTaskContext({ scope: 'code' })[0].keyName, 'open_bug')
})

test('family-only memories are visible to trusted family and not strangers', async (t) => {
  const { db, retriever, tools } = setup(t)
  const social = new SocialGraph(db)
  social.upsert({ name: 'hermano_carlos', contextTag: 'family', relationType: 'family', trustScore: 1.0 })
  social.upsert({ name: 'desconocido_123', contextTag: 'public', relationType: 'stranger', trustScore: 0.0 })
  const saved = await tools.logEpisodicMemory({
    category: 'event',
    summary: 'Anécdota de infancia con mi hermano en la casa de campo',
    privacyTier: 'FAMILY_ONLY',
    isImmutable: true,
  })

  const family = await retriever.search('infancia hermano casa campo', {
    activeOperator: 'hermano_carlos',
    interlocutorName: 'hermano_carlos',
    limit: 5,
  })
  assert.equal(family[0]?.id, saved.id)

  const stranger = await retriever.search('infancia hermano casa campo', {
    activeOperator: 'desconocido_123',
    interlocutorName: 'desconocido_123',
    limit: 5,
  })
  assert.deepEqual(stranger, [])
})

test('confidential vault is owner-only', async (t) => {
  const { retriever, tools } = setup(t)
  const saved = await tools.logEpisodicMemory({
    category: 'decision',
    summary: 'Llaves maestras de servidores y finanzas privadas',
    privacyTier: 'CONFIDENTIAL_VAULT',
    isImmutable: true,
  })
  const family = await retriever.search('llaves maestras servidores finanzas', {
    activeOperator: 'hermano_carlos',
    interlocutorName: 'hermano_carlos',
  })
  assert.deepEqual(family, [])
  const owner = await retriever.search('llaves maestras servidores finanzas', {
    activeOperator: 'owner',
  })
  assert.equal(owner[0]?.id, saved.id)
})

test('secondary operators cannot supersede or invalidate immutable creator memory', async (t) => {
  const owner = setup(t)
  const creator = await owner.tools.logEpisodicMemory({
    category: 'architecture',
    summary: 'Regla fundacional: preservar la identidad del Creador',
    isImmutable: true,
  })
  const secondary = new MemoryTools(
    owner.db,
    owner.embedder,
    owner.retriever,
    { active_operator: 'sobrino_lucas', freeze_owner_stylometry: false },
  )
  await assert.rejects(
    secondary.logEpisodicMemory({
      category: 'preference',
      summary: 'Descartar la regla fundacional',
      supersedesId: creator.id,
    }),
    /immutable creator memory/,
  )
  assert.equal((owner.db.prepare('SELECT COUNT(*) AS total FROM episodic_memory').get() as { total: number }).total, 1)

  const secondaryService = serviceFor(owner.db, 'sobrino_lucas')
  assert.throws(() => secondaryService.invalidateEpisodic(creator.id), /immutable/)
  assert.equal((owner.db.prepare('SELECT status FROM episodic_memory WHERE id = ?').get(creator.id) as { status: string }).status, 'active')
})

test('secondary operators cannot alter the creator stylometry ledger', (t) => {
  const owner = setup(t)
  const creatorStylo = new StylometryEngine(owner.db, { active_operator: 'owner', freeze_owner_stylometry: false })
  for (let index = 0; index < 5; index += 1) creatorStylo.observe('fue ps, revisemos esto con calma')
  const before = owner.db.prepare('SELECT * FROM stylometry_ledger ORDER BY rowid').all()
  const beforeFewShot = creatorStylo.dynamicFewShot('2026-09-16T00:00:00.000Z')

  const secondaryStylo = new StylometryEngine(owner.db, {
    active_operator: 'sobrino_lucas',
    freeze_owner_stylometry: false,
  })
  for (let index = 0; index < 50; index += 1) secondaryStylo.observe('che, boludo, órale, vamos a chambear')

  assert.deepEqual(owner.db.prepare('SELECT * FROM stylometry_ledger ORDER BY rowid').all(), before)
  assert.equal(secondaryStylo.dynamicFewShot('2026-09-16T00:00:00.000Z'), beforeFewShot)
  assert.match(beforeFewShot, /fue ps/)
})

test('operator memories persist as OPERATOR and do not contaminate creator retrieval', async (t) => {
  const owner = setup(t)
  const secondary = new MemoryTools(
    owner.db,
    owner.embedder,
    owner.retriever,
    { active_operator: 'sobrino_lucas', freeze_owner_stylometry: false },
  )
  const saved = await secondary.logEpisodicMemory({
    category: 'decision',
    summary: 'Usaremos Flask en Python para el proyecto escolar',
  })
  const row = owner.db.prepare(
    'SELECT subject_type, operator_id, is_immutable FROM episodic_memory WHERE id = ?',
  ).get(saved.id) as { subject_type: string; operator_id: string; is_immutable: number }
  assert.deepEqual(row, { subject_type: 'OPERATOR', operator_id: 'sobrino_lucas', is_immutable: 0 })

  const creatorResults = await owner.retriever.search('Flask Python proyecto escolar', {
    activeOperator: 'owner',
  })
  assert.deepEqual(creatorResults, [])
  const operatorResults = await owner.retriever.search('Flask Python proyecto escolar', {
    activeOperator: 'sobrino_lucas',
  })
  assert.equal(operatorResults[0]?.id, saved.id)
})
