'use strict'

/* Electron-as-Node + --import tsx. Only synthetic DBs passed by the parent.
 * No model initialization except the real IPC open probe (which must fail
 * before embedding initialization for locked/corrupt DB fixtures).
 */
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { performance } = require('node:perf_hooks')

async function main() {
  const [mode, file, label] = process.argv.slice(2)
  if (!['writer', 'crash', 'recover', 'lock', 'ipc-probe', 'truncate-recover'].includes(mode) || !file || !path.isAbsolute(file)) {
    throw new Error('Expected worker mode and absolute synthetic DB path')
  }
  if (!path.basename(path.dirname(file)).startsWith('operational-')) {
    throw new Error('Refusing DB outside an operational fixture directory')
  }
  const memoryDir = path.resolve(__dirname, '../src/aria-redesign/electron/memory')
  const load = (name) => import(pathToFileURL(path.join(memoryDir, name)).href)
  const [{ openDatabase }, { MemoryService, getMemoryService, resetMemoryService }, { HashingEmbedder }, { HybridRetriever }] =
    await Promise.all([load('db.ts'), load('service.ts'), load('embeddings.ts'), load('retrieval.ts')])
  const commands = []
  const waiters = new Set()
  const receive = (message) => {
    if (message && typeof message.type === 'string') {
      commands.push(message.type)
      for (const check of waiters) check()
    }
  }
  process.on('message', receive)
  const send = (message) => new Promise((resolve, reject) => {
    if (!process.connected) { reject(new Error('Parent IPC disconnected')); return }
    process.send({ ...message, pid: process.pid }, (error) => error ? reject(error) : resolve())
  })
  const wait = (type) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`Timed out waiting for ${type}`)), 18000)
    function finish(error) {
      clearTimeout(timer)
      waiters.delete(check)
      if (error) reject(error)
      else resolve()
    }
    function check() {
      const index = commands.indexOf(type)
      if (index >= 0) { commands.splice(index, 1); finish() }
    }
    waiters.add(check)
    check()
  })
  let db
  let service
  let singleton
  const previousDbPath = process.env.ARIA_DB_PATH
  const deadline = setTimeout(() => process.exit(124), 23000)
  try {
    if (mode === 'ipc-probe') {
      process.env.ARIA_DB_PATH = file
      resetMemoryService()
      const { registerMemoryIpc } = await load('ipc.ts')
      const handlers = new Map()
      registerMemoryIpc({ handle: (name, handler) => handlers.set(name, handler) })
      const begin = performance.now()
      const response = await handlers.get('aria:memory-status')(null)
      const elapsedMs = performance.now() - begin
      if (response.ok) singleton = await getMemoryService()
      // This is the production guard's response, not a locally fabricated catch.
      await send({ type: 'handled', response, elapsedMs, handler: 'aria:memory-status', realGuard: true })
      return
    }
    if (mode === 'truncate-recover') {
      try {
        db = openDatabase({ path: file })
        const integrity = db.pragma('integrity_check', { simple: true })
        const task = db.prepare("SELECT value_json FROM task_context WHERE key_name='survivor'").get()
        await send({ type: 'recovery', recovered: integrity === 'ok' && task?.value_json === '{"value":96}', integrity })
      } catch (error) {
        await send({ type: 'recovery', recovered: false, error: { name: error.name, code: error.code, message: String(error.message).slice(0, 600) } })
      }
      return
    }
    db = openDatabase({ path: file })
    const embedder = new HashingEmbedder()
    const retriever = new HybridRetriever(db, embedder, 60, true)
    service = Reflect.construct(MemoryService, [db, embedder, retriever, file])
    if (mode === 'lock') {
      db.pragma('wal_checkpoint(TRUNCATE)')
      const journalMode = db.pragma('journal_mode = DELETE', { simple: true })
      db.exec('BEGIN EXCLUSIVE')
      await send({ type: 'locked', journalMode, inTransaction: db.inTransaction })
      await wait('release')
      db.exec('ROLLBACK')
      await send({ type: 'released' })
      return
    }
    if (mode === 'writer') {
      if (!['A', 'B'].includes(label)) throw new Error('Invalid writer label')
      await send({ type: 'ready' })
      await wait('go')
      const begin = performance.now()
      if (label === 'A') {
        db.exec('BEGIN IMMEDIATE')
        service.setTaskContext({ scope: 'code', keyName: 'A-0', valueJson: JSON.stringify({ writer: 'A', i: 0 }) })
        await send({ type: 'locked', inTransaction: db.inTransaction })
        await wait('release')
      } else {
        await send({ type: 'attempting' })
        db.exec('BEGIN IMMEDIATE')
      }
      const lockWaitMs = performance.now() - begin
      for (let i = 0; i < 40; i++) {
        service.setTaskContext({ scope: 'code', keyName: `${label}-${i}`, valueJson: JSON.stringify({ writer: label, i }) })
        service.logForensic({ eventType: 'raw_log', sessionId: label, payload: `CONCURRENTFIXTURE OPWRITE${label}${i} committed` })
      }
      db.exec('COMMIT')
      await send({ type: 'written', writer: label, l1: 40, l3: 40, lockWaitMs, committed: !db.inTransaction })
      return
    }
    if (mode === 'crash') {
      db.pragma('wal_autocheckpoint = 0')
      db.pragma('synchronous = FULL')
      service.setTaskContext({ scope: 'code', keyName: 'crash-committed', valueJson: '{"value":75}' })
      const artifact = service.logForensic({ eventType: 'raw_log', sessionId: 'crash75', payload: 'CRASHWALFIXTURE75 committed forensic data' })
      await send({ type: 'committed', artifact, journalMode: db.pragma('journal_mode', { simple: true }),
        walBytes: fs.statSync(`${file}-wal`).size, inTransaction: db.inTransaction, dbOpen: db.open })
      // Deliberate hard process exit, bypassing the finally block and SQLite close.
      process.exit(75)
    }
    if (mode === 'recover') {
      const task = service.taskContext('code')
      const forensic = service.searchForensicSync({ query: 'CRASHWALFIXTURE75', maxChars: 1000 }).results
      await send({ type: 'recovered', integrity: db.pragma('integrity_check', { simple: true }),
        foreignKeys: db.pragma('foreign_key_check'), task,
        taskExact: task.length === 1 && task[0].keyName === 'crash-committed' && task[0].valueJson === '{"value":75}',
        forensicExact: forensic.length === 1 && forensic[0].content === 'CRASHWALFIXTURE75 committed forensic data' && forensic[0].integrity === 'verified',
        forensic: forensic.map((hit) => ({ id: hit.id, integrity: hit.integrity })) })
    }
  } finally {
    try {
      if (db?.inTransaction) db.exec('ROLLBACK')
      if (service) await service.close()
      else if (db?.open) db.close()
      if (singleton) await singleton.close()
    } finally {
      resetMemoryService()
      if (previousDbPath === undefined) delete process.env.ARIA_DB_PATH
      else process.env.ARIA_DB_PATH = previousDbPath
      process.removeListener('message', receive)
      clearTimeout(deadline)
    }
  }
}

if (require.main === module) {
  main().then(() => {
    if (process.connected) process.disconnect()
    process.exit(0)
  }, (error) => {
    const message = { type: 'error', error: { name: error?.name, code: error?.code, message: String(error?.message ?? error).slice(0, 600) } }
    if (process.connected) process.send(message, () => process.exit(1))
    else process.exit(1)
  })
}
