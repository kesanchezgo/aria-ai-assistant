# Plan de artículos Q1/Q2 — KIVA/HOCMA

Objetivo: convertir el proyecto en 1-3 artículos indexados en Scopus.
Regla: toda referencia usada aquí fue verificada con la API de Scopus el
2026-09-13. La clave se usa por llamada/entorno y no se guarda en el repo.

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
- Servidor dual de voz implementado y contrato validado sin GPU.
- `docs/research/refs.bib` actualizado con 15 referencias verificadas hoy.
- Plan redactado en este archivo.
- Falta: instalar motores pesados, benchmark ECAPA, redactar A1 y preparar
  paquete reproducible.
