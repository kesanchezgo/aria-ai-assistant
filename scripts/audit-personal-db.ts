import { openDatabase, memoryRowCounts, resolveDbPath } from '../src/aria-redesign/electron/memory/db'

const CANARY_PATTERN = /DONTLEAK|CANARY|FIXTURE|REAL[-_ ]?USE|STRESS[-_ ]?100|MEMBENCH|HOCMA[-_ ]?TEST|KIVA[-_ ]?TEST/i

function collectSearchableRows(db: ReturnType<typeof openDatabase>): Array<{ table: string; id: string; text: string }> {
  const rows: Array<{ table: string; id: string; text: string }> = []
  const add = (table: string, id: unknown, values: unknown[]): void => {
    rows.push({ table, id: String(id), text: values.filter((value) => value !== null && value !== undefined).join(' ') })
  }

  for (const row of db.prepare('SELECT id, category, summary, rationale, project_id, session_id FROM episodic_memory').all() as Array<Record<string, unknown>>) {
    add('episodic_memory', row.id, [row.category, row.summary, row.rationale, row.project_id, row.session_id])
  }
  for (const row of db.prepare('SELECT id, event_type, session_id, project_id, file_path, metadata_json FROM cold_forensic_store').all() as Array<Record<string, unknown>>) {
    add('cold_forensic_store', row.id, [row.event_type, row.session_id, row.project_id, row.file_path, row.metadata_json])
  }
  for (const row of db.prepare('SELECT id, scope, project_id, operator_id, key_name, value_json FROM task_context').all() as Array<Record<string, unknown>>) {
    add('task_context', row.id, [row.scope, row.project_id, row.operator_id, row.key_name, row.value_json])
  }
  for (const row of db.prepare('SELECT id, window_start, window_end, filler_hits FROM stylometry_ledger').all() as Array<Record<string, unknown>>) {
    add('stylometry_ledger', row.id, [row.window_start, row.window_end, row.filler_hits])
  }
  for (const row of db.prepare('SELECT id, name, context_tag, relation_type, notes, friction_history FROM interlocutor_graph').all() as Array<Record<string, unknown>>) {
    add('interlocutor_graph', row.id, [row.name, row.context_tag, row.relation_type, row.notes, row.friction_history])
  }
  for (const row of db.prepare('SELECT id, category, statement, status, notes FROM aspirations_ledger').all() as Array<Record<string, unknown>>) {
    add('aspirations_ledger', row.id, [row.category, row.statement, row.status, row.notes])
  }
  for (const row of db.prepare('SELECT id, category, key_name, fact_value, source FROM user_core_profile').all() as Array<Record<string, unknown>>) {
    add('user_core_profile', row.id, [row.category, row.key_name, row.fact_value, row.source])
  }
  for (const row of db.prepare('SELECT id, display_name, relationship, notes FROM people').all() as Array<Record<string, unknown>>) {
    add('people', row.id, [row.display_name, row.relationship, row.notes])
  }
  return rows
}

function main(): void {
  const db = openDatabase({})
  try {
    const counts = memoryRowCounts(db)
    const version = Number(db.pragma('user_version', { simple: true }))
    const searchableRows = collectSearchableRows(db)
    const canaries = searchableRows
      .filter((row) => CANARY_PATTERN.test(row.text))
      .map(({ table, id, text }) => ({ table, id, text }))

    console.log(`[audit] db_path=${resolveDbPath()}`)
    console.log(`[audit] user_version=${version}`)
    console.log(`[audit] counts=${JSON.stringify(counts)}`)
    if (process.argv.includes('--show-rows')) console.log(`[audit] searchable_rows=${JSON.stringify(searchableRows)}`)
    console.log(`[audit] canary_matches=${JSON.stringify(canaries)}`)
    console.log(`[audit] schema_status=${version === 6 ? 'OK' : 'UNEXPECTED_VERSION'}`)
    console.log(`[audit] requested_zero=${['episodic_memory', 'cold_forensic_store', 'task_context', 'stylometry_ledger', 'interlocutor_graph', 'aspirations_ledger'].every((table) => counts[table] === 0)}`)

    if (counts.episodic_memory > 0 || counts.cold_forensic_store > 0 || counts.task_context > 0 || counts.stylometry_ledger > 0 || counts.interlocutor_graph > 0 || counts.aspirations_ledger > 0) {
      console.log('[audit] status=NOT_EMPTY')
    } else if (canaries.length > 0) {
      console.log('[audit] status=CANARY_MATCHES_FOUND')
    } else {
      console.log('[audit] status=EMPTY_WITH_NO_KNOWN_CANARY_MATCH')
    }
  } finally {
    if (db.open) db.close()
  }
}

main()
