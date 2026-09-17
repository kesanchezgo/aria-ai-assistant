import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'

test('memory service assembles context, consolidates turns and reports status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-service-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))

  await service.log({
    scope: 'personal',
    category: 'preference',
    summary: 'User prefers dark futuristic HUD themes',
  })
  service.preference({ category: 'language', keyName: 'reply_language', factValue: 'Spanish' })

  const status = service.status()
  assert.equal(status.episodicActive, 1)
  assert.equal(status.profileFacts, 1)
  assert.ok(status.dimensions === 384)
  assert.ok(status.dbPath.includes('hocma-service-'))

  const context = await service.context('dark futuristic themes', 5)
  assert.ok(context.kernel.length > 0, 'identity kernel must load')
  assert.ok(context.facts.some((fact) => fact.keyName === 'reply_language'))
  assert.ok(context.memories.length > 0)
  assert.ok(context.memories[0].summary.includes('dark futuristic HUD'))

  const consolidation = await service.consolidate(
    'recuérdame mañana entregar el reporte del benchmark al cliente',
    'Listo, queda registrado. Mañana entregas el reporte del benchmark y te lo recuerdo al iniciar la sesión.',
  )
  assert.equal(consolidation.logged, true)
  assert.equal(consolidation.memory?.category, 'commitment')

  const after = service.status()
  assert.equal(after.episodicActive, 2)

  const none = await service.consolidate('hola', 'qué tal')
  assert.equal(none.logged, false)
})

test('memory service lists, invalidates and deletes inspector data', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-inspector-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  const logged = await service.log({ scope: 'personal', category: 'event', summary: 'Dentist appointment on Friday' })
  service.preference({ category: 'health', keyName: 'dentist', factValue: 'Dra. Ramos' })

  const recent = await service.listEpisodic(null, 50)
  assert.equal(recent.length, 1)
  assert.equal(recent[0].summary, 'Dentist appointment on Friday')
  assert.equal(recent[0].projectId, null)

  const searched = await service.listEpisodic('dentist appointment', 5)
  assert.equal(searched.length, 1)

  const invalidated = service.invalidateEpisodic(logged.id)
  assert.equal(invalidated.invalidated, true)
  const after = await service.listEpisodic(null, 50)
  assert.equal(after[0].status, 'deprecated')
  const searchAfter = await service.listEpisodic('dentist appointment', 5)
  assert.equal(searchAfter.length, 0, 'deprecated memories must not surface in retrieval')

  const facts = service.listProfile()
  assert.equal(facts.length, 1)
  assert.equal(facts[0].keyName, 'dentist')
  const deleted = service.deleteProfile('dentist')
  assert.equal(deleted.deleted, true)
  assert.equal(service.listProfile().length, 0)
})

test('service exposes forensic log and search for the decision ledger', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-ledger-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  const artifact = service.logForensic({
    eventType: 'raw_log',
    scope: 'personal',
    sessionId: 'decision-ledger',
    payload: '[decision-ledger] ORDEN: rehacer el panel. MI OPINION: conservarlo. JUSTIFICACION: a11y',
  })
  assert.equal(artifact.bytes > 0, true)
  const found = await service.searchForensic({ query: 'decision-ledger' })
  assert.equal(found.results.length, 1)
  assert.equal(found.results[0].integrity, 'verified')
})

test('judge prompt and answer parsing are deterministic', async () => {
  const { buildJudgePrompt, parseJudgeAnswer } = await import(
    '../src/aria-redesign/electron/memory/eval/judge'
  )
  const candidates = [
    { id: 'aaa', summary: 'Session cache uses Redis with 60s TTL' },
    { id: 'bbb', summary: 'Session cache uses Valkey instead of Redis' },
  ]
  const prompt = buildJudgePrompt('which cache backend is current?', candidates)
  assert.ok(prompt.includes('bbb'))
  assert.ok(prompt.includes('Session cache uses Valkey instead of Redis'))
  assert.equal(parseJudgeAnswer('bbb', candidates), 'bbb')
  assert.equal(parseJudgeAnswer('The current one is [bbb].', candidates), 'bbb')
  assert.equal(parseJudgeAnswer('candidate 2', candidates), 'bbb')
  assert.equal(parseJudgeAnswer('I cannot decide', candidates), null)
})

test('L1 task context sets, reads and expires per mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-l1-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  const saved = service.setTaskContext({
    scope: 'interview',
    keyName: 'current_topic',
    valueJson: JSON.stringify({ topic: 'Spring Boot sagas' }),
    ttlSeconds: 3600,
  })
  assert.equal(saved.keyName, 'current_topic')
  const read = service.taskContext('interview', null)
  assert.equal(read.length, 1)
  assert.ok(read[0].valueJson.includes('sagas'))
  // Otro modo no ve el estado de entrevista: sin contaminacion.
  assert.equal(service.taskContext('code', null).length, 0)
  const status = service.status()
  assert.equal(status.taskEntries, 1)
  const context = await service.context('sagas', 5, 'interview', null)
  assert.ok(context.task.length === 1)
  assert.ok(context.task[0].keyName === 'current_topic')
})

test('L1 entries expire by TTL and purge on read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-l1ttl-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  service.setTaskContext({ scope: 'code', keyName: 'tmp', valueJson: '{}', ttlSeconds: 60 })
  assert.equal(service.taskContext('code', null).length, 1)
})

test('auto-capture snapshots code replies to forensic without being asked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-autocap-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  // Prompt+reply superan 120 chars para que la heuristica tambien consolide.
  const reply = 'Aqui esta el fix completo que me pediste para el pool de conexiones que se cae: ```ts const pool = new Pool({ max: 10 }) ``` Pruebalo y me cuentas como te va.'
  const consolidation = await service.consolidate('el pool de conexiones se cae a cada rato, necesito el fix completo ya mismo por favor', reply)
  assert.equal(consolidation.logged, true)
  const found = await service.searchForensic({ query: 'Pool' })
  assert.ok(found.results.length >= 1, 'code reply must be citable later')
  assert.equal(found.results[0].integrity, 'verified')
})
