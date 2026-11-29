/**
 * Contratos de MemoryWorkbench contra un MemoryService real (revisión de
 * b36d3c9): los 4 desajustes IPC/SQLite que hacían fallar en silencio las
 * pestañas aunque tsc/eslint pasaran.
 *   (a) listEpisodic devuelve privacy_tier e is_immutable
 *   (b) taskContext() SIN scope devuelve las tareas creadas con expiresAt
 *   (c) searchForensic devuelve { results } con content y respeta el gate de
 *       tenant (scope personal solo alcanza al owner)
 *   (d) listAspirations incluye active, evolving Y achieved (>2 filas)
 * Corre con el runner oficial: scripts/run-memory-tests.js (Electron-as-Node).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'

function tempDbPath(): string {
  return path.join(os.tmpdir(), `kiva-wb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`)
}

const MARKER = 'WB-CONTRATO-9931'

test('(a) listEpisodic expone privacy_tier e is_immutable para los chips del inspector', async () => {
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const service = new MemoryService(db, new HashingEmbedder(), new HybridRetriever(db, new HashingEmbedder()), dbPath, { active_operator: 'owner' })
  const logged = await service.log({ category: 'decision', summary: `Memoria de contrato: ${MARKER}`, privacyTier: 'CONFIDENTIAL_VAULT' })
  assert.ok(logged)
  const rows = await service.listEpisodic(MARKER, 10)
  const hit = rows.find((r) => r.summary.includes(MARKER))
  assert.ok(hit, 'la memoria de contrato aparece en el listado')
  assert.equal(hit!.privacy_tier, 'CONFIDENTIAL_VAULT', 'privacy_tier presente para el chip del inspector')
  assert.equal(hit!.is_immutable, 0, 'is_immutable presente (SELLADA condicional)')
  db.close()
})

test('(b) taskContext() SIN scope devuelve las tareas vigentes con expiresAt', async () => {
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const service = new MemoryService(db, new HashingEmbedder(), new HybridRetriever(db, new HashingEmbedder()), dbPath, { active_operator: 'owner' })
  service.tools.setTaskContext({ scope: 'code', keyName: 'wb-tarea-a', valueJson: '{"value":"uno"}', ttlSeconds: 3600 })
  service.tools.setTaskContext({ scope: 'writing', keyName: 'wb-tarea-b', valueJson: '{"value":"dos"}', ttlSeconds: 7200 })
  // SIN scope (memoryTaskGet({}) del workbench): antes devolvía [] SIEMPRE
  const all = service.taskContext()
  assert.ok(all.length >= 2, `el listado sin scope devuelve las tareas de TODOS los alcances (${all.length})`)
  const withExpiry = all.find((t) => t.keyName === 'wb-tarea-a')
  assert.ok(withExpiry, 'tarea A presente')
  assert.ok(withExpiry!.expiresAt, 'expiresAt NO vacío (CADUCA · fecha en el workbench)')
  assert.ok(withExpiry!.expiresAt!.includes('T'), 'expiresAt es ISO')
  db.close()
})

test('(c) searchForensic devuelve { results } con content y respeta el gate de tenant', async () => {
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const service = new MemoryService(db, new HashingEmbedder(), new HybridRetriever(db, new HashingEmbedder()), dbPath, { active_operator: 'owner' })
  const sealed = service.logForensic({
    eventType: 'raw_log',
    scope: 'personal',
    sessionId: 'wb-forense',
    payload: `artefacto de contrato ${MARKER} con contenido verificable`,
  })
  assert.ok(sealed.id)
  // owner: results con content
  const own = service.searchForensicSync({ query: MARKER, maxChars: 4000 })
  assert.ok(Array.isArray(own.results) && own.results.length >= 1, 'results es ARRAY dentro del objeto')
  const hit = own.results[0]
  assert.ok(hit.content?.includes(MARKER), 'el texto verificado viaja en content (no payload_preview)')
  assert.ok(['verified', 'hash_mismatch', 'corrupt_payload'].includes(hit.integrity), 'integrity presente para el badge')
  // sin query: listado de últimos artefactos (schema ya no exige min(1))
  const list = service.searchForensicSync({ maxChars: 4000 })
  assert.ok(Array.isArray(list.results) && list.results.length >= 1, 'el listado SIN query funciona (query opcional)')

  // tenant: un operador secundario NO ve scope personal
  service.setTenantContext({ active_operator: 'mateo' })
  const filtered = service.searchForensicSync({ query: MARKER, maxChars: 4000 })
  assert.equal(filtered.results.length, 0, 'scope personal es invisible para un secundario')
  service.setTenantContext({ active_operator: 'owner' })
  db.close()
})

test('(d) listAspirations incluye active, evolving y achieved (más de 2 filas)', () => {
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const service = new MemoryService(db, new HashingEmbedder(), new HybridRetriever(db, new HashingEmbedder()), dbPath, { active_operator: 'owner' })
  service.addAspiration({ statement: 'aspiración activa de contrato', category: 'career', status: 'active' })
  service.addAspiration({ statement: 'aspiración en evolución de contrato', category: 'curiosity', status: 'evolving' })
  service.addAspiration({ statement: 'aspiración lograda de contrato', category: 'creative', status: 'achieved' })
  // resonant excluye achieved y limita: el LISTADO completo no (revisión R6)
  const list = service.listAspirations(50)
  const statuses = list.map((a) => a.status)
  assert.ok(statuses.includes('active') && statuses.includes('evolving') && statuses.includes('achieved'), `los tres estados presentes: ${statuses.join(',')}`)
  assert.ok(list.length >= 3, 'más de 2 filas (el teto resonant(query, 2) ya no aplica al listado)')

  // owner-only: un secundario no puede listar el ledger
  service.setTenantContext({ active_operator: 'stranger' })
  assert.throws(() => service.listAspirations(50), /owner-only/, 'el ledger es invisible para secundarios')
  db.close()
})
