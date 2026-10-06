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
  // ── mutación/borrado/supersede cruzado entre operadores: SIEMPRE lanza ──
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

  // alice sigue pudiendo invalidar lo SUYO
  service.setTenantContext(tenant('alice'))
  assert.doesNotThrow(
    () => service.invalidateEpisodic(aliceEpisodeId),
    'alice SÍ puede invalidar su propia memoria',
  )

  // ── alice sigue viendo lo suyo ──
  const ownHybrid = await retriever.search(MARKER, { limit: 10, activeOperator: 'alice' })
  const ownHits = ownHybrid.filter((r) => r.summary.includes(MARKER))
  assert.ok(ownHits.length >= 1, 'alice sigue viendo sus propias memorias')

  db.close()
})
