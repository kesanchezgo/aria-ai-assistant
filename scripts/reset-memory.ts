import { factoryResetMemory, openDatabase, resolveDbPath } from '../src/aria-redesign/electron/memory/db'

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

function main(): void {
  const args = process.argv.slice(2)
  if (!args.includes('--confirm')) {
    console.error('[reset] REFUSED: destructive reset requires --confirm')
    console.error('[reset] Example: npm run reset:memory -- --confirm')
    process.exitCode = 2
    return
  }

  const dbPath = argValue(args, '--db-path')
  const db = openDatabase({ path: dbPath })
  try {
    console.log(`[reset] db_path=${resolveDbPath(dbPath)}`)
    const report = factoryResetMemory(db)
    console.log(`[reset] user_version=${report.userVersion}`)
    console.log(`[reset] before=${JSON.stringify(report.before)}`)
    console.log(`[reset] after=${JSON.stringify(report.after)}`)

    const remaining = Object.entries(report.after).filter(([, count]) => count !== 0)
    if (report.userVersion !== 6 || remaining.length > 0) {
      throw new Error(`reset verification failed: ${JSON.stringify({ userVersion: report.userVersion, remaining })}`)
    }
    console.log('[reset] status=PASS; schema preserved and all memory/index rows are empty')
  } finally {
    if (db.open) db.close()
  }
}

main()
