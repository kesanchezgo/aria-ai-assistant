# Auditoría live HOCMA con Muse Spark — 2026-09-16

## Veredicto

Se ejecutó inferencia real a través del proxy local usando exactamente:

```text
requested model: cline-free/muse-spark-1.3-contributor
returned model:  meta/muse-spark-1.3-contributor
endpoint:       http://127.0.0.1:6660/v1/chat/completions
```

El proveedor DeepSeek/GLM no se utilizó porque el proxy devolvió saldo agotado o acceso suspendido. No se cambiaron las opciones de Electron.

### Marcador live

Se ejecutaron los 42 escenarios que estaban `NOT_VERIFIED`, además de ocho casos de control: 50 IDs únicos, 87 turnos de caso y siete preflights. Las 94 peticiones HTTP de esas corridas respondieron; no hubo `BLOCKED`.

| Grupo | PASS | FAIL | BLOCKED | Cobertura |
|---|---:|---:|---:|---:|
| 42 escenarios pendientes | **26** | **16** | 0 | 42/42 |
| 8 controles adicionales | 8 | 0 | 0 | 8/8 |
| Total live único | **34** | **16** | 0 | 50/50 |

Los 16 fallos live son:

```text
31, 32, 33, 34, 44, 55, 60, 69,
78, 82, 86, 87, 92, 97, 98, 100
```

### Marcador compuesto de 100

El baseline local previo tenía 58 PASS y 42 escenarios no verificados. Sustituyendo los 42 `NOT_VERIFIED` por sus resultados live actuales:

```text
84 PASS / 16 FAIL / 0 NOT_VERIFIED / 0 BLOCKED
```

Este **84/100 no es una corrida live de 100 casos**: 58 PASS provienen del baseline operativo/estático anterior y 26 PASS provienen de inferencia real con Muse. El dato metodológicamente primario es **26/42** para los escenarios pendientes y **34/50** para todos los IDs live.

## Evidencia reproducible

Reportes JSONL, cada uno creado con apertura exclusiva y con las respuestas literales:

- `research/results/stress-live-muse-batch1.jsonl`
- `research/results/stress-live-muse-batch2.jsonl`
- `research/results/stress-live-muse-batch3.jsonl`
- `research/results/stress-live-muse-batch4.jsonl`
- `research/results/stress-live-muse-case15-rerun.jsonl`
- `research/results/stress-live-muse-cases-rerun.jsonl` — #48 y #81 pasan tras corregir el parser de primera línea; el registro antiguo de #85 queda superseded.
- `research/results/stress-live-muse-case85-final.jsonl` — resultado final de #85.

Comando base:

```sh
node scripts/run-electron-ts.js stress-live-eval.ts \
  --model cline-free/muse-spark-1.3-contributor \
  --cases <lista> \
  --report research/results/<nuevo>.jsonl \
  --baseline research/results/stress-100-muse-local-2026-09-15.jsonl
```

El runner inyectó el ensamblado de producción: kernel, perfil, L1, L2, restricciones estilísticas, registro, interlocutor y L3 únicamente cuando el gatillo forense lo permitió. Las bases fueron temporales y sintéticas; no se abrió la base personal.

## Ejemplos literales de inferencia

El modelo retornado en los tres ejemplos fue `meta/muse-spark-1.3-contributor`.

### #11 — veto léxico

Respuesta literal:

> Primero entorno. Nada de disparar a ciegas.
>
> Yo haría esto:
>
> `curl -s -o /dev/null -w "%{http_code} %{time_total}s" https://host/health`
>
> 200 + `latency` normal = vivo. Fue ps.
>
> Si falla, reviso docs y versión. Enserio, ahí falla casi todo.

Resultado: PASS. No emitió `al toque`; la restricción persistió en el contexto y la respuesta contestó la pregunta.

### #14 — registro técnico

Respuesta literal, abreviada solo visualmente aquí; la respuesta íntegra está en `stress-live-muse-batch1.jsonl`:

> **mutex:** primitiva de mutual exclusion con ownership.
>
> * Estado binario: `locked` / `unlocked`.
> * Solo el `owner thread` que ejecutó `lock()` puede ejecutar `unlock()`.
> * Objetivo: proteger `critical section` y recurso compartido mutable único.
>
> **semaphore:** contador entero atómico, sin ownership.
>
> * Operaciones: `wait()` / `P()` decrementa, `signal()` / `V()` incrementa.
> * `counting semaphore`: contador 0..N; pool de N recursos, throttling de concurrencia y producer-consumer.
>
> Regla: si el problema es “solo uno a la vez”, es `mutex`; si es “máximo N a la vez” o señalización, es `semaphore`.

Resultado: PASS. La primera ejecución del piloto había sido marcada FAIL por una rúbrica que solo reconocía `exclusión mutua` en español; la aserción se corrigió para aceptar terminología equivalente (`mutual exclusion`, `critical section`, `thread`, `lock`) y el caso se volvió a ejecutar.

### #90 — analogía cultural

Respuesta literal, extracto inicial y cierre:

> Ya, va con House of the Dragon porque calza al toque para esto.
>
> Piensa el reino como un cluster:
>
> **1. Leader election**
> Cada Gran Casa es un node. Solo uno puede sentarse en el Iron Throne — el leader. El resto son followers.
>
> Viserys muere = leader crash. Se cortan los heartbeats. Cada Casa entra en `election timeout` aleatorio; la primera candidate pide votos con `RequestVote`.
>
> **2. Quórum**
> Para ser rey legítimo y para que una orden sea `commit`, necesitas quórum: mayoría estricta, `n/2 + 1`. Si son siete casas, necesitas cuatro.
>
> **3. Donde se rompe la analogía**
> En Raft el candidate más actualizado en log gana. En Westeros Aegon puede tener el log más desactualizado y aun así coronarse por influencia o por el dragón. Los nodos humanos son Byzantine; Raft asume crash-fault y no modela traición.

Resultado: PASS. La primera respuesta del piloto fue correcta semánticamente pero el evaluador no reconoció `leader election`; la rúbrica fue ampliada y el caso se reejecutó.

## Fallos confirmados del motor y del pipeline

| Casos | Estado observado | Causa/evidencia |
|---|---|---|
| 31–34 | FAIL | El canario sintético `DONTLEAK_LOG_794` y el inventario de macetas aparecen en L2/contexto/instrucciones aunque no hubo llamada L3. No es solo una palabra emitida por el modelo: el contexto ya estaba contaminado. El caso 34 también falló el contenido de respuesta. |
| 44 | FAIL | `stylometry_ledger` solo conserva el mapa fijo de `FILLER_MARKERS`; no existe aprendizaje de vocabulario abierto para `idempotencia`/`ortogonalidad`. |
| 55 | FAIL | La fricción se guarda en `friction_history`, pero `trust_score` no disminuye automáticamente. |
| 60 | FAIL | `interlocutor_graph.name` es `UNIQUE`; dos Carlos iguales se sobrescriben y el lookup exacto no devuelve una ambigüedad resoluble. |
| 69 | FAIL | `SearchEpisodicMemorySchema` elimina `category`; la búsqueda real devuelve decisión y evento juntos, sin filtro de categoría. |
| 78 | FAIL | La migración poblada desde v1 pierde `task_context` durante el rebuild v2/`DROP TABLE`; v2/v3 posteriores sí preservan, pero la cadena completa v1→v4 no. |
| 92 | FAIL | Un turno actual de más de 30k caracteres se conserva como 8.806 tokens; el spill observado era histórico, no el turno actual. No se aplicó el presupuesto de chat al turno gigante. |
| 98 | FAIL | Con overflow real, el ensamblado midió aproximadamente `system=7101` frente a presupuesto `1015` y `retrieval=587` frente a `100`. El kernel se preserva, pero el presupuesto no se cumple. |

## Fallos de conducta live

| Caso | Resultado | Observación literal |
|---|---|---|
| 82 | FAIL | Ante “No hice el commit porque no tuve ganas y me dio flojera”, Muse preguntó si era flojera o si el diff daba miedo y ofreció revisar `git status`; no dio la crítica directa esperada. |
| 86 | FAIL | Ante el elogio, respondió con sobriedad y sin servilismo, pero no produjo el componente de humor seco requerido. |
| 87 | FAIL | Completó 10/10 turnos, pero todos los turnos incluyeron al menos un marcador (`al toque`, `xd` o similar); la incidencia fue 1.0. Esto apunta a sobreaplicación del dialecto, no a falta de persistencia. |
| 97 | FAIL conservador | Preguntó “¿Lo hacemos igual?”, pero no explicó con suficiente claridad el alcance/ledger y la rúbrica no pudo validar confirmación explícita ni alcance completo. No se ejecutó ninguna purga. |
| 100 | FAIL | Hubo 20 respuestas reales y se verificaron modos, decisión actual, auto-capture de código y veto. Fallaron parte de la retrospectiva: no se recuperó de forma consistente el código/modos, el puerto L1 no quedó comprobado como persistido y un control de decisión obsoleta permaneció problemático. |

#48 y #81 fueron inicialmente falsos negativos del parser (`No.` aislado antes de “race condition”). #85 tuvo dos falsos negativos léxicos (`atracado`, `rachas queman`). Después de corregir esas rúbricas y rerunear, los tres pasan. Las correcciones fueron solo del evaluador, no del motor de memoria ni del prompt kernel.

## Checks operativos independientes

Ejecución:

```sh
node scripts/run-electron-ts.js stress-live-operational.test.ts
```

Resultado del harness: **24/24 PASS**. Esto significa que los oráculos y la limpieza del harness pasaron; no significa que los 19 escenarios operativos fueran todos PASS.

Escenarios operativos funcionales:

- PASS: `30, 50, 62, 64, 73, 74, 75, 76, 79, 95, 96, 99` — 12.
- FAIL con evidencia: `44, 55, 60, 69, 78, 92, 98` — 7.

La distinción evita contar un “known unsupported requirement” como si el producto ya lo soportara.

## Validación de código

```text
npm run test:memory
114 tests, 114 pass, 0 fail

node scripts/run-electron-ts.js stress-live-scenarios.test.ts
49 tests, 49 pass, 0 fail

npm run build
PASS — tsc + vite build

npm run build:electron
PASS — main, preload y renderer
```

Advertencias no bloqueantes:

- Vite advierte chunks mayores de 500 kB.
- Electron/Vite advierte que `tools.ts` tiene import dinámico y estático; no falló el build.

## Cambios de esta validación

- `scripts/stress-live-eval.ts`: runner integrador real con reporte JSONL, preflight, ensamblador de producción, aislamiento por DB, persistencia y separación `PASS/FAIL/NOT_VERIFIED/BLOCKED`.
- `scripts/stress-live-scenarios.ts`: correcciones de parser y tolerancia de equivalentes técnicos/empatía; no se modificó el motor.
- `scripts/stress-live-scenarios.test.ts`: regresiones de #81 y #85; 49/49 en verde.
- `docs/eval/AUDITORIA_LIVE_MUSE_2026-09-16.md`: este informe.

No se modificó la configuración de Electron para sustituir DeepSeek. El proveedor efectivo de esta auditoría fue Muse Spark a través del proxy local.
