import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import type { SqliteDb } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import { FTS_INDEX_TEXT_LIMIT } from '../src/aria-redesign/electron/memory/tools'

function setup(t: TestContext): { db: SqliteDb; service: MemoryService } {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => db.close())
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder)
  // Exercise the real service and migrations without ONNX downloads or a live DB.
  const service = Reflect.construct(MemoryService, [db, embedder, retriever, ':memory:']) as MemoryService
  return { db, service }
}

function sha256(payload: string | Buffer): string {
  return createHash('sha256').update(payload).digest('hex')
}

interface StoredArtifact {
  id: string
  timestamp: string
  event_type: string
  scope: string
  session_id: string
  project_id: string | null
  file_path: string | null
  sha256_hash: string
  compressed: number
  raw_payload: Buffer
  metadata_json: string | null
}

function artifactRow(db: SqliteDb, id: string): StoredArtifact {
  const row = db.prepare('SELECT * FROM cold_forensic_store WHERE id = ?').get(id) as StoredArtifact | undefined
  assert.ok(row)
  return row
}

function mapRow(db: SqliteDb, id: string): { fts_rowid: number; artifact_id: string } | undefined {
  return db.prepare('SELECT * FROM forensic_fts_map WHERE artifact_id = ?').get(id) as
    { fts_rowid: number; artifact_id: string } | undefined
}

function ftsRowids(db: SqliteDb, query: string): number[] {
  // No join to the map: orphaned postings must not be hidden by application search.
  return (db.prepare('SELECT rowid FROM forensic_fts WHERE forensic_fts MATCH ? ORDER BY rowid')
    .all(query) as Array<{ rowid: number }>).map((row) => row.rowid)
}

function forensicSnapshot(db: SqliteDb): unknown {
  const shadowTables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'forensic_fts_*' ORDER BY name")
    .all() as Array<{ name: string }>
  return {
    store: db.prepare('SELECT * FROM cold_forensic_store ORDER BY id').all(),
    fts: shadowTables.map(({ name }) => ({ name, rows: db.prepare(`SELECT * FROM "${name}" ORDER BY 1`).all() })),
  }
}

function auditRows(db: SqliteDb, sessionId = 'privacy-ledger'): StoredArtifact[] {
  return db.prepare('SELECT * FROM cold_forensic_store WHERE session_id = ? ORDER BY id')
    .all(sessionId) as StoredArtifact[]
}

function verifiedPayload(row: StoredArtifact): string {
  assert.ok(Buffer.isBuffer(row.raw_payload), 'new audits must store BLOBs')
  const payload = row.compressed === 1 ? brotliDecompressSync(row.raw_payload) : row.raw_payload
  assert.equal(row.sha256_hash, sha256(payload))
  return payload.toString('utf8')
}

function assertTombstone(db: SqliteDb, id: string): void {
  const row = artifactRow(db, id)
  assert.ok(Buffer.isBuffer(row.raw_payload))
  assert.equal(row.raw_payload.length, 0)
  assert.equal(row.sha256_hash, sha256(Buffer.alloc(0)))
  assert.equal(row.compressed, 0)
  assert.equal(row.file_path, null)
  assert.equal(row.metadata_json, null)
  assert.equal(mapRow(db, id), undefined)
}

for (const compressed of [false, true]) {
  test(`verified forensic results preserve content/data (compressed=${compressed})`, (t) => {
    const { service } = setup(t)
    const payload = `roundtripneedle ${'á🙂 '.repeat(compressed ? 600 : 5)}`
    const artifact = service.logForensic({ eventType: 'code_snapshot', sessionId: 'roundtrip', payload })
    assert.equal(artifact.compressed, compressed)
    const [hit] = service.searchForensicSync({ query: 'roundtripneedle', maxChars: 200 }).results
    assert.equal(hit.id, artifact.id)
    assert.equal(hit.integrity, 'verified')
    assert.equal(hit.ok, true)
    assert.equal(hit.truncated, compressed)
    assert.equal(hit.content, compressed ? `${payload.slice(0, 200)}\n...[truncated; forensic id ${artifact.id}]` : payload)
    assert.equal(hit.data, hit.content)
  })
}

const corruptions = [
  { name: 'invalid Brotli', integrity: 'corrupt_payload', compressed: 1, payload: Buffer.from([0xff]) },
  { name: 'valid Brotli with tampered text', integrity: 'hash_mismatch', compressed: 1, payload: brotliCompressSync(Buffer.from('neverreveal altered private content')) },
  { name: 'uncompressed tampered text', integrity: 'hash_mismatch', compressed: 0, payload: Buffer.from('neverreveal altered private content') },
] as const

for (const corruption of corruptions) {
  test(`search with ${corruption.name} withholds data and records a verified alert`, async (t) => {
    const { db, service } = setup(t)
    const damaged = service.logForensic({ eventType: 'raw_log', sessionId: 'damaged', payload: 'corruptionneedle originalsecret' })
    const healthy = service.logForensic({ eventType: 'raw_log', sessionId: 'healthy', payload: 'corruptionneedle healthytext' })
    db.prepare('UPDATE cold_forensic_store SET raw_payload = ?, compressed = ? WHERE id = ?')
      .run(corruption.payload, corruption.compressed, damaged.id)

    const check = (result: ReturnType<typeof service.searchForensicSync>): void => {
      const hit = result.results.find((row) => row.id === damaged.id)
      assert.ok(hit)
      assert.equal(hit.integrity, corruption.integrity)
      assert.equal(hit.ok, false)
      assert.equal(hit.data, null)
      assert.equal(hit.truncated, false)
      assert.equal(typeof hit.content, 'string')
      assert.ok(!JSON.stringify(hit).includes('neverreveal'))
      assert.ok(!JSON.stringify(hit).includes('originalsecret'))
      assert.equal(result.results.find((row) => row.id === healthy.id)?.ok, true)
    }
    assert.doesNotThrow(() => check(service.tools.searchForensicStore({ query: 'corruptionneedle' })))
    check(await service.searchForensic({ query: 'corruptionneedle' }))
    const alerts = auditRows(db, 'integrity-monitor')
    assert.equal(alerts.length, 1, 'the service must call the existing logForensic method')
    const alert = verifiedPayload(alerts[0])
    assert.ok(alert.includes(damaged.id))
    assert.ok(alert.includes(corruption.integrity))
    assert.ok(!alert.includes('neverreveal'))
  })
}

test('integrity-monitor write failure never breaks forensic search', async (t) => {
  const { db, service } = setup(t)
  const artifact = service.logForensic({ eventType: 'raw_log', sessionId: 'monitor', payload: 'monitorneedle' })
  db.prepare('UPDATE cold_forensic_store SET raw_payload = ?, compressed = 1 WHERE id = ?').run(Buffer.from([0xff]), artifact.id)
  db.exec(`CREATE TRIGGER reject_integrity_alert BEFORE INSERT ON cold_forensic_store
    WHEN new.session_id = 'integrity-monitor' BEGIN SELECT RAISE(ABORT, 'monitor unavailable'); END`)
  const before = forensicSnapshot(db)
  const result = await service.searchForensic({ query: 'monitorneedle' })
  assert.equal(result.results[0].integrity, 'corrupt_payload')
  assert.equal(result.results[0].data, null)
  assert.deepEqual(forensicSnapshot(db), before)
})

const boundaryPrefix = 'redactedtoken commonword '
const utf8Prefix = `${boundaryPrefix}${'é '.repeat(1_000)}`
const purgeCases = [
  { name: 'plain with path', payload: boundaryPrefix, filePath: 'vault/privatepathtoken.ts', compressed: false, edge: null },
  { name: 'plain without path', payload: boundaryPrefix, filePath: null, compressed: false, edge: null },
  { name: 'compressed', payload: `${boundaryPrefix}${'filler '.repeat(300)}`, filePath: 'vault/privatepathtoken.ts', compressed: true, edge: null },
  { name: 'partial token at byte cutoff', payload: `${boundaryPrefix.padEnd(FTS_INDEX_TEXT_LIMIT - 10, ' ')}edgeprefixsuffix hiddenbeyondtoken`, filePath: 'vault/privatepathtoken.ts', compressed: true, edge: 'edgeprefix' },
  { name: 'partial UTF-8 character at byte cutoff', payload: `${utf8Prefix}${' '.repeat(FTS_INDEX_TEXT_LIMIT - Buffer.byteLength(utf8Prefix) - 3)}abétailsuffix hiddenbeyondtoken`, filePath: 'vault/privatepathtoken.ts', compressed: true, edge: 'ab' },
]

for (const scenario of purgeCases) {
  test(`purge ${scenario.name}: exact FTS deletion, audit, repeat and rowid reuse`, (t) => {
    const { db, service } = setup(t)
    assert.equal(FTS_INDEX_TEXT_LIMIT, 20_000, 'preserve the historical byte cutoff')
    const survivor = service.logForensic({ eventType: 'raw_log', sessionId: 'live', filePath: 'live/survivorpath.ts', payload: 'commonword survivortoken' })
    const artifact = service.logForensic({
      eventType: 'code_snapshot', scope: 'research', sessionId: 'purge',
      filePath: scenario.filePath, payload: scenario.payload, metadata: { secret: 'metadatasecret' },
    })
    assert.equal(artifact.compressed, scenario.compressed)
    const survivorBefore = artifactRow(db, survivor.id)
    const survivorMap = mapRow(db, survivor.id)!
    const originalMap = mapRow(db, artifact.id)!
    assert.deepEqual(ftsRowids(db, 'redactedtoken'), [originalMap.fts_rowid])
    assert.deepEqual(ftsRowids(db, 'commonword'), [survivorMap.fts_rowid, originalMap.fts_rowid])
    if (scenario.filePath) assert.deepEqual(ftsRowids(db, 'file_path : privatepathtoken'), [originalMap.fts_rowid])
    if (scenario.edge) assert.deepEqual(ftsRowids(db, scenario.edge), [originalMap.fts_rowid])
    assert.deepEqual(ftsRowids(db, 'hiddenbeyondtoken'), [])

    assert.deepEqual(service.purgeForensic(artifact.id, 'solicitud explícita'), { purged: true })
    assertTombstone(db, artifact.id)
    assert.deepEqual(ftsRowids(db, 'redactedtoken OR privatepathtoken OR hiddenbeyondtoken'), [])
    if (scenario.edge) assert.deepEqual(ftsRowids(db, scenario.edge), [])
    assert.deepEqual(ftsRowids(db, 'commonword'), [survivorMap.fts_rowid])
    assert.deepEqual(artifactRow(db, survivor.id), survivorBefore)
    assert.deepEqual(mapRow(db, survivor.id), survivorMap)
    assert.equal(service.searchForensicSync({ query: 'redactedtoken' }).results.length, 0)

    const audits = auditRows(db)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].scope, 'research')
    assert.deepEqual(JSON.parse(verifiedPayload(audits[0])), {
      action: 'purge_forensic', artifactId: artifact.id, reason: 'solicitud explícita',
      previousSha256: artifact.sha256, tombstoneSha256: sha256(Buffer.alloc(0)),
    })
    assert.equal(mapRow(db, audits[0].id)?.fts_rowid, originalMap.fts_rowid, 'the audit reuses the vacated rowid without inheriting postings')
    assert.equal(service.searchForensicSync({ query: 'purge_forensic' }).results.find((hit) => hit.id === audits[0].id)?.integrity, 'verified')
    const beforeRepeat = forensicSnapshot(db)
    assert.deepEqual(service.purgeForensic(artifact.id, 'different reason'), { purged: false })
    assert.deepEqual(forensicSnapshot(db), beforeRepeat, 'repeat must not delete the new rowid owner or append another audit')

    const fresh = service.logForensic({ eventType: 'raw_log', sessionId: 'fresh', payload: 'replacementtoken commonword' })
    assert.deepEqual(ftsRowids(db, 'redactedtoken OR privatepathtoken'), [])
    assert.deepEqual(ftsRowids(db, 'replacementtoken'), [mapRow(db, fresh.id)!.fts_rowid])
    assert.equal(service.searchForensicSync({ query: 'replacementtoken' }).results[0].id, fresh.id)
    db.exec("INSERT INTO forensic_fts(forensic_fts) VALUES ('integrity-check')")
  })
}

const abortStages = [
  { name: 'map deletion', sql: "BEFORE DELETE ON forensic_fts_map BEGIN SELECT RAISE(ABORT, 'forced rollback'); END" },
  { name: 'blob zeroing', sql: "BEFORE UPDATE OF raw_payload ON cold_forensic_store BEGIN SELECT RAISE(ABORT, 'forced rollback'); END" },
  { name: 'audit insertion', sql: "BEFORE INSERT ON cold_forensic_store WHEN new.session_id = 'privacy-ledger' BEGIN SELECT RAISE(ABORT, 'forced rollback'); END" },
]

for (const stage of abortStages) {
  test(`purge rolls back FTS, map, blob, hash and audit when ${stage.name} aborts`, (t) => {
    const { db, service } = setup(t)
    const artifact = service.logForensic({
      eventType: 'raw_log', sessionId: 'rollback', filePath: 'rollbackpath.ts',
      payload: `rollbackneedle ${'private '.repeat(300)}`, metadata: { keep: true },
    })
    const before = forensicSnapshot(db)
    const rowid = mapRow(db, artifact.id)!.fts_rowid
    db.exec(`CREATE TRIGGER reject_purge ${stage.sql}`)
    assert.throws(() => service.purgeForensic(artifact.id), /forced rollback/)
    assert.deepEqual(forensicSnapshot(db), before)
    assert.deepEqual(ftsRowids(db, 'rollbackneedle'), [rowid])
    assert.deepEqual(ftsRowids(db, 'file_path : rollbackpath'), [rowid])
    assert.equal(service.searchForensicSync({ query: 'rollbackneedle' }).results[0].integrity, 'verified')
    assert.equal(db.inTransaction, false)
    db.exec('DROP TRIGGER reject_purge')
    assert.deepEqual(service.purgeForensic(artifact.id), { purged: true })
    assertTombstone(db, artifact.id)
    assert.deepEqual(ftsRowids(db, 'rollbackneedle OR rollbackpath'), [])
  })
}

for (const corruption of corruptions) {
  test(`purge ${corruption.name} fails before any mutation when indexed text cannot be trusted`, (t) => {
    const { db, service } = setup(t)
    const artifact = service.logForensic({ eventType: 'raw_log', sessionId: 'corrupt-purge', filePath: 'intactpath.ts', payload: 'originalindexedtoken' })
    service.logForensic({ eventType: 'raw_log', sessionId: 'live', payload: 'livesurvivortoken' })
    db.prepare('UPDATE cold_forensic_store SET raw_payload = ?, compressed = ? WHERE id = ?')
      .run(corruption.payload, corruption.compressed, artifact.id)
    const before = forensicSnapshot(db)
    const totalChanges = db.prepare('SELECT total_changes() AS count').get()
    assert.throws(() => service.purgeForensic(artifact.id), new RegExp(`${corruption.integrity}; contentless FTS requires the original indexed text`))
    assert.deepEqual(db.prepare('SELECT total_changes() AS count').get(), totalChanges, 'validation must precede every write')
    assert.deepEqual(forensicSnapshot(db), before)
    assert.deepEqual(ftsRowids(db, 'originalindexedtoken'), [mapRow(db, artifact.id)!.fts_rowid])
    assert.equal(auditRows(db).length, 0)
    assert.equal(db.inTransaction, false)
  })
}

test('purge absent artifact is a no-op; an unindexed corrupt legacy row can be purged', (t) => {
  const { db, service } = setup(t)
  const before = forensicSnapshot(db)
  assert.deepEqual(service.purgeForensic('missing'), { purged: false })
  assert.deepEqual(forensicSnapshot(db), before)
  db.prepare(`INSERT INTO cold_forensic_store (id, event_type, session_id, sha256_hash, compressed, raw_payload)
    VALUES ('legacy-unindexed', 'raw_log', 'legacy', ?, 1, ?)`)
    .run(sha256('lost payload'), Buffer.from([0xff]))
  assert.deepEqual(service.purgeForensic('legacy-unindexed'), { purged: true })
  assertTombstone(db, 'legacy-unindexed')
  assert.equal(auditRows(db).length, 1)
  verifiedPayload(auditRows(db)[0])
})

test('eraseEpisodic removes vectors and lexical terms with a hash-verifiable audit', async (t) => {
  const { db, service } = setup(t)
  const memory = await service.log({ category: 'event', summary: 'episodicsecrettoken', rationale: 'privaterationaletoken' })
  const vector = db.prepare('SELECT vec_rowid FROM vec_episodic_map WHERE memory_id = ?').get(memory.id) as { vec_rowid: number }
  assert.ok(vector)
  assert.deepEqual(service.eraseEpisodic(memory.id, 'olvido explícito'), { erased: true })
  assert.equal(db.prepare('SELECT rowid FROM vec_episodic WHERE rowid = ?').get(vector.vec_rowid), undefined)
  assert.equal(db.prepare('SELECT * FROM vec_episodic_map WHERE memory_id = ?').get(memory.id), undefined)
  assert.deepEqual(db.prepare("SELECT rowid FROM episodic_fts WHERE episodic_fts MATCH 'episodicsecrettoken OR privaterationaletoken'").all(), [])
  assert.deepEqual(db.prepare('SELECT summary, rationale, status FROM episodic_memory WHERE id = ?').get(memory.id), {
    summary: '[purged]', rationale: null, status: 'deprecated',
  })
  const audits = auditRows(db)
  assert.equal(audits.length, 1)
  assert.equal(verifiedPayload(audits[0]), `[privacy-purge] episodic ${memory.id} reason=olvido explícito`)
  const hit = service.searchForensicSync({ query: 'privacy-purge' }).results.find((row) => row.id === audits[0].id)
  assert.ok(hit)
  assert.equal(hit.integrity, 'verified')
  assert.equal(hit.ok, true)
  assert.equal(hit.data, hit.content)
})

test('eraseEpisodic rolls back vector, FTS and tombstone when its audit aborts', async (t) => {
  const { db, service } = setup(t)
  const memory = await service.log({ category: 'event', summary: 'eraserollbacktoken', rationale: 'keep rationale' })
  const beforeRow = db.prepare('SELECT * FROM episodic_memory WHERE id = ?').get(memory.id)
  const beforeMap = db.prepare('SELECT * FROM vec_episodic_map WHERE memory_id = ?').get(memory.id) as { vec_rowid: number }
  const beforeVector = db.prepare('SELECT rowid, embedding FROM vec_episodic WHERE rowid = ?').get(beforeMap.vec_rowid)
  const beforeForensic = forensicSnapshot(db)
  const lexical = db.prepare("SELECT rowid FROM episodic_fts WHERE episodic_fts MATCH 'eraserollbacktoken'")
  const beforeLexical = lexical.all()
  db.exec(`CREATE TRIGGER reject_erase_audit BEFORE INSERT ON cold_forensic_store
    WHEN new.session_id = 'privacy-ledger' BEGIN SELECT RAISE(ABORT, 'erase audit blocked'); END`)
  assert.throws(() => service.eraseEpisodic(memory.id), /erase audit blocked/)
  assert.deepEqual(db.prepare('SELECT * FROM episodic_memory WHERE id = ?').get(memory.id), beforeRow)
  assert.deepEqual(db.prepare('SELECT * FROM vec_episodic_map WHERE memory_id = ?').get(memory.id), beforeMap)
  assert.deepEqual(db.prepare('SELECT rowid, embedding FROM vec_episodic WHERE rowid = ?').get(beforeMap.vec_rowid), beforeVector)
  assert.deepEqual(lexical.all(), beforeLexical)
  assert.deepEqual(forensicSnapshot(db), beforeForensic)
  assert.equal(db.inTransaction, false)
})
