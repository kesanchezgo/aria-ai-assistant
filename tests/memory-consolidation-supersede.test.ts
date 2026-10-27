// Regresión: la consolidación automática (service.consolidate) deduplica
// semánticamente. Un turno que repite una decisión ya almacenada marca el
// episodio activo previo de la misma categoría como superseded
// (invalidated_by = nuevo id) dentro de la misma transacción, en vez de
// acumular duplicados semánticamente equivalentes. El supersede es opt-in
// desde la consolidación (semanticSupersede: true) y los guards de tenant
// (categoría, estado activo, operador) viven en tools.logEpisodicMemory.
// Corre con el runner oficial: scripts/run-memory-tests.js (node --test)
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'

function tempDbPath(): string {
  return path.join(os.tmpdir(), `kiva-consol-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`)
}

// Turno con lenguaje de decisión (>120 chars combinados) para que
// heuristicConsolidationCandidate produzca un episodio 'decision'.
const DECISION_PROMPT = 'Para la importacion masiva del catalogo, ¿que arquitectura usamos?'
const DECISION_REPLY =
  'Decidimos que la importacion masiva del catalogo usara sqlite-vec con particiones por tenant ' +
  'y un indice híbrido BM25+vector; el job corre nocturno y reintentara los lotes fallidos dos veces.'

// Turno de compromiso: categoria DISTINTA (commitment), no debe supersedear
// la decision anterior aunque la similitud textual sea razonable.
const COMMITMENT_PROMPT = 'Recuerdame la fecha limite del catalogo'
const COMMITMENT_REPLY =
  'Te lo apunto: la entrega del catalogo es el viernes 30, mañana pasado mañana queda corto ' +
  'para las pruebas de carga, asi que el deadline de entrega el viernes se mantiene firme.'

test('consolidación: repetir la misma decisión supersedeando el episodio activo previo', async () => {
  const dbPath = tempDbPath()
  const db = openDatabase({ path: dbPath })
  const embedder = new HashingEmbedder()
  const retriever = new HybridRetriever(db, embedder)
  const service = new MemoryService(db, embedder, retriever, dbPath, { active_operator: 'owner' })

  // Turno 1: la decisión entra como episodio activo
  const first = await service.consolidate(DECISION_PROMPT, DECISION_REPLY)
  assert.equal(first.logged, true, 'el turno de decisión consolida un episodio')
  assert.ok(first.memory?.id, 'episodio con id')

  // Turno 2: MISMA decisión reconsolidada — el episodio previo queda superseded
  const second = await service.consolidate(DECISION_PROMPT, DECISION_REPLY)
  assert.equal(second.logged, true)
  assert.ok(second.memory?.id && second.memory.id !== first.memory!.id, 'el segundo turno crea su propio episodio')

  const firstRow = db.prepare(
    'SELECT status, invalidated_by FROM episodic_memory WHERE id = ?',
  ).get(first.memory!.id) as { status: string; invalidated_by: string | null }
  const secondRow = db.prepare(
    'SELECT status FROM episodic_memory WHERE id = ?',
  ).get(second.memory!.id) as { status: string }

  assert.equal(firstRow.status, 'superseded', 'el episodio duplicado previo queda superseded')
  assert.equal(firstRow.invalidated_by, second.memory!.id, 'invalidated_by apunta al episodio nuevo')
  assert.equal(secondRow.status, 'active', 'el episodio nuevo queda activo')

  // Control: categoría distinta NO supersede por similitud
  const third = await service.consolidate(COMMITMENT_PROMPT, COMMITMENT_REPLY)
  if (third.logged && third.memory?.id) {
    const secondAfter = db.prepare(
      'SELECT status FROM episodic_memory WHERE id = ?',
    ).get(second.memory!.id) as { status: string }
    assert.equal(secondAfter.status, 'active', 'un episodio de otra categoría no toca el activo')
  }

  db.close()
})
