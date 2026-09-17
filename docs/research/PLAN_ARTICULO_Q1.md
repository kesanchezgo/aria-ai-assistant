# Plan de artículos Q1/Q2 — KIVA/HOCMA

Objetivo: convertir el proyecto en 1-3 artículos indexados en Scopus.
Regla: toda referencia usada aquí fue verificada con la API de Scopus el
2026-09-13. La clave se usa por llamada/entorno y no se guarda en el repo.

## Actualización auditada — 2026-09-15

La auditoría de estrés posterior **no certifica 100/100 ni cierre de producción**.
Suite de memoria: **104/104 tests** (68 añadidos). Matriz de los 100 escenarios:
**58 PASS, 42 FAIL / NOT_VERIFIED**, incluidos dos checks parciales fallidos (#14,
#90); no se han ejecutado respuestas LLM en esta matriz. Los anteriores marcadores
74/91/98 no son comparables: había assertions vacías/constantes y sustitutos que
no probaban los escenarios anunciados.

- Informe: `docs/eval/AUDITORIA_STRESS_100_2026-09-15.md`.
- Evidencia: `research/results/stress-100-audit-2026-09-15-verified.jsonl`.
- Microbenchmark hashing/sqlite: media **2.455 ms**, p95 **2.755 ms**, 50 consultas,
  1.000 registros; no equivale a latencia del pipeline completo ni de ONNX.
- FFR **1.0 (n=1)**; TC-Acc retrieval **1.0 (n=3)**. Muestras insuficientes para
  sostener generalización o calidad editorial/publicabilidad del manuscrito.
- Bundling Electron pasa; typecheck global sigue fallando por ocho errores del
  código de voz existente en `electron/main/index.ts`.

Las secciones fechadas a continuación son registros históricos, no una nueva
validación de sus cifras ni de afirmaciones absolutas como «sin alucinación».

## Artículo A1 — Arquitectura cognitiva híbrida con grafo causal
Título de trabajo: *Hybrid Dual-Tier Cognitive Architecture for Stateful AI
Assistants: Balancing Semantic Abstraction with Bit-Level Episodic Retention.*

- Contribución: RRF sobre BM25 + vectorial, grafo causal `supersedes_id` /
  `invalidated_by`, poda L0 con presupuesto de tokens y almacén forense L3.
- Baselines: Vanilla RAG, MemGPT/Letta estándar y ventana completa.
- Datasets: LongMemEval, LoCoMo, sintético DS-Mem500 y subconjunto real
  verificado por el usuario.
- Métricas: TC-Acc, FFR por Levenshtein, eficiencia relativa de tokens,
  resistencia a contradicciones, latencia p50/p95.
- Revistas objetivo: TKDE, ACM TOIS/TOCS, Expert Systems with Applications,
  Journal of Systems and Software.

## Artículo A2 — Consistencia de persona en gemelo cognitivo
Título de trabajo: *Evidence-Bound Persona Consistency in a Cognitive Twin:
From Audited Identity Kernel to Blind Evaluation.*

- Contribución: kernel estable versionado + perfil dinámico + stylometry +
  auditoría ciega.
- Referencias nuevas: Yang 2026 (SCOPUS_ID:105047685812), Ding 2026
  (SCOPUS_ID:105048481746) y Liu 2026 (SCOPUS_ID:105039967900).
- Métricas: consistencia de persona, contradicciones, kappa entre jueces,
  adherencia al perfil en razonamiento conceptual.
- Revistas objetivo: Expert Systems with Applications, Knowledge-Based
  Systems, Information Processing and Management.

## Artículo A3 — Gemelo de voz local con clon zero-shot
Título de trabajo: *Local Zero-Shot Voice Twin: Dual-Engine Benchmark with
Speaker-Similarity Verification.*

- Contribución: adaptador dual F5-Spanish CC0 vs Chatterbox es-mx-latam MIT,
  watermark, control emocional y comparación con ECAPA.
- Referencias nuevas: Ren 2026 (SCOPUS_ID:105035492925), Bellver-Soler 2026
  (SCOPUS_ID:105025666519), Zhou 2026 (SCOPUS_ID:105030931423),
  Jati 2026 (SCOPUS_ID:105041649779) y Zain 2026 (SCOPUS_ID:105042276286).
- Métricas: similitud ECAPA, MOS/UTMOS, RTF/latencia, detección de watermark.
- Ética: consentimiento del dueño, datos solo locales, divulgación a
  terceros como gemelo cognitivo.
- Revistas objetivo: Computer Speech and Language, Expert Systems with
  Applications, Information Processing and Management.

## Estado actual
- Servidor triple-engine de voz implementado y contrato validado sin GPU.
- Benchmark A/B ECAPA real con clips del dueño (2026-09-13): f5-v1-base/es
  0.6258, chatterbox-v3/es 0.4661, f5-es-cc0 0.4026. Ganador operativo:
  F5 v1 como referencia de calidad; decisión comercial pendiente entre
  F5-Spanish CC0 y Chatterbox Latam MIT.
- `docs/research/refs.bib` actualizado con 15 referencias verificadas hoy.
- Plan redactado en este archivo.
- Falta: integración del interruptor de voz en Electron, redactar A1 y
  preparar paquete reproducible.

## Revision experta externa (2026-09-13) — veredicto y aplicacion

Auditoria ciega contra `refs.bib` + revision de codigo (2 subagentes
independientes). Veredicto por punto:

| Punto | Veredicto | Accion tomada |
|---|---|---|
| 1. Auto-capture con umbral + dedup + codigo plano | **Correcto** | `shouldAutoCapture()` + `extractCitable()` en `tools.ts`; dedup por SHA en `logForensicArtifact`; umbral 120 chars/8 lineas + patron estructural (densidad descartada: el espanol natural ya da ~0.10 y un stack corto ~0.05) |
| 2. L3 solo via tool, sin pre-apertura regex | **Incorrecto** (el ensamblador nunca abria L3; `needsForensicDetail` era helper muerto) | Se mantiene pre-apertura ligera + tool expuesta: el patron abre L3 con filtro de fecha, el LLM conserva `search_forensic_store` para profundizar |
| 3. Categorias `mental_model` + `tension` | **Parcial** (utiles para tier-2 LLM, riesgo de bloat en tier-1) | Anadidas al schema + deteccion solo con senal explicita |
| 4. TTL por modo | **Correcto** | `TASK_TTL_SECONDS`: code/debug 4d, interview/writing 30d, general 2d, english/meeting 14d; nunca eterno |
| 5. Vectorizar `user_core_profile` | **Incorrecto** (rompe grounding exacto del set pequeno) | NO se vectoriza; documentado en ARCHITECTURE.md |
| 6. Tombstones + zero-fill (GDPR) | **Parcial** (zero-fill rompe SHA; requiere flujo auditado) | `eraseEpisodic()` (revoca vector+FTS via trigger, tombstone, auditoria) + `purgeForensic()` (zero-fill + delete FTS contentless valido); IPC `aria:memory-erase` + `aria:memory-forensic-purge` |
| 7. Presupuesto en tokens por modo | **Incorrecto** (ya es tokens o200k_base; 5.6k era bloque de chars, no presupuesto) | Sin cambio; documentado |
| 8. Rolling summary + alerta hash mismatch | **Parcial** | Alerta con auto-registro + guia a L2 implementada; rolling summary queda como trabajo futuro (L1 KV + L2 cubren el hueco) |

27/27 tests en verde tras aplicar (incluye dedup, TTL por modo, erase/purge, auto-capture filtrado).

## Pruebas de fuego con payloads reales (2026-09-13, exigidas por revision externa)

Script: `scripts/fire-tests.ts` (corre con `node scripts/run-electron-ts.js ../scripts/fire-tests.ts`).
Modelo vivo: `muse-spark-1.3-contributor-free` via proxy `127.0.0.1:6660`.

1. **Falso positivo L3:** `wantsForensicDetail("Puchamare, ayer el deploy fue un dolor...") = false`.
   Temporal solo ya NO abre L3 (fix punto 1 de la revision). Sin pollution.
2. **Fuga turno corto:** `extractDenseFacts("Ojo, la base corre en el puerto 5433") = [{db_port: 5433}]`;
   `rolling_summary = "db_port=5433 | ultima_intencion: ..."`. El turno 3 sobrevive en L1 aunque L0 lo expulse.
3. **Conflicto temporal:** retrieval devuelve SOLO la activa (sesiones opacas); la superseded filtrada.
   Respuesta viva de Kiva: *"Usamos sesiones opacas en Redis, pues, con TTL corto y revocacion inmediata... Descartamos el JWT de 24h del Dia 1 porque no permite revocacion..."* — cita motivo, no escupe registros.
4. **Personalidad:** system prompt = kernel KIVA v2 + perfil + L1 + L2.
   Correccion viva en una linea: *"No pues, mijo, esta malazo: el pool es para reutilizar 10-20 conexiones, no para abrir 100 por request y tumbar tu DB."*

## Validacion metodologica final (2026-09-13, baseline A1 congelado)

Script: `scripts/method-tests.ts` + `scripts/export-dataset.ts --n=50`. Suite: **29/29 en verde**.

1. **Cobertura automatizada:** 29 assertions (engine+service+chat-compat) cubren L0 (poda/spill/historial),
   L1 (por modo, TTL por modo, rolling, dense facts), L2 (RRF exacto, supersede chain, vectorizacion episódica),
   L3 (forense roundtrip, dedup, auto-capture filtrado, erase/purge, historical bypass) + identidad y juez.
   Los 100 casos de `docs/eval/` son catalogo conceptual con 4+8 escenarios ejecutados con payloads reales;
   el resto se cubre por clase via membench DS-Mem500 (500 casos retrieval + FFR + latencia).
2. **Causalidad reversa:** `wantsHistoricalScope()` en `retrieval.ts` — pregunta historica trae activa +
   superseded marcadas por status; pregunta normal solo activa. Medido: normal = 1 activa;
   historica = 1 activa + 1 superseded. Sin alucinacion.
3. **Latencia pipeline memoria (local, 60 iters, `service.context` completo):**
   mean=3.0ms p50=3ms p95=4ms (min 2, max 6). Muy por debajo del umbral perceptible (~100ms).
   Membench retrieval p50/p95 por sistema en `research/results/membench-seed1337*.json`.
4. **Dataset exportable:** `research/results/ds-mem-slice-n50.jsonl` — pares
   [prompt, contexto L0-L3, ground truth, decision causal]. Membench completo:
   `scripts/run-membench.ts` → `research/results/membench-seed1337*.json` (500 casos, top1/MRR/latencia/FFR/juez).
