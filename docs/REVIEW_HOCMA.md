# Revisión senior de la especificación HOCMA (docs/)

Revisión de ingeniería sobre los documentos generados originalmente por otra IA,
con las correcciones aplicadas en la implementación (`src/aria-redesign/electron/memory/`).

## Veredicto general

La arquitectura es sólida y publicable en su núcleo: jerarquía L0–L3, recuperación
híbrida BM25 + vectorial con Reciprocal Rank Fusion (k=60), grafo causal con
`supersedes_id` y almacén forense inmutable. Eso la distingue de un RAG vanilla y
la alinea con la frontera (MemGPT, HippoRAG, A-MEM, Mem0, Zep). La revisión
encontró bugs de esquema, dos falsedades operativas y un gap conceptual que se
corrigen aquí y en el código.

## Hallazgos por documento

### SCHEMA.md — 7 hallazgos
1. FTS5 sin trigger `AFTER UPDATE`. Corrección: episodic es append-only
   (supersede, nunca update de texto) + trigger defensivo `trg_episodic_au`.
2. `invalidated_by` mencionado en ARCHITECTURE.md pero ausente del DDL. Añadido.
3. `vec0` con `id TEXT PRIMARY KEY` solo funciona en sqlite-vec reciente;
   versiones 0.1.x exigen rowid entero. Corrección: tabla de mapeo
   `vec_episodic_map(vec_rowid, memory_id)` — a prueba de upgrades.
4. `raw_payload TEXT` vs Zstandard en ARCHITECTURE.md (incoherente). Corrección:
   `BLOB` + Brotli nativo de Node (sin dependencias nativas, umbral 1 KiB).
5. `search_forensic_store` con LIKE sobre payloads era O(n). Corrección: FTS5
   propio (`forensic_fts`) + tabla de mapeo (`forensic_fts_map`) porque en FTS5
   contentless solo `rowid` es recuperable, no las columnas.
6. Piping de SCHEMA.md a sqlite3: frágil. Corrección: `schema.sql` real +
   migraciones versionadas con `PRAGMA user_version` en `db.ts`.
7. `episodic_memory` sin `session_id`, `author` ni categorías personales.
   Añadidos: `scope (workspace|personal|research)`, `author`, y categorías
   personales (`conversation`, `commitment`, `advice`, `people`, `preference`,
   `event`) junto a las técnicas originales.

### SETUP_AND_OPERATIONS.md — 2 falsedades
- `npx @xenova/transformers download` no existe como CLI; el modelo se descarga
  en el primer uso de `@huggingface/transformers` (cache en `~/.aria/models`).
- "Compilador C/C++ requerido": falso; sqlite-vec distribuye extensiones
  precompiladas y `better-sqlite3` trae binarios para Node 24 / Electron.

### PIPELINE_IMPLEMENTATION.md — 4 riesgos
1. `while(true)` sin tope → `MAX_TOOL_ITERATIONS = 8` + `ToolLoopError` tipado.
2. Presupuestos sin tokenizer → `gpt-tokenizer` (o200k_base) y medición real.
3. Consolidación asíncrona: requiere extracción LLM, dedup y cola persistente.
   Implementado el fallback heurístico determinista
   (`heuristicConsolidationCandidate`) y el hook para consolidador LLM.
4. Intent Classifier "¿requiere memoria?": eliminado del flujo. La recuperación
   local cuesta <10 ms; clasificar añade un modo de fallo sin ahorro real.
   Siempre se recupera y el presupuesto limita la inyección.

## Gap conceptual corregido

El DDL original asumía un agente de código. Kiva es un gemelo digital de una
persona: se generalizó `project_id` → `scope`, se añadieron categorías
personales, grafo social mínimo (`people`) y la separación entre kernel de
identidad estable (`identity-kernel.es.md`, voz/valores/protocolo) y memoria
dinámica (`user_core_profile` + `episodic_memory`). Pendiente F5: política de
divulgación a terceros integrada en la UI y protocolo de consentimiento.

## Estado de implementación (F1+F2 completadas)

- `db.ts`: apertura + carga sqlite-vec precompilada + migraciones versionadas.
- `embeddings.ts`: `OnnxEmbedder` (all-MiniLM-L6-v2 q8, 384 dims, CPU local)
  + `HashingEmbedder` determinista para tests/CI offline.
- `retrieval.ts`: BM25 (FTS5) + KNN (sqlite-vec) fusionados con RRF k=60,
  filtros por scope, proyecto y rango temporal.
- `tools.ts`: 4 tools con validación zod y JSON Schema para tool-calling:
  `log_episodic_memory`, `update_user_preference`, `search_episodic_memory`,
  `search_forensic_store` + `logForensicArtifact` (spill L0→L3).
- `orchestrator.ts`: presupuesto de tokens (2k/4k/22k), poda con spill forense,
  ensamblado de system prompt (identidad + perfil + compromisos + recuerdos),
  bucle de tools acotado.
- Pruebas: `tests/memory-engine.test.ts` — 9/9 verdes (supersede chain, RRF
  exacto, integridad hash forense, upsert, poda, bucle con tools, cap).
- Smoke ONNX real: `npm run smoke:embeddings` — 384 dims; similitud paráfrasis
  0.75 vs. ruido 0.04.

## Próximas fases

- F3: integración con Electron main (IPC) e inyección en ambos proveedores.
- F4: artefactos de research (DS-Mem500, baselines, métricas TC-Acc/FFR/RTE,
  ablations y significancia estadística) + `refs.bib` verificado.
- F5: identidad operativa end-to-end + divulgación a terceros.
- F6: voz + avatar, replicación de DB, runtime holográfico.
