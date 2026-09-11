# Research — HOCMA / KIVA

Banco de evaluación y artefactos para la publicación objetivo (Scopus Q1/Q2).

## Membench v1 — evaluación de la capa de recuperación

Corrida: `npm run membench --prefix src/aria-redesign [-- --paraphrase] [-- --seed=N]`.
Reportes JSON en `results/` (incluyen `embedder`, seed y notas).

Seed 1337, 500 casos, k=5, RRF k=60, embedder real `Xenova/all-MiniLM-L6-v2`
(ONNX q8, CPU local). Dos modos de query:

### Modo overlap (query comparte vocabulario con los resúmenes)

| Sistema | Temporal top1 | Causal top1 | Needle | Profile |
|---|---|---|---|---|
| Lexical (BM25) | 1.000 | 0.993 | 1.000 | 1.000 |
| Vector | 0.913 | 0.980 | 1.000 | 1.000 |
| Híbrido RRF (naive) | **0.973** | **1.000** | 1.000 | 1.000 |
| Híbrido adaptativo | 0.947 | 0.993 | 1.000 | 1.000 |

### Modo paráfrasis (query con sinónimos, cero solapamiento léxico)

| Sistema | Temporal top1 | Causal top1 |
|---|---|---|
| Lexical (BM25) | 0.200 | 0.000 |
| Vector | 0.473 | 0.473 |
| Híbrido RRF (naive) | 0.580 | 0.307 |
| **Híbrido adaptativo** | **0.587** | **0.533** |

FFR forense (100 agujas, Levenshtein normalizado contra el payload original):
**media 1.0000, mínimo 1.0000** — el almacén L3 recupera bit a bit.

## Hallazgos

1. **Modo overlap:** el híbrido alcanza el techo (causal 1.000) combinando
   precisión léxica y señal semántica.
2. **Modo paráfrasis:** BM25 colapsa por diseño (0.000–0.200); el denso
   sostiene 0.473. El RRF *naive* es inconsistente: mejora temporal (0.580)
   pero degrada causal (0.307) — los hits basura del léxico contaminan la
   fusión cuando el léxico es ruido.
3. **Fusión adaptativa (implementada y validada):** peso léxico modulado
   por cobertura de términos de la query (fracción de términos distintos de
   la query presentes en el mejor candidato). En paráfrasis la cobertura cae
   a ~0, el léxico se silencia y la contaminación desaparece:
   causal 0.307 -> 0.533 (+73% relativo), superando al vector puro (0.473).
   Costo en overlap: -0.026 / -0.007. Peor caso global: 0.307 -> 0.533.

### Baseline sin grafo causal (patron MemGPT: todo candidate, sin filtro de estado)

| Sistema | Temporal top1 (MRR) | Causal top1 (MRR) |
|---|---|---|
| HOCMA hibrido (grafo causal) | **0.973 (0.983)** | **1.000 (1.000)** |
| Sin grafo causal (noCausal) | 0.000 (0.483) | 0.047 (0.512) |

Sin el filtro de estado del ledger, la recuperacion sirve la decision
OBLETA entre las primeras posiciones (MRR ~0.5): el fallo clasico de
"responder con el hecho viejo". El grafo causal (supersedes/invalidated)
es la diferencia entre 0.000 y ~1.000 en TC-Acc de recuperacion.

### Latencia de recuperacion (hibrido, local, 300 pares)

p50 = 3 ms, p95 = 4 ms. La memoria no cuesta latencia perceptible.

### Judge LLM end-to-end (TC-Acc de respuesta)

Implementado y enchufable: `npm run membench -- --judge` con variables
`ARIA_JUDGE_BASE_URL` / `ARIA_JUDGE_API_KEY` / `ARIA_JUDGE_MODEL`
(OpenAI-compatible; p.ej. el puente local cuando este activo). Sin backend
configurado el bench corre igual y reporta `judge.enabled: false`.

### Ablation del exponente de cobertura (coverage^alpha)

| alpha | Paráf. temporal | Paráf. causal | Overlap temporal | Overlap causal |
|---|---|---|---|---|
| 0.5 | **0.607** | 0.473 | 0.947 | 0.993 |
| 1.0 | 0.587 | **0.533** | 0.947 | 0.993 |
| 2.0 | 0.520 | 0.513 | 0.947 | 0.987 |

En overlap la cobertura es casi binaria (~1 o ~0) y el alpha no cambia nada.
En paráfrasis: alpha bajo favorece temporal, alpha 1 favorece causal, alpha 2
sobre-suprime el léxico parcial. Sweet spot empirico: alpha en [0.5, 1].
Siguiente: pesos por IDF de termino y mezcla naive/adaptativa.
4. **Bugs de instrumentación detectados y corregidos durante la calibración:**
   stopwords sin filtrar en `buildFtsQuery` (contaminaba queries reales
   también) y agotamiento del espacio de temas del dataset (fallbacks
   numerados filtraban dígitos a las queries parafrásticas).

## Estado

- [x] Motor HOCMA F1+F2 (db, embeddings, retrieval RRF, tools, orchestrator)
- [x] Integración ARIA F3 (IPC, inyección OpenAiCompatible, personalización
      nativa del puente con identidad KIVA vía `about_user_message`,
      consolidación episódica post-turno, toggle en settings)
- [x] Prewarm del modelo al arranque; asset de identidad empaquetado a out/main
- [x] Membench v1: overlap + paráfrasis + FFR forense + reportes JSON
- [x] Fusión adaptativa (coverage-weighted RRF) implementada y validada
- [x] Ablation del exponente de cobertura (alpha 0.5/1/2, ambos modos)
- [x] Baseline noCausal (patron MemGPT): evidencia del grafo causal
- [x] Latencias p50/p95 en el reporte
- [x] Judge LLM enchufable (env vars, skip graceful)
- [ ] Pesos por IDF de termino y mezcla naive/adaptativa
- [ ] Corrida del judge con el puente vivo (requiere sesion capturada)
- [ ] Judge LLM para TC-Acc/FFR end-to-end (F4)
- [ ] Baselines externos (vanilla RAG, MemGPT-pattern) (F4)
