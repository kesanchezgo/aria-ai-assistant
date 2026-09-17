import { openDatabase } from '../src/aria-redesign/electron/memory/db'

async function main(): Promise<void> {
  const db = openDatabase({})
  console.log('db path OK, user_version =', String(db.pragma('user_version', { simple: true })))
  const tables = (db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table') ORDER BY name").all() as Array<{ name: string }>)
    .map((r) => r.name)
  console.log('TABLES:', tables.join(','))
  for (const t of ['vec_episodic', 'episodic_fts', 'forensic_fts']) {
    try {
      const row = db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }
      console.log(`${t}: OK count=${row.n}`)
    } catch (e) {
      console.log(`${t}: FAIL ${(e as Error).message}`)
    }
  }
  for (const t of ['trg_episodic_ai', 'trg_episodic_ad', 'trg_episodic_au']) {
    const row = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name=?").get(t) as { n: number }
    console.log(`${t}: ${row.n === 1 ? 'ACTIVE' : 'MISSING'}`)
  }
  for (const t of ['stylometry_ledger', 'interlocutor_graph', 'aspirations_ledger']) {
    const row = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(t) as { n: number }
    console.log(`${t}: ${row.n === 1 ? 'EXISTS' : 'MISSING'}`)
    if (row.n === 1) {
      const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?").all(t) as Array<{ name: string }>
      console.log(`  indexes: ${idx.map((i) => i.name).join(',') || '(none)'}`)
    }
  }
  const people = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='people'").get() as { n: number }
  console.log(`people (legacy): ${people.n === 1 ? 'EXISTS' : 'MISSING'}`)
  try {
    const counts = {
      episodic: (db.prepare('SELECT count(*) AS n FROM episodic_memory').get() as { n: number }).n,
      profile: (db.prepare('SELECT count(*) AS n FROM user_core_profile').get() as { n: number }).n,
      forensic: (db.prepare('SELECT count(*) AS n FROM cold_forensic_store').get() as { n: number }).n,
      task: (db.prepare('SELECT count(*) AS n FROM task_context').get() as { n: number }).n,
    }
    console.log('ROWS:', JSON.stringify(counts))
  } catch (e) {
    console.log('ROWS FAIL', (e as Error).message)
  }
  db.close()
}

main().catch((e) => { console.error('AUDIT-FAIL', e); process.exit(1) })
