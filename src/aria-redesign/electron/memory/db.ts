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
const MIGRATIONS: readonly Migration[] = [{ version: 1, file: 'schema.sql' }]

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
