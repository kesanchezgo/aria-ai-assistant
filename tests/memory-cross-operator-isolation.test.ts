// Regresión de aislamiento multi-operador ESTRICTO (review 2026-10-05):
// un operador secundario 'bob' NO debe recuperar memorias creadas por otro
// operador 'alice', ni siquiera si son PUBLIC_LEGACY (los tiers de legado
// aplican únicamente al Creador) — fuga reproducida antes del fix.
// También cubre la mutación/borrado/supersede cruzado entre operadores.
// Corre con el runner oficial: scripts/run-memory-tests.js (node --test)
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import type { MemoryTenantConfig } from '../src/aria-redesign/electron/memory/tenant'

const MARKER = 'ENTREGA-ALICE-SECRETA-7731'

function tempDbPath(): string {
  return path.join(os.tmpdir(), `kiva-iso-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`)
}

test('aislamiento estricto: bob no recupera ni muta memorias de alice', async () => {
  const embedder = new HashingEmbedder()
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const retriever = new HybridRetriever(db, embedder)
  // el service crea sus propios MemoryTools con el contexto de tenant vigente:
  // TODAS las escrituras y mutaciones pasan por él
  const service = new MemoryService(db, embedder, retriever, dbPath, { active_operator: 'owner' })

  const tenant = (operator: string): Partial<MemoryTenantConfig> => ({ active_operator: operator })

  // ── escritura del agente: id propagado y memoria CONFIDENTIAL ──
  // (executeAgentTool con log_episodic_memory; dynamic-import del service)
    // mismos args que construye el caso log_episodic_memory de tools-agent
  const agentWrite = (await service.log({
    category: 'decision', summary: `Decisión del agente para alice: ${MARKER}`,
    privacyTier: 'CONFIDENTIAL_VAULT',
  })) as { id?: string }
  const agentWriteId = agentWrite.id
  assert.ok(!!agentWrite.id, 'escritura del agente sin id')
  const agentRow = db.prepare(
    "SELECT privacy_tier, subject_type, operator_id FROM episodic_memory WHERE summary LIKE '%Decisión del agente para alice%' ORDER BY timestamp DESC LIMIT 1",
  ).get() as { privacy_tier: string; subject_type: string; operator_id: string } | undefined
  assert.equal(agentRow?.privacy_tier, 'CONFIDENTIAL_VAULT', `la escritura del agente nace confidencial — storage=${JSON.stringify(agentRow)}`)
  // KIVA (el agente) escribe en la memoria del CREADOR
  assert.equal(agentRow?.subject_type, 'CREATOR')
  assert.equal(agentRow?.operator_id, 'owner')


  // fila LEGADA simulada: alice con PUBLIC_LEGACY directamente en la DB
  // (datos previos al fix de escritura — la corrección de VISIBILIDAD debe
  // ocultarlos igualmente)
  db.prepare(
    `INSERT INTO episodic_memory (id, scope, project_id, session_id, author, category, summary, rationale, status, subject_type, operator_id, privacy_tier, is_immutable, timestamp)
     VALUES (?, 'personal', NULL, 'legacy', 'user', 'decision', ?, NULL, 'active', 'OPERATOR', 'alice', 'PUBLIC_LEGACY', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
  ).run(`legacy-alice-${Date.now()}`, `Memoria legada pública de alice: ${MARKER}`)

  // ── alice inserta un recuerdo personal episódico SIMILAR al legado ──
  // (misma categoría + similitud semántica alta → el supersede semántico
  // marca el legado como superseded/invalidated_by, auditable sin borrado)
  service.setTenantContext(tenant('alice'))
  const logged = (await service.log({
    category: 'decision',
    summary: `Memoria legada pública de alice: ${MARKER}`,
    privacyTier: 'PUBLIC_LEGACY',
    semanticSupersede: true, // explícitamente público: el fix de escritura debe forzar CONFIDENTIAL
  })) as { data?: { id?: string } } | { id?: string }
  const aliceEpisodeId = ('data' in logged ? logged.data?.id : (logged as { id?: string }).id) ?? ''

  // fila LEGADA del CREADOR pública: esta SÍ es visible para operadores
  // (diseño) — el fix no debe sobre-aislar el contexto del dueño
  db.prepare(
    `INSERT INTO episodic_memory (id, scope, project_id, session_id, author, category, summary, rationale, status, subject_type, operator_id, privacy_tier, is_immutable, timestamp)
     VALUES (?, 'personal', NULL, 'legacy', 'user', 'fact', ?, NULL, 'active', 'CREATOR', 'owner', 'PUBLIC_LEGACY', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
  ).run(`legacy-creator-${Date.now()}`, 'Preferencia del creador visible a operadores')

  // ── bob busca ──
  service.setTenantContext(tenant('bob'))
  const hybrid = await retriever.search(MARKER, { limit: 10, activeOperator: 'bob' })
  const hybridHits = hybrid.filter((r) => r.summary.includes(MARKER) || r.summary.includes('alice'))
  assert.equal(hybridHits.length, 0, `bob NO debe recibir filas de alice por híbrido: ${JSON.stringify(hybridHits.map((h) => h.summary))}`)

  const lexical = retriever.lexicalSearch(MARKER, { activeOperator: 'bob' }, 10)
  const lexicalHits = lexical.filter((r) => r.summary.includes(MARKER) || r.summary.includes('alice'))
  assert.equal(lexicalHits.length, 0, `bob NO debe recibir filas de alice por léxico: ${JSON.stringify(lexicalHits.map((h) => h.summary))}`)

  // el público del CREADOR sigue visible para bob (no sobre-aislar)
  const creatorVisible = await retriever.search('Preferencia del creador visible a operadores', { limit: 10, activeOperator: 'bob' })
  assert.ok(
    creatorVisible.some((r) => r.summary.includes('Preferencia del creador')),
    'bob sigue viendo el contexto público del creador (diseño)',
  )

  // la memoria NUEVA de alice se guarda CONFIDENTIAL_VAULT (nunca hereda PUBLIC)
  const stored = db.prepare(
    "SELECT privacy_tier FROM episodic_memory WHERE summary LIKE '%ENTREGA-ALICE-SECRETA-7731%' AND id = ?",
  ).get(aliceEpisodeId) as { privacy_tier: string } | undefined
  assert.equal(stored?.privacy_tier, 'CONFIDENTIAL_VAULT', 'la escritura de un operador secundario nunca hereda PUBLIC_LEGACY')

  // ── supersede semántico: la misma decisión reformada supera a la anterior ──
  // ── auto-elevación por grafo de interlocutores: bloqueada ──
  service.setTenantContext(tenant('bob'))
  assert.throws(
    () => service.upsertInterlocutor({ name: 'bob', relationType: 'family', trustScore: 0.95 }),
    /cannot modify the interlocutor trust graph/,
    'bob NO puede concederse trust familiar a sí mismo',
  )
  service.setTenantContext(tenant('alice'))
  assert.throws(
    () => service.upsertInterlocutor({ name: 'bob', relationType: 'family', trustScore: 0.95 }),
    /cannot modify the interlocutor trust graph/,
    'alice (operadora secundaria) tampoco puede modificar el grafo',
  )

  // ── mutación/borrado/supersede cruzado entre operadores: SIEMPRE lanza ──
  service.setTenantContext(tenant('bob')) // volver a bob tras las pruebas de elevación
  assert.throws(
    () => service.invalidateEpisodic(aliceEpisodeId),
    /cannot mutate memory belonging to/,
    'bob NO puede invalidar la memoria de alice',
  )
  assert.throws(
    () => service.eraseEpisodic(aliceEpisodeId, 'acceptance-negative'),
    /cannot mutate memory belonging to/,
    'bob NO puede borrar la memoria de alice',
  )
  await assert.rejects(
    service.log({
      category: 'decision', summary: 'Supersede cruzado de bob', supersedesId: aliceEpisodeId,
    }),
    /cannot supersede memory belonging to/,
    'bob NO puede supersedear la memoria de alice',
  )

  // ── alice sigue viendo lo suyo (antes de invalidar) ──
  const ownHybrid = await retriever.search(MARKER, { limit: 10, activeOperator: 'alice' })
  const ownHits = ownHybrid.filter((r) => r.summary.includes(MARKER))
  assert.ok(ownHits.length >= 1, 'alice sigue viendo sus propias memorias')

  // alice sigue viendo e invalidando lo SUYO (cambio a alice)
  service.setTenantContext(tenant('alice'))

  // alice sigue pudiendo invalidar lo SUYO
  assert.doesNotThrow(
    () => service.invalidateEpisodic(aliceEpisodeId),
    'alice SÍ puede invalidar su propia memoria',
  )

  db.close()
})
