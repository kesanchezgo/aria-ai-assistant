# A1 — Hybrid Dual-Tier Cognitive Architecture for Stateful AI Assistants
# Outline con números congelados del baseline (2026-09-13). No tocar esquemas
# ni retrieval salvo bugs críticos (veredicto externo: APROBADO Y CONGELADO).

## 1. Introducción — gap en RAG tradicional
- Vanilla RAG colapsa en razonamiento temporal (qué versión está vigente) y en
  contradicción causal (regla reemplazada por su negación).
- Ventana completa no escala: coste y latencia lineales, atención degradada
  (Liu 2024 Lost in the Middle).
- MemGPT/Letta pagina sin grafo causal: sirve decisiones muertas como vigentes.
- Contribución: jerarquía L0–L3 + grafo causal + forense inmutable, local-first.

## 2. Arquitectura HOCMA (L0–L3 + grafo causal)
- L0 working: historial por modo (24 turnos/40k) + presupuestos 2k/4k/22k,
  poda con derrame forense.
- L1 task: `task_context` por modo con TTL adaptativo (code/debug 4d,
  interview/writing 30d, general 2d) + `rolling_summary` + hechos densos.
- L2 episódica: BM25 FTS5 + sqlite-vec 384d, fusión RRF k=60 (Cormack 2009),
  filtro `active` + bypass histórico bajo intención explícita.
- L3 forense: brotli + SHA-256 + FTS propio, dedup por hash, auto-capture con
  umbral estructural, tombstones + zero-fill (GDPR Art. 17).
- Consolidación 2 tiers: heurística determinista (12 categorías) + hook LLM.
- Solo episódica se vectoriza; perfil/task/forense/kernel en lookup exacto.

## 3. Configuración experimental (DS-Mem500, seed 1337)
- Dataset sintético determinista 500 casos: 150 temporal_horizon, 150
  causal_contradiction, 100 needle_haystack, 100 abstract_profile.
- Embedder: Xenova/all-MiniLM-L6-v2 q8 ONNX local, 384d, CPU.
- Sistemas: lexical / vector / hybrid / hybridAdaptive / noCausal (MemGPT-pattern).
- Métricas: top1, hit@5, MRR por clase; FFR = 1 − Levenshtein normalizado;
  latencia p50/p95; juez TC-Acc (hook listo, pendiente API key).
- Repro: `scripts/run-membench.ts --seed=1337 [--paraphrase] [--alpha=N] [--judge]`;
  reportes en `research/results/membench-seed1337*.json`;
  slice publicable en `research/results/ds-mem-slice-n50.jsonl`;
  exportador en `scripts/export-dataset.ts --n=50`.

## 4. Resultados (números congelados)
- Léxico puro (overlap total): hybrid temporal top1 0.973 / causal 1.000;
  noCausal temporal top1 0.000 / causal 0.047 → el grafo causal decide.
- Parafraseo (overlap cero): hybridAdaptive causal top1 0.533 vs hybrid 0.307
  vs lexical 0.000 → la fusión adaptativa por cobertura rescata lo que BM25
  no ve; vector solo 0.473.
- Forense FFR: media 1.0000, mínimo 1.0000 (100 casos) — bit a bit verificado.
- Latencia pipeline memoria completo (service.context, 60 iters local):
  mean 3.0ms, p50 3ms, p95 4ms. Retrieval hybrid p50 4ms / p95 5ms.
- Suite: 29/29 tests en verde. Pruebas de fuego con payloads reales + Kiva
  vivo (muse-spark-1.3) en PLAN_ARTICULO_Q1.md.
- Voz (A3, no A1 pero mismo gemelo): ECAPA SIM-O chatterbox 0.86 > f5 0.80,
  watermark nativo; default chatterbox.

## 5. Discusión frente a Vanilla RAG y MemGPT
- Vanilla (lexical-only) muere en paráfrasis (causal top1 0.000); el híbrido
  adaptativo lo multiplica (0.533) sin perder lo literal.
- MemGPT-pattern (noCausal) sirve lo obsoleto como vigente (top1 ~0.00–0.05);
  el grafo causal + filtro active lo corrige (top1 0.97–1.00).
- Coste: overhead de memoria 3–5ms frente a llamada LLM de segundos; contexto
  acotado por presupuestos en vez de ventana completa.
- Límites honestos: código plano sin estructura no entra a L3; turnos <120
  chars sin señal solo viven en L1; append-only exige purga explícita para
  olvido; juez TC-Acc pendiente de API key.

## 6. Trabajo futuro / redacción
- Correr juez TC-Acc con proxy vivo (ARIA_JUDGE_*), baselines externos
  (HippoRAG, Mem0), significancia estadística, ablaciones por nivel.
- Redactar secciones completas con citas Scopus de refs.bib (15 verificadas).
- Revistas: TKDE / ACM TOIS-TOCS / Expert Systems with Applications / JSS.
