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
