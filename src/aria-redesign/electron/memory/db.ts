import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { getLoadablePath } from 'sqlite-vec'

export type SqliteDb = Database.Database

export interface DbOptions {
  /** Absolute file path. Defaults to $ARIA_DB_PATH, then ~/.aria/data/aria.db */
  path?: string
}

export const DEFAULT_DB_PATH = path.join(os.homedir(), '.aria', 'data', 'aria.db')

interface Migration {
  version: number
  file: string
}

/** Versioned migrations; append only. */
const MIGRATIONS: readonly Migration[] = [
  { version: 1, file: 'schema.sql' },
  { version: 2, file: 'migration-v2.sql' },
  { version: 3, file: 'migration-v3.sql' },
  { version: 4, file: 'migration-v4.sql' },
  { version: 5, file: 'migration-v5.sql' },
  { version: 6, file: 'migration-v6.sql' },
]

function migrationsDir(): string {
  return path.dirname(fileURLToPath(import.meta.url))
}

export function resolveDbPath(override?: string): string {
  return override ?? process.env['ARIA_DB_PATH'] ?? DEFAULT_DB_PATH
}

export function openDatabase(options: DbOptions = {}): SqliteDb {
  const file = resolveDbPath(options.path)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  // Congelamiento final (auditoría 360): colisiones panel+overlay esperan
  // hasta 5s en vez de fallar con SQLITE_BUSY y perder consolidación.
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')
  // sqlite-vec ships prebuilt loadable extensions for this platform;
  // no C/C++ toolchain is required.
  db.loadExtension(getLoadablePath())
  migrate(db)
  return db
}

export function migrate(db: SqliteDb): void {
  const current = Number(db.pragma('user_version', { simple: true }))
  for (const migration of MIGRATIONS) {
    if (current >= migration.version) continue
    const sql = fs.readFileSync(path.join(migrationsDir(), migration.file), 'utf8')
    const apply = db.transaction(() => {
      db.exec(sql)
      db.pragma(`user_version = ${migration.version}`)
    })
    apply()
  }
}

export const MEMORY_DATA_TABLES = [
  'user_core_profile',
  'people',
  'episodic_memory',
  'vec_episodic_map',
  'cold_forensic_store',
  'forensic_fts_map',
  'task_context',
  'stylometry_ledger',
  'interlocutor_graph',
  'aspirations_ledger',
  'tool_audit_log',
] as const

export const MEMORY_INDEX_TABLES = [
  'episodic_fts',
  'vec_episodic',
  'forensic_fts',
] as const

export type MemoryRowCounts = Record<typeof MEMORY_DATA_TABLES[number] | typeof MEMORY_INDEX_TABLES[number], number>

export interface FactoryResetReport {
  userVersion: number
  before: MemoryRowCounts
  after: MemoryRowCounts
}

function countTable(db: SqliteDb, table: string): number {
  return Number((db.prepare(`SELECT COUNT(*) AS total FROM "${table}"`).get() as { total: number }).total)
}

export function memoryRowCounts(db: SqliteDb): MemoryRowCounts {
  const counts = {} as MemoryRowCounts
  for (const table of [...MEMORY_DATA_TABLES, ...MEMORY_INDEX_TABLES]) {
    counts[table] = countTable(db, table)
  }
  return counts
}

/**
 * Destructive, schema-preserving reset for the owner only.
 *
 * All logical rows are removed in one transaction. The contentless forensic
 * FTS index and sqlite-vec table need explicit maintenance because neither is
 * an ordinary external-content table. VACUUM is deliberately outside the
 * transaction: deletion is atomic, while file compaction is best-effort and
 * must not turn a completed reset into a partial state.
 */
export function factoryResetMemory(db: SqliteDb): FactoryResetReport {
  const userVersion = Number(db.pragma('user_version', { simple: true }))
  if (userVersion !== 6) {
    throw new Error(`factory reset requires schema user_version=6, got ${userVersion}`)
  }

  const before = memoryRowCounts(db)
  const reset = db.transaction(() => {
    // Contentless FTS5 has no source table from which a DELETE trigger can
    // rebuild its rows; delete-all is the documented maintenance command.
    db.prepare("INSERT INTO forensic_fts(forensic_fts) VALUES ('delete-all')").run()
    db.prepare('DELETE FROM forensic_fts_map').run()
    db.prepare('DELETE FROM cold_forensic_store').run()

    // sqlite-vec has an implicit rowid table plus an application mapping.
    db.prepare('DELETE FROM vec_episodic').run()
    db.prepare('DELETE FROM vec_episodic_map').run()
    // These deletes fire trg_episodic_ad and keep external-content FTS5 exact.
    db.prepare('DELETE FROM episodic_memory').run()

    for (const table of [
      'task_context',
      'stylometry_ledger',
      'interlocutor_graph',
      'aspirations_ledger',
      'user_core_profile',
      'people',
    ]) {
      db.prepare(`DELETE FROM "${table}"`).run()
    }
  })
  reset()

  // WAL checkpoint before VACUUM keeps the physical file compact without
  // changing schema version or requiring a second database connection.
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.exec('VACUUM')
  db.pragma('optimize')

  const after = memoryRowCounts(db)
  const finalVersion = Number(db.pragma('user_version', { simple: true }))
  if (finalVersion !== 6) {
    throw new Error(`factory reset changed schema user_version to ${finalVersion}`)
  }
  return { userVersion: finalVersion, before, after }
}
