import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { factoryResetMemory, memoryRowCounts, openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools } from '../src/aria-redesign/electron/memory/tools'

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-reset-test-'))
  return path.join(dir, 'aria.db')
}

test('factory reset clears ledgers, virtual indexes and preserves schema v6', async () => {
  const db = openDatabase({ path: tempDbPath() })
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder)
  const tools = new MemoryTools(db, embedder, retriever)

  try {
    await tools.logEpisodicMemory({ category: 'decision', summary: 'RESET_FIXTURE episodic decision' })
    tools.setTaskContext({ scope: 'code', keyName: 'reset_fixture', valueJson: '{"value":true}' })
    tools.updateUserPreference({ category: 'profile', keyName: 'reset_fixture', factValue: 'temporary' })
    db.prepare(`INSERT INTO stylometry_ledger (id, window_start, window_end, turns, filler_hits) VALUES (?, ?, ?, ?, ?)`)
      .run('stylo-reset-fixture', '2026-01-01T00:00:00.000Z', '2026-01-07T00:00:00.000Z', 1, '{"ya":1}')
    db.prepare(`INSERT INTO interlocutor_graph (id, name, context_tag) VALUES (?, ?, ?)`)
      .run('person-reset-fixture', 'Reset Fixture', 'test')
    db.prepare(`INSERT INTO aspirations_ledger (id, statement) VALUES (?, ?)`)
      .run('aspiration-reset-fixture', 'Temporary reset fixture')
    db.prepare(`INSERT INTO people (id, display_name) VALUES (?, ?)`)
      .run('legacy-reset-fixture', 'Legacy Reset Fixture')
    tools.logForensicArtifact({ eventType: 'raw_log', sessionId: 'reset-fixture', payload: 'RESET_FIXTURE forensic payload' })

    const before = memoryRowCounts(db)
    assert.ok(before.episodic_memory > 0)
    assert.ok(before.episodic_fts > 0)
    assert.ok(before.forensic_fts > 0)
    assert.ok(before.vec_episodic > 0)

    const report = factoryResetMemory(db)
    assert.equal(report.userVersion, 6)
    for (const [table, count] of Object.entries(report.after)) {
      assert.equal(count, 0, `${table} was not emptied`)
    }
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    assert.equal(Number(db.pragma('user_version', { simple: true })), 6)
  } finally {
    if (db.open) db.close()
  }
})
