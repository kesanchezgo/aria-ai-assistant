import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { migrate, openDatabase } from '../src/aria-redesign/electron/memory/db'
import type { SqliteDb } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { buildRollingSummary, extractDenseFacts } from '../src/aria-redesign/electron/memory/orchestrator'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools, TASK_TTL_SECONDS } from '../src/aria-redesign/electron/memory/tools'

// Resolve native modules from the app's dependency tree, under Electron's ABI.
const requireMemory = createRequire(new URL('../src/aria-redesign/electron/memory/db.ts', import.meta.url))
const Database = requireMemory('better-sqlite3') as new (file: string) => SqliteDb
const { getLoadablePath } = requireMemory('sqlite-vec') as { getLoadablePath(): string }
const memoryDir = new URL('../src/aria-redesign/electron/memory/', import.meta.url)
const migrationFiles = ['schema.sql', 'migration-v2.sql', 'migration-v3.sql']
const v4 = fs.readFileSync(new URL('migration-v4.sql', memoryDir), 'utf8')

function legacyDatabase(t: TestContext, version: 2 | 3): SqliteDb {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.loadExtension(getLoadablePath())
  for (const [index, file] of migrationFiles.slice(0, version).entries()) {
    db.transaction(() => {
      db.exec(fs.readFileSync(new URL(file, memoryDir), 'utf8'))
      db.pragma(`user_version = ${index + 1}`)
    })()
  }
  assert.equal(db.pragma('user_version', { simple: true }), version)
  return db
}

function toolsFor(db: SqliteDb): MemoryTools {
  const embedder = new HashingEmbedder()
  return new MemoryTools(db, embedder, new HybridRetriever(db, embedder))
}

function setup(t: TestContext): { db: SqliteDb; tools: MemoryTools } {
  const db = openDatabase({ path: ':memory:' })
  t.after(() => db.close())
  return { db, tools: toolsFor(db) }
}

interface TaskRow {
  rowid: number
  id: string
  scope: string
  project_id: string | null
  key_name: string
  value_json: string
  expires_at: string | null
  updated_at: string
}

function taskRows(db: SqliteDb): TaskRow[] {
  return db.prepare(`SELECT rowid, id, scope, project_id, key_name, value_json, expires_at, updated_at
    FROM task_context ORDER BY rowid`).all() as TaskRow[]
}

function insertTask(db: SqliteDb, id: string, overrides: Partial<Omit<TaskRow, 'rowid' | 'id'>> = {}): void {
  db.prepare(`INSERT INTO task_context (id, scope, project_id, key_name, value_json, expires_at, updated_at)
    VALUES (@id, @scope, @project_id, @key_name, @value_json, @expires_at, @updated_at)`).run({
    id,
    scope: 'code',
    project_id: null,
    key_name: 'fact_db_port',
    value_json: JSON.stringify({ value: id }),
    expires_at: null,
    updated_at: '2026-03-01T10:00:00.000Z',
    ...overrides,
  })
}

function seedOtherTables(db: SqliteDb, version: 2 | 3): void {
  db.exec(`
    INSERT INTO user_core_profile (id, category, key_name, fact_value, confidence, source, updated_at)
      VALUES ('profile', 'preference', 'language', 'es', 0.75, 'explicit', '2026-01-01T00:00:00.000Z');
    INSERT INTO people (id, display_name, relationship, notes)
      VALUES ('person', 'Sam', 'colleague', 'preserve me');
    INSERT INTO episodic_memory (id, project_id, category, summary, status)
      VALUES ('episode-old', 'alpha', 'decision', 'legacy lexical marker', 'superseded');
    INSERT INTO episodic_memory (id, project_id, category, summary, supersedes_id)
      VALUES ('episode-new', 'beta', 'decision', 'current lexical marker', 'episode-old');
    UPDATE episodic_memory SET invalidated_by = 'episode-new' WHERE id = 'episode-old';
  `)
  const vector = new Float32Array(384)
  vector[0] = 1
  const vectorRow = db.prepare('INSERT INTO vec_episodic (embedding) VALUES (?)').run(Buffer.from(vector.buffer))
  db.prepare('INSERT INTO vec_episodic_map (vec_rowid, memory_id) VALUES (?, ?)').run(vectorRow.lastInsertRowid, 'episode-new')

  const payload = Buffer.from('forensic lexical marker')
  db.prepare(`INSERT INTO cold_forensic_store (id, event_type, session_id, project_id, file_path, sha256_hash, raw_payload)
    VALUES ('artifact', 'raw_log', 'legacy-session', '', '/logs/legacy.log', ?, ?)`)
    .run(createHash('sha256').update(payload).digest('hex'), payload)
  const forensicRow = db.prepare(`INSERT INTO forensic_fts (id, file_path, payload_text)
    VALUES ('artifact', '/logs/legacy.log', ?)`).run(payload.toString('utf8'))
  db.prepare('INSERT INTO forensic_fts_map (fts_rowid, artifact_id) VALUES (?, ?)').run(forensicRow.lastInsertRowid, 'artifact')

  if (version === 3) {
    db.exec(`
      INSERT INTO stylometry_ledger (id, window_start, window_end, turns, filler_hits)
        VALUES ('style', '2026-01-01', '2026-01-02', 5, '{"vale":2}');
      INSERT INTO interlocutor_graph (id, name, relation_type, trust_score, notes)
        VALUES ('interlocutor', 'Sam', 'colleague', 0.8, 'preserve relationship');
      INSERT INTO aspirations_ledger (id, category, statement, status)
        VALUES ('aspiration', 'career', 'keep learning', 'evolving');
    `)
  }
}

function otherTableNames(db: SqliteDb): string[] {
  // Snapshot physical tables, including FTS/vec shadow data, not just ledger rows.
  return (db.prepare(`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name != 'task_context' AND sql NOT LIKE 'CREATE VIRTUAL TABLE%'
      AND name NOT LIKE 'episodic_fts_%'
      AND name NOT LIKE 'forensic_fts_%'
      AND name NOT LIKE 'vec_episodic_%'
    ORDER BY name`).all() as Array<{ name: string }>).map(({ name }) => name)
}

function snapshotTables(db: SqliteDb, names: string[]): unknown {
  return names.map((name) => {
    const rows = db.prepare(`SELECT * FROM "${name}" ORDER BY 1`).all() as Array<Record<string, unknown>>
    // v5 intentionally adds context_tag while rebuilding the social graph;
    // compare legacy payload columns so the migration test does not call the
    // new nullable field collateral data loss.
    const comparableRows = name === 'interlocutor_graph'
      ? rows.map(({ context_tag: _contextTag, ...legacy }) => legacy)
      : name === 'episodic_memory'
        ? rows.map(({ subject_type: _subjectType, operator_id: _operatorId, privacy_tier: _privacyTier, is_immutable: _isImmutable, ...legacy }) => legacy)
        : rows
    return { name, rows: comparableRows }
  })
}

function schemaSnapshot(db: SqliteDb): unknown {
  return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all()
}

function totalChanges(db: SqliteDb): number {
  return (db.prepare('SELECT total_changes() AS count').get() as { count: number }).count
}

for (const version of [2, 3] as const) {
  test(`migrate real schema/v2${version === 3 ? '/v3' : ''} to v6: newest NULL rows, isolated projects and no collateral writes`, (t) => {
    const db = legacyDatabase(t, version)
    seedOtherTables(db, version)

    insertTask(db, 'port-oldest')
    insertTask(db, 'port-tie-first', { updated_at: '2026-03-05T10:00:00.123Z', expires_at: '2099-01-01T00:00:00.000Z' })
    insertTask(db, 'port-out-of-order', { updated_at: '2026-03-03T10:00:00.000Z' })
    insertTask(db, 'port-winner', {
      updated_at: '2026-03-05T10:00:00.123Z',
      value_json: '{"value":"9090"}',
      // Expiry is not a dedup criterion: preserve the newest row verbatim.
      expires_at: '2000-01-01T00:00:00.000Z',
    })
    insertTask(db, 'port-largest-rowid', { updated_at: '2026-03-05T10:00:00.122Z' })
    insertTask(db, 'question-winner', { key_name: 'open_question', updated_at: '2026-04-01T00:00:00.000Z' })
    insertTask(db, 'question-old', { key_name: 'open_question' })
    insertTask(db, 'debug-first', { scope: 'debug' })
    insertTask(db, 'debug-winner', { scope: 'debug' })
    insertTask(db, 'singleton-expired', { key_name: 'expired', expires_at: '2000-01-01T00:00:00.000Z' })
    insertTask(db, 'empty-project', { project_id: '', updated_at: '2026-06-01T00:00:00.000Z', expires_at: '2099-01-01T00:00:00.000Z' })
    insertTask(db, 'alpha-project', { project_id: 'alpha', expires_at: '2000-01-01T00:00:00.000Z' })
    insertTask(db, 'beta-project', { project_id: 'beta' })
    insertTask(db, 'alpha-question', { project_id: 'alpha', key_name: 'open_question' })
    insertTask(db, 'alpha-debug', { project_id: 'alpha', scope: 'debug' })

    const survivors = new Set([
      'port-winner', 'question-winner', 'debug-winner', 'singleton-expired',
      'empty-project', 'alpha-project', 'beta-project', 'alpha-question', 'alpha-debug',
    ])
    const before = taskRows(db)
    assert.equal(before.filter((row) => row.scope === 'code' && row.project_id === null && row.key_name === 'fact_db_port').length, 5)
    const names = otherTableNames(db)
    const otherData = snapshotTables(db, names)
    const oldSchema = schemaSnapshot(db) as Array<{ type: string; name: string; tbl_name: string; sql: string | null }>

    migrate(db)

    assert.equal(db.pragma('user_version', { simple: true }), 6)
    assert.deepEqual(
      taskRows(db).map(({ rowid: _rowid, ...row }) => row),
      before.filter((row) => survivors.has(row.id)).map(({ rowid: _rowid, ...row }) => row),
    )
    assert.deepEqual(snapshotTables(db, names), otherData)
    const newSchema = schemaSnapshot(db) as typeof oldSchema
    for (const entry of oldSchema) {
      // v5 removes the legacy UNIQUE(name) constraint and v6 rebuilds L1/
      // extends the episodic ledger; their old schemas are intentionally replaced.
      if (entry.name.startsWith('sqlite_autoindex_interlocutor_graph') ||
          entry.name.startsWith('sqlite_autoindex_task_context') ||
          (entry.type === 'table' && ['interlocutor_graph', 'task_context', 'episodic_memory'].includes(entry.name)) ||
          (entry.type === 'index' && entry.name.startsWith('idx_task_context_'))) continue
      assert.deepEqual(newSchema.find((row) => row.name === entry.name && row.type === entry.type), entry)
    }
    for (const name of ['stylometry_ledger', 'interlocutor_graph', 'aspirations_ledger']) {
      assert.ok(newSchema.some((row) => row.type === 'table' && row.name === name))
    }
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')

    const indexes = db.pragma('index_list(task_context)') as Array<{ name: string; unique: number; partial: number; origin: string }>
    const identity = indexes.find((index) => index.name === 'idx_task_context_identity')
    assert.equal(identity?.unique, 1)
    assert.equal(identity?.partial, 1)
    assert.deepEqual((db.pragma('index_info(idx_task_context_identity)') as Array<{ name: string }>).map((column) => column.name), ['scope', 'operator_id', 'key_name'])
    assert.ok(indexes.some((index) => index.origin === 'u' && index.partial === 0))
    for (const project_id of [null, '', 'alpha', 'beta']) {
      assert.throws(() => insertTask(db, 'duplicate', { project_id }), /UNIQUE constraint failed/)
    }

    const allNames = otherTableNames(db)
    const after = { tasks: taskRows(db), data: snapshotTables(db, allNames), schema: schemaSnapshot(db) }
    const changes = totalChanges(db)
    // Test both user_version skipping and actual re-execution of the v4 SQL.
    migrate(db)
    db.transaction(() => db.exec(v4))()
    assert.equal(totalChanges(db), changes)
    assert.equal(db.pragma('user_version', { simple: true }), 6)
    assert.deepEqual({ tasks: taskRows(db), data: snapshotTables(db, allNames), schema: schemaSnapshot(db) }, after)

    const tools = toolsFor(db)
    for (let index = 0; index < 5; index++) {
      tools.setTaskContext({ scope: 'code', projectId: null, keyName: 'fact_db_port', valueJson: JSON.stringify({ value: index }), ttlSeconds: 60 })
    }
    const updated = taskRows(db)
    const winner = updated.find((row) => row.id === 'port-winner')!
    assert.equal(updated.length, survivors.size)
    assert.equal(winner.rowid, after.tasks.find((row) => row.id === winner.id)!.rowid)
    assert.equal(winner.value_json, '{"value":4}')
    assert.ok(winner.updated_at > '2026-03-05T10:00:00.123Z')
    assert.ok(Date.parse(winner.expires_at!) > Date.now())
    assert.deepEqual(updated.filter((row) => row.id !== winner.id), after.tasks.filter((row) => row.id !== winner.id))
    assert.deepEqual(snapshotTables(db, allNames), after.data)
  })
}

test('five NULL upserts become one row; omitted/null, empty and named projects retain separate stable identities and TTLs', (t) => {
  const { db, tools } = setup(t)
  const ttlInputs = [60, 120, null, undefined, 300]
  // SQLite and JS clocks have different precision on Windows; bracket writes
  // with the same clock used by strftime, without sleeps or timing tolerances.
  const clock = db.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS now")
  for (const scope of ['code', 'debug'] as const) {
    for (const projectId of [null, '', 'alpha', 'beta']) {
      let identity: { id: string; rowid: number } | undefined
      for (const [index, ttlSeconds] of ttlInputs.entries()) {
        const before = Date.parse((clock.get() as { now: string }).now)
        const valueJson = JSON.stringify({ index, scope, projectId })
        const saved = tools.setTaskContext({
          scope,
          ...(projectId === null && index % 2 === 0 ? {} : { projectId }),
          keyName: 'fact_db_port', valueJson, ttlSeconds,
        })
        const after = Date.parse((clock.get() as { now: string }).now)
        const rows = taskRows(db).filter((row) => row.scope === scope && row.project_id === projectId)
        assert.equal(rows.length, 1)
        const row = rows[0]
        identity ??= { id: row.id, rowid: row.rowid }
        assert.deepEqual({ id: row.id, rowid: row.rowid }, identity)
        // Revisión R4: saved ahora lleva expiresAt (ISO de TTL); el núcleo
        // identidad/valor se verifica por campo y el TTL por aritmética.
        assert.equal(typeof saved.expiresAt, 'string')
        assert.deepEqual([saved.scope, saved.projectId, saved.keyName, saved.valueJson, saved.updatedAt, saved.operatorId], [scope, projectId, row.key_name, valueJson, row.updated_at, 'owner'])
        assert.equal(row.value_json, valueJson)
        const ttl = (ttlSeconds ?? TASK_TTL_SECONDS[scope]) * 1000
        assert.equal(Date.parse(saved.expiresAt!) - Date.parse(row.updated_at), ttl)
        assert.equal(Date.parse(row.expires_at!) - Date.parse(row.updated_at), ttl)
        assert.ok(Date.parse(row.updated_at) >= before && Date.parse(row.updated_at) <= after)
        // Revisión R4: TaskContextItem ahora expone expiresAt (ISO de TTL).
        const fetched = tools.getTaskContext({ scope, projectId, keyName: 'fact_db_port' })
        assert.equal(fetched.length, 1)
        assert.equal(fetched[0].expiresAt, saved.expiresAt)
        assert.ok(fetched[0].expiresAt, 'expiresAt no vacío con ttl definido')
        const { expiresAt: _drop, ...savedCore } = saved
        const { expiresAt: _drop2, ...fetchedCore } = fetched[0]
        assert.deepEqual([fetchedCore], [savedCore])
      }
    }
  }
  assert.equal(taskRows(db).length, 8)
})

for (const projectId of [null, '', 'alpha']) {
  test(`upsert rejects unrelated unique conflicts instead of updating a different identity (project=${JSON.stringify(projectId)})`, (t) => {
    const { db, tools } = setup(t)
    insertTask(db, 'unrelated-id', { project_id: projectId, key_name: 'other', value_json: '{"shared":true}' })
    db.exec('CREATE UNIQUE INDEX test_task_value ON task_context(value_json)')
    const before = taskRows(db)
    assert.throws(() => tools.setTaskContext({ scope: 'code', projectId, keyName: 'new', valueJson: '{"shared":true}' }), {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
    })
    assert.deepEqual(taskRows(db), before)
  })

  test(`upsert does not swallow primary-key collisions (project=${JSON.stringify(projectId)})`, (t) => {
    const { db, tools } = setup(t)
    insertTask(db, 'keep-me')
    // Force an id collision without mocking crypto or relying on UUID luck.
    // A failed statement must also roll back the trigger's inserted row.
    db.exec(`CREATE TRIGGER collide_task_id BEFORE INSERT ON task_context
      WHEN NEW.key_name = 'new'
      BEGIN
        INSERT INTO task_context (id, scope, project_id, key_name, value_json)
        VALUES (NEW.id, NEW.scope, NEW.project_id, 'other', '{}');
      END`)
    const before = taskRows(db)
    assert.throws(() => tools.setTaskContext({ scope: 'code', projectId, keyName: 'new', valueJson: '{"new":true}' }), {
      code: 'SQLITE_CONSTRAINT_PRIMARYKEY',
    })
    assert.deepEqual(taskRows(db), before)
  })
}

test('task-context expiry still purges only expired rows without waiting for real time', (t) => {
  const { db, tools } = setup(t)
  insertTask(db, 'expired-null', { expires_at: '2000-01-01T00:00:00.000Z' })
  insertTask(db, 'expired-project', { project_id: 'alpha', expires_at: '2000-01-01T00:00:00.000Z' })
  insertTask(db, 'live-empty', { project_id: '', expires_at: '2099-01-01T00:00:00.000Z' })
  insertTask(db, 'live-null', { key_name: 'open_question' })
  const before = taskRows(db)
  assert.equal(tools.getTaskContext({ scope: 'code', keyName: 'fact_db_port' }).length, 0)
  assert.deepEqual(taskRows(db), before.filter((row) => row.id.startsWith('live-')))
  assert.equal(tools.getTaskContext({ scope: 'code', projectId: '' })[0].valueJson, '{"value":"live-empty"}')
})

test('dense facts keep the last mention per key within one turn, without regex state leaking across calls', () => {
  const cases = [
    { text: 'puerto 8080, no, puerto 9090', key: 'db_port', value: '9090' },
    { text: 'db en :5432, port=6432, puerto 9090', key: 'db_port', value: '9090' },
    { text: 'v1.2.3, no, version 2.4.6', key: 'version', value: '2.4.6' },
    { text: 'C:\\repo\\Old.ts, no, D:\\Next\\New.ts', key: 'path', value: 'D:\\Next\\New.ts' },
    { text: 'https://old.test/Old, no, https://new.test/Case?x=Y', key: 'endpoint', value: 'https://new.test/Case?x=Y' },
  ]
  for (let repeat = 0; repeat < 3; repeat++) {
    for (const { text, key, value } of cases) {
      const facts = extractDenseFacts(text)
      assert.deepEqual(facts.filter((fact) => fact.key === key), [{ key, value }])
      assert.equal(new Set(facts.map((fact) => fact.key)).size, facts.length)
    }
  }
  assert.deepEqual(extractDenseFacts(''), [])
  assert.deepEqual(extractDenseFacts('En 2026 llegaron 8080 registros a las 10:30'), [])
  const endpoint = extractDenseFacts(`https://example.test/${'A'.repeat(240)}`).find((fact) => fact.key === 'endpoint')!
  assert.equal(endpoint.value.length, 200)
  assert.ok(endpoint.value.endsWith('A'))
})

test('rolling summary follows user corrections within and across turns, never stale assistant echoes', () => {
  const turns: Array<{ role: string; content: string }> = []
  const steps = [
    { role: 'user', content: 'puerto 7070, no, puerto 8080; version 1.2.3', port: '8080' },
    { role: 'assistant', content: 'Usa puerto 7070 y version 0.1.0', port: '8080' },
    { role: 'user', content: 'Correccion: puerto 8080, no, puerto 9090', port: '9090' },
    { role: 'assistant', content: 'Como dije antes: puerto 8080 y version 0.1.0', port: '9090' },
    { role: 'user', content: 'seguimos con eso', port: '9090' },
    { role: 'assistant', content: 'puerto 7070', port: '9090' },
    { role: 'user', content: 'Ahora port=10001', port: '10001' },
    { role: 'assistant', content: 'Recapitulo: puerto 9090', port: '10001' },
  ]
  for (const { role, content, port } of steps) {
    turns.push({ role, content })
    const original = JSON.stringify(turns)
    const lastUser = [...turns].reverse().find((turn) => turn.role === 'user')!.content
    assert.equal(buildRollingSummary(turns), `db_port=${port} | version=1.2.3 | ultima_intencion: ${lastUser}`)
    assert.equal(JSON.stringify(turns), original)
  }
})

test('rolling summary conservatively extracts only user facts, including when other roles are the sole source', () => {
  const untrusted = ['assistant', 'tool', 'system', 'agent'].map((role) => ({
    role, content: 'puerto 8080, version 1.2.3, https://stale.test/api',
  }))
  assert.equal(buildRollingSummary([]), '')
  assert.equal(buildRollingSummary(untrusted), '')
  assert.equal(buildRollingSummary([{ role: 'user', content: 'continua' }, ...untrusted]), 'ultima_intencion: continua')
})

test('rolling summary retains the 12-message window and intention limits without resurrecting evicted assistant facts', () => {
  const first = { role: 'user', content: 'puerto 8080' }
  const filler = Array.from({ length: 11 }, () => ({ role: 'user', content: 'seguimos' }))
  assert.equal(buildRollingSummary([first, ...filler]), 'db_port=8080 | ultima_intencion: seguimos')
  assert.equal(buildRollingSummary([first, ...filler, { role: 'assistant', content: 'puerto 8080' }]), 'ultima_intencion: seguimos')
  const intent = 'x'.repeat(250)
  assert.equal(buildRollingSummary([{ role: 'user', content: intent }]), `ultima_intencion: ${intent.slice(0, 200)}`)
  const long = `puerto 8080 version 1.2.3 /repo/${'a'.repeat(210)}.ts https://example.test/${'b'.repeat(210)}`
  assert.ok(buildRollingSummary([{ role: 'user', content: long }]).length <= 800)
})
