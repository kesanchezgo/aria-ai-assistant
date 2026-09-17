# High-Order Cognitive Memory Architecture (HOCMA)

## 1. Executive Overview
HOCMA es una arquitectura de memoria híbrida multi-escala diseñada para agentes autónomos basados en LLMs. Resuelve la disyuntiva entre **abstracción semántica** (eficiencia de contexto y razonamiento heurístico) y **fidelidad episódica forense** (recuperación determinista con marcas de tiempo e integridad sintáctica de código).

## 2. Diagrama de Flujo del Sistema

        [ User Input ]
              │
              ▼
   ┌──────────────────────┐
   │ Context Broker &     │ <─── Inyección: System Identity + Core Profile
   │ Intent Classifier    │
   └──────────┬───────────┘
              │
      ¿Requiere memoria?
        ├── NO  ──> Pipeline Estándar (Zero-shot / Short-term Buffer)
        └── SÍ
              │
   ┌──────────┴────────────────────────────────────────────────┐
   │                     Hybrid Query Engine                   │
   │                                                           │
   │   [ BM25 Lexical / Grep ]     [ Cosine Dense Embeddings ] │
   │              │                             │              │
   │              └──────────────┬──────────────┘              │
   │                             ▼                             │
   │                  [ Reciprocal Rank Fusion ]               │
   │                             │                             │
   │                             ▼                             │
   │                 [ Temporal / Scope Filter ]               │
   └─────────────────────────────┬─────────────────────────────┘
                                 │
                                 ▼
   ┌───────────────────────────────────────────────────────────┐
   │ Working Memory Assembler (Pruning + Dynamic Token Budget) │
   └─────────────────────────────┬─────────────────────────────┘
                                 │
                                 ▼
   ┌───────────────────────────────────────────────────────────┐
   │ Execution Engine (LLM + Dual Tool Calling Loop)           │
   │ - Read Tools: memory_forensic_search, context_traverse    │
   │ - Write Tools: episodic_log, consolidate_rule, invalidate │
   └─────────────────────────────┬─────────────────────────────┘
                                 │
                                 ▼
        [ Output Response + Background Memory Consolidation ]

## 3. Capas de la Jerarquía Cognitiva

Modelo humano de referencia: el agente recuerda como persona normal por
defecto (idea general, tono, en que iba cada tema) y solo abre el detalle
exacto cuando se le pide (linea, hash, fecha, codigo textual). Asi se evita
saturar el contexto y se conserva la capacidad forense.

Referencias de diseño (ver `docs/research/refs.bib`). Honestidad de
atribucion: lo respaldado lleva cita; lo demas es decision de ingenieria
propia, marcada como tal.

- Respaldado: RRF k=60 (`cormack2009rrf`), BM25 (`robertson2009bm25`),
  embeddings locales (`wang2020minilm`), benchmarks de memoria larga
  (Wu 2025 LongMemEval SCOPUS_ID:105010221329, Maharana 2024 LoCoMo),
  jerarquia paginada (Packer 2023 MemGPT), memoria hipocampal
  (Li 2027 HiMeS SCOPUS_ID:105047148461), memoria anclada
  (Ocker 2025 SCOPUS_ID:105017117149). Poda y presupuestos: motivacion
general en Liu 2024 Lost in the Middle (los valores 2k/4k/22k son
  decision propia para ventana 32k).
- Decision propia (sin cita en refs.bib): grafo causal `supersedes_id` /
  `invalidated_by`, forense brotli + SHA-256 (ARCHITECTURE decia Zstandard:
  se implemento brotli nativo Node, queda documentado aqui), L1 por modos
  con TTL (`task_context`), detalle exacto solo a pedido
  (`needsForensicDetail`). Son diseno original del proyecto, no plagio con
  cita falsa.

| Nivel | Nombre | Sustrato | Que guarda | Persistencia real en KIVA | Cuando se usa |
|---|---|---|---|---|---|
| L0 | Working (corto) | RAM: `aria-chat-history-v1` en localStorage (24 turnos/40k chars por proveedor:modo) + ventana del modelo (2k/4k/22k tokens) | Ultimos turnos + poda L0 con derrame forense | **Sobrevive reinicios** (localStorage), NO es solo sesion: al cerrar y abrir sigue el hilo de cada modo | Siempre, cada turno |
| L1 | Task (mediano) | `task_context` SQLite con TTL (default 7 dias, purga oportunista) | Estado vivo por modo (`last_turn` auto): en que iba la entrevista, ingles, codigo | **SQLite en `~/.aria/data/aria.db`, sobrevive reinicios**; expira por TTL | Al retomar un modo, via `memoryContext(taskScope)` |
| L2 | Episodica + perfil (largo) | SQLite + FTS5 BM25 + sqlite-vec + RRF k=60 | Decisiones, compromisos, hechos permanentes, kernel de identidad | **Permanente** (append-only con `supersedes_id`, nada se borra) | Cada turno via retrieval hibrido |
| L3 | Forense (detalle exacto) | Append-only brotli + SHA-256 + FTS | Logs, diffs, codigo bit a bit | **Permanente e inmutable**, verificado por hash | Solo a pedido explicito (`needsForensicDetail`) o via tool |

**Que se vectoriza y que no (decision experta, auditada 2026-09-13):**

| Contenido | Vectorizado | Por que |
|---|---|---|
| Episodica `summary+rationale` | **Si** (`tools.ts` embed + `vec_episodic/map`, `retrieval.ts` KNN) | Narrativa con parafrasis: sin vector no hay recall semantico; RRF lo fusiona con BM25 |
| `user_core_profile` facts | **No** (inyeccion directa top-24 por recencia) | Set pequeno y estable: vectorizar partiria el grounding exacto que la identidad exige |
| `task_context` values | **No** (lookup exacto por scope+key + TTL) | Estado vivo efimero: el vector rompe exactitud y caducidad |
| Forensic payloads | **No** (solo FTS + SHA-256) | Auditable e inmutable: keyword exacto + hash; vector sobre logs crudos contamina trazabilidad |
| Identity kernel | **No** (fichero completo en system prompt) | Pequeno y obligatorio: trocearlo impediria su presencia constante |

### 3.1. Nivel L0: Working Memory (Corto Plazo)
* **Sustrato:** Proceso en RAM / Buffer en memoria del CLI o servicio.
* **Métrica:** Tokens activos controlados mediante sliding window dinámica.
* **Función:** Mantener coherencia en el turno inmediato. Trunca las salidas `role: "tool"` voluminosas una vez procesadas.

### 3.2. Nivel L1: Workspace & Task Context (Mediano Plazo)
* **Sustrato:** Archivo local de estado (`.assistant/state.json`) o tabla relacional indexada por `project_id`.
* **Métrica:** Tiempo de vida acotado al ciclo de vida de la tarea o sprint.
* **Función:** Registra arquitectura vigente, variables de entorno activas y decisiones técnicas en curso.

### 3.3. Nivel L2: Semantic Graph & Episodic Ledger (Largo Plazo Híbrido)
* **Sustrato:** SQLite embebido con extensión vectorial (`sqlite-vec`) + índice léxico FTS5.
* **Recuperación Híbrida:** 
  $$\text{RRF Score}(d) = \sum_{m \in M} \frac{1}{k + r_m(d)}$$
  Donde $M = \{\text{BM25}, \text{Cosine Distance}\}$, $k = 60$.
* **Grafo Causal de Decisiones:** Implementación de punteros `supersedes_id` e `invalidated_by`. Si una regla es corregida, la anterior pasa a estado inactivo pero permanece indexable para auditoría histórica.

### 3.4. Nivel L3: Cold Forensic Store (Archivo Permanente Bit a Bit)
* **Sustrato:** Base transaccional inmutable (Append-Only Log) comprimida (Zstandard).
* **Función:** Almacenar logs completos de terminal, diffs de git crudos, trazas de compilación y código íntegro con hash SHA-256. Solo accesible bajo demanda explícita mediante tool.
