# Auditoría de cierre — fixes mecánicos HOCMA/KIVA

**Fecha:** 2026-09-16
**Alcance:** bloque 1 y 2: relevancia L2, filtros de categoría, homónimos, fricción social, spill L3 de turnos gigantes y hard clamp de presupuesto.

## Resultado ejecutivo

- **Casos afectados:** 9/9 PASS: `#31`, `#32`, `#33`, `#34`, `#55`, `#60`, `#69`, `#92`, `#98`.
- **Suite de memoria:** 114/114 PASS, 0 FAIL.
- **Build TypeScript/Vite:** PASS.
- **Build Electron:** PASS.
- **Runner determinista de 100 escenarios:** 68/100 PASS.
  - Los 32 restantes están marcados `NOT_VERIFIED`, no como fallos mecánicos del motor.
  - El runner declara explícitamente que no ejecuta inferencia LLM ni prueba comportamiento conversacional vivo.
- **FFR forense:** 1.0, 1/1 muestra exacta por bytes.
- **TC-Acc de retrieval:** 1.0, 3/3 top-1 causales correctos.
- **Errores de ejecución/cleanup:** 0.

## Cambios implementados

### L2: relevancia y causalidad

`src/aria-redesign/electron/memory/retrieval.ts`

- Se conserva `category` en los filtros lexicales y densos.
- Se aplica conversión de distancia L2 normalizada a relevancia coseno:
  `1 - (distance * distance / 2)`.
- Los candidatos densos bajo `DEFAULT_MIN_VECTOR_RELEVANCE = 0.2` se descartan antes de RRF.
- Los resultados vectoriales fusionados respetan `DEFAULT_MIN_RELEVANCE_FLOOR = 0.2`.
- En consultas históricas, los antecesores explícitamente enlazados por `supersedes_id` se restauran aunque no compartan vocabulario con la consulta. La relación causal auditada tiene precedencia sobre la similitud vectorial solo en ese scope histórico; las consultas normales siguen ocultando estados obsoletos.

### Migración social

`src/aria-redesign/electron/memory/migration-v5.sql`

- Se elimina `UNIQUE(name)` de `interlocutor_graph`.
- Se agrega `context_tag` nullable.
- Se preservan IDs, relaciones, confianza, historial de fricción y notas existentes.
- Se agrega índice no único por nombre.

### Confianza y fricción

`src/aria-redesign/electron/memory/stylometry.ts`
`src/aria-redesign/electron/memory/service.ts`

- La fricción aplica `max(0, trust_score - 0.1)` en una transacción.
- La política se recalcula desde `relation_type + trust_score`, ignorando la política enviada por el caller.
- Los nombres ambiguos devuelven `null` mediante `get()` y se exponen con `getCandidates()`.

### Turnos gigantes y presupuesto

`src/aria-redesign/electron/memory/orchestrator.ts`
`src/aria-redesign/src/lib/memoryBridge.ts`

- Un turno de más de 16.000 caracteres o 4.000 tokens se almacena íntegro en L3.
- El modelo recibe únicamente primeras líneas, marcador de truncado e ID forense.
- La historia saliente se poda físicamente por tokens, conservando el turno actual.
- Retrieval, system y history tienen presupuestos independientes.
- Se eliminan memorias opcionales de menor prioridad hasta cumplir el presupuesto físico. El kernel y las correcciones explícitas son invariantes: si por sí solos exceden un presupuesto artificial, se conservan completos y la excepción queda observable en los tests.

### Runner y regresiones

`scripts/stress-100-cases.ts`
`tests/memory-engine.test.ts`
`tests/memory-l1-regression.test.ts`
`tests/memory-retrieval-regression.test.ts`
`tests/memory-social-regression.test.ts`
`tests/memory-budget-regression.test.ts`

- Se actualizaron expectativas de schema a migración v5.
- Se corrigió el test histórico para usar una consulta válida en FTS.
- Se añadieron comprobaciones reales para canario L2, categoría, fricción, homónimos, spill L3 y clamp de tokens.
- En el caso #92 se verifica el hash SHA-256 y la longitud del blob almacenado; no se compara contra la vista de respuesta truncada de la API.

## Comandos y salidas verificadas

### Suite de memoria

```text
cd src/aria-redesign
npm run test:memory
```

Salida final:

```text
tests 114
pass 114
fail 0
cancelled 0
skipped 0
todo 0
duration_ms 4016.0742
```

### Tests focalizados

```text
node scripts/run-electron-ts.js ../tests/memory-retrieval-regression.test.ts
2 pass, 0 fail

node scripts/run-electron-ts.js ../tests/memory-social-regression.test.ts
3 pass, 0 fail

node scripts/run-electron-ts.js ../tests/memory-budget-regression.test.ts
3 pass, 0 fail
```

### Builds

```text
cd src/aria-redesign
npm run build
npm run build:electron
```

Ambos terminaron con código 0. Vite informó únicamente warnings de tamaño de chunk y de una importación dinámica/estática de `tools.ts`; no son errores de compilación.

### Runner de 100 casos

```text
node scripts/run-electron-ts.js stress-100-cases.ts
```

Marcador final:

```text
TOTAL: 68/100 verified PASS; 32 FAIL; 0 run/cleanup errors
FFR retrieval: 1 (n=1/1; exact bytes=1)
TC-Acc retrieval only: 1 (n=3/3); LLM=NOT_VERIFIED
```

El código de salida es 1 porque el runner trata `NOT_VERIFIED` como resultado no aprobado. Esto es intencional y no debe interpretarse como 32 errores del motor. Los únicos nueve casos correspondientes a este bloque fueron ejecutados como assertions reales y los nueve pasaron.

Evidencia JSONL de la última ejecución:

```text
C:\Users\Kiva\AppData\Local\Temp\hocma-stress-2026-09-16T18-37-23-325Z-43376.jsonl
```

## Limitaciones que permanecen explícitas

1. Los casos conversacionales `#81–#90` no prueban comportamiento de un modelo vivo; solo verifican ingredientes del prompt y permanecen `NOT_VERIFIED`.
2. Los casos de crash recovery, lock externo, singleton de Electron y opt-out de memoria requieren un harness IPC/proceso separado; el runner determinista no los falsifica como PASS.
3. El piso de similitud se valida con `HashingEmbedder` local en las regresiones. La calidad semántica de un modelo ONNX real requiere un benchmark separado con corpus controlado.
4. `zero-fill` comprueba la longitud lógica del BLOB, hash tombstone y eliminación de índices; no afirma borrado físico de páginas SQLite, WAL o backups.
