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
