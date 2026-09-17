# Auditoría y corrección de la suite HOCMA — 2026-09-15

## Veredicto

**No se certifica 100/100 ni producción al 100%.** Se corrigieron bugs comprobados del motor y del runner. La suite de memoria registrada pasa **104/104**; la matriz de estrés declara **58 PASS y 42 FAIL / NOT_VERIFIED**. Son denominadores distintos: 104 pruebas unitarias/de integración no equivalen a los 100 escenarios funcionales solicitados.

El marcador anterior 98/100 era inválido como medida integral: incluía constantes `pass: true`, comparaciones de un objeto consigo mismo, operaciones realizadas en bases distintas, comprobaciones de substrings presentadas como fidelidad exacta y presencia de palabras del kernel presentada como conducta LLM. Corregir esas pruebas reduce el marcador sin demostrar una regresión del motor.

Se ejecutaron los 100 registros del reporte (100 IDs únicos); 96 tienen una operación/check y cuatro no tienen escenario implementado. Un check parcial ejecutado no demuestra el escenario completo. Entre los 42 no verificados hay **dos checks parciales fallidos**, #14 y #90, que se muestran por separado, no se ocultan detrás del estado NOT_VERIFIED.

## Evidencia y comandos

Desde la raíz del repositorio:

```sh
node scripts/run-electron-ts.js stress-100-cases.ts --report ../../research/results/stress-100-audit-2026-09-15-verified.jsonl
```

El runner ejecuta Electron-as-Node con CWD `src/aria-redesign`; por eso el destino relativo empieza con `../../`. Los reportes se crean exclusivamente (`wx`): usar otro nombre al repetir, no reemplazar evidencia previa.

Evidencia final: `research/results/stress-100-audit-2026-09-15-verified.jsonl`.
- 107 líneas JSONL válidas: configuración, cinco instancias/modelos de servicio, 100 casos y resumen.
- 100 IDs únicos, sin faltantes.
- Por caso: entrada, esperado, observado, evidencia, duración, resultado binario y categoría; resultado parcial separado cuando corresponde.
- Cero errores de ejecución/cleanup; directorio de DB temporal eliminado.
- Salida del proceso: **1**, intencional, porque NOT_VERIFIED no se contabiliza como éxito.
- Corridas intermedias conservadas: `stress-100-audit-2026-09-15.jsonl` y `stress-100-audit-2026-09-15-final.jsonl`. Usar `-verified.jsonl` para las cifras de este documento.

Desde `src/aria-redesign`:

```sh
npm run test:memory
npm run build
npm run build:electron
```

Salida final de pruebas:

```text
tests 104
suites 0
pass 104
fail 0
cancelled 0
skipped 0
todo 0
duration_ms 4735.4979
```

`npm run build:electron`: PASS (main, preload y renderer). Incluye advertencia de import estático/dinámico de `tools.ts`; no es fallo. Las copias de schema y migraciones v2/v3/v4 en `out/main` se compararon byte a byte con sus fuentes: MATCH.

`npm run build`: FAIL durante `tsc -b`, con **8 errores** en `electron/main/index.ts`:

```text
139:3 TS2687 device: modificadores incompatibles
140:3 TS2687 volume: modificadores incompatibles
256:3 TS2687 y TS2717 device?: redeclaración incompatible
257:3 TS2687 y TS2717 volume?: redeclaración incompatible
728:9 TS6133 device: variable no utilizada
836:7 TS2353 device: propiedad no declarada en VoiceProbeResult
```

Son del código de voz existente; no se modificó voz en esta continuación. El bundling no sustituye al typecheck. `git diff --check` pasó, con advertencias LF/CRLF.

## Marcador de la matriz de 100 escenarios

| Dimensión | Planificados | Check ejecutado | PASS | NOT_VERIFIED | Fallos parciales |
|---|---:|---:|---:|---:|---:|
| Causalidad y temporalidad | 10 | 10 | 9 | 1 | 0 |
| Léxico y blacklists | 10 | 10 | 6 | 4 | 1 |
| Forense L3 | 10 | 10 | 9 | 1 | 0 |
| Contaminación de contexto | 10 | 10 | 6 | 4 | 0 |
| Estilometría | 10 | 10 | 7 | 3 | 0 |
| Relaciones sociales | 10 | 10 | 7 | 3 | 0 |
| Retrieval híbrido | 10 | 9 | 7 | 3 | 0 |
| Concurrencia/transacciones | 10 | 8 | 4 | 6 | 0 |
| Diálogo/persona | 10 | 10 | 0 | 10 | 1 |
| Límites operativos | 10 | 9 | 3 | 7 | 0 |
| **Total** | **100** | **96** | **58** | **42** | **2** |

No hubo fallos de assertion en los 58 checks completos ni excepciones de ejecución. NOT_VERIFIED es FAIL de cobertura, no diagnóstico automático de bug.

Métricas de esta corrida:
- Retrieval: **media 2.454674 ms; p95 2.754500 ms**, 50 consultas tras 10 calentamientos, corpus aislado de 1.000 memorias, reloj monotónico `performance.now()`.
- Este microbenchmark usa **HashingEmbedder** y SQLite/sqlite-vec. Los cinco servicios de integración cargaron `Xenova/all-MiniLM-L6-v2`. No mezclar ambas latencias.
- FFR: **1.0, n=1**, igualdad completa de bytes; no se cuenta corrupción/truncado como recuperación completa.
- TC-Acc: **1.0, n=3**, selección top-1 de versión causal vigente. **No es TC-Acc de respuestas LLM**.
- Duración de la corrida: **2042.3634 ms**.
- Cero llamadas al modelo conversacional. No hay garantía de obediencia léxica del LLM, personalidad, ausencia de alucinación, voz o calidad subjetiva derivable de esta suite.

## Correcciones aplicadas

### L3: integridad, borrado y auditoría

`src/aria-redesign/electron/memory/tools.ts`:
- Brotli inválido devuelve `integrity: 'corrupt_payload', ok: false, data: null` sin lanzar al consumidor.
- Payload descomprimible con SHA incorrecto devuelve `hash_mismatch`, también sin revelar el contenido adulterado.
- Se mantiene `content: string` como aviso diagnóstico para consumidores existentes.

`src/aria-redesign/electron/memory/service.ts`:
- Monitor llama a `logForensic`, no al método inexistente `logForensicArtifact`; cubre ambos tipos de corrupción.
- `purgeForensic` borra FTS contentless con los **términos originales exactos**, incluida la ventana histórica de **20.000 bytes UTF-8**, antes de quitar el map.
- Payload final: `zeroblob(0)`; SHA-256 del blob vacío, verificable; evento de auditoría independiente con hash original, hash tombstone y motivo.
- Transacción que incluye índice, map, blob y auditoría. Tests inyectan `RAISE(ABORT)` en diferentes puntos y comparan estado anterior/posterior.
- `eraseEpisodic` genera auditoría cuyo hash corresponde a su payload real.

**Límites:** esto es borrado lógico transaccional de las estructuras consultables, no certificación de borrado físico de SSD, páginas libres, WAL o backups. Un artefacto corrupto aún indexado no se purga sin su texto original verificable: la operación aborta antes de mutar para no corromper FTS. No se implementó reconstrucción de índices ni restauración automática.

### L1: identidad de claves y último dato correcto

`src/aria-redesign/electron/memory/migration-v4.sql`, `db.ts`, `tools.ts`:
- La constraint original permite duplicados cuando `project_id IS NULL`.
- v4 conserva por `(scope,key_name)` NULL la fila con mayor `updated_at`, desempate por `rowid`.
- Índice único parcial para proyectos NULL; proyectos nombrados y `''` conservan sus identidades distintas.
- Upsert con targets explícitos; no absorbe colisiones de IDs ajenos.
- Se mantuvieron v1/v2/v3 sin reescribir su historial. Los tests prueban migraciones incrementales y preservación de datos.

`src/aria-redesign/electron/memory/denseFacts.ts`, `orchestrator.ts`, `src/lib/chatProvider.ts`:
- Una implementación pura compartida por backend y renderer.
- Última mención por clave dentro del mismo turno y entre turnos del usuario.
- Las respuestas del assistant no pueden volver a introducir un puerto viejo como hecho vigente. Deliberadamente no se extraen hechos exclusivos del assistant.
- El renderer no corta los primeros 1000 caracteres antes de buscar una corrección final.
- `saveTaskState` respeta memoria deshabilitada antes de escribir mediante IPC.

### Prohibiciones y evolución de estilo

`src/aria-redesign/electron/memory/styleRules.ts`, `service.ts`, `stylometry.ts`:
- Detección con/sin comillas: `no vuelvas a decir al toque`, `jamás uses`, `no me digas`, `deja de usar`, JavaScript, Axios y rechazo indirecto.
- Clave por término `style_ban:<término>`: prohibir Axios ya no elimina el veto de una muletilla distinta.
- Perfil actualizado síncronamente con confidence 1.0; historial causal secuenciado y esperable mediante Promise. Errores de auditoría no se ocultan.
- Permiso explícito levanta solo el veto correspondiente. Una petición ordinaria de repetir la palabra no se interpreta como permiso.
- Compatibilidad con `style_correction = evitar ...`; una directiva nueva no pierde ese veto legacy.
- El vector activo fuerza a cero marcadores vetados, elimina su promoción y no aprende la frase de corrección como hábito orgánico.
- Bloque de restricciones separado del límite de recuperación del perfil y del corte del bloque de contexto; se conserva incluso con 120 facts.
- `MemoryService.close()` espera la cola causal y cierra la DB para las pruebas; **no es un flush general del ciclo de vida de Electron**.

`src/aria-redesign/src/lib/memoryBridge.ts`, `runtimeBridge.ts`, `electron/memory/orchestrator.ts`:
- Ambos ensambladores transmiten precedencia negativa explícita sobre ejemplos, sin reemplazar identidad.
- Recuerdos históricos conservan `status` y motivo en el prompt, no solo en el objeto de retrieval.
- `error fatal` en prosa deja de coincidir por el flag `/i` con el patrón reservado a identificadores de error. IDs como `ERR_CONNECTION_RESET` siguen activando el helper.

**Límites:** parser determinista, no comprensión general del lenguaje; el bloque de prompt no garantiza que un LLM obedezca. Las restricciones no se presupuestan por tokens junto al kernel: una blacklist enorme requiere diseño adicional. La persistencia inmediata del perfil y el registro causal asíncrono no forman una única transacción: si falla embedding, el veto permanece y se informa el fallo de auditoría.

### Runner y empaquetado

`scripts/stress-100-cases.ts`:
- Checks dependientes serializados, sin `void` para inserts ni promesas evaluadas antes de resolver.
- #15 lee/escribe la misma instancia de DB; #38 pasa `projectId`, no un campo de JSON; #49 usa exactamente tres marcadores sin solapamiento.
- #2 usa búsqueda híbrida con detección histórica automática, sin forzar `includeInactive`.
- #6 rollback causal real; #10 casos positivos/negativos de límites; #25 comparación exacta; #35 presupuesto real; #39 poda real; #63 RRF observado; #72 fallo transaccional inyectado.
- #73 usa 20 ms para el check de despacho, esperando después la finalización y sin presentar despacho como throughput/UI probado.
- FFR y TC-Acc calculadas, no literales constantes. Resultados parciales, errores y huecos visibles. Cleanup en `finally`.

`src/aria-redesign/electron.vite.config.ts`: distribuye schema y todas las migraciones junto al main empaquetado. `electron/memory/index.ts`: eliminado export de tipo duplicado. `stylometry.ts`: constructores compatibles con `erasableSyntaxOnly`.

## Pruebas añadidas y rutas

Se pasó de 36 a **104 tests registrados: 68 adicionales**.

| Archivo | Nuevos tests | Cobertura |
|---|---:|---|
| `tests/memory-engine.test.ts` | 1 | Upsert NULL y aislamiento por proyecto; ajustes de contratos en tests existentes |
| `tests/memory-forensic-regression.test.ts` | 20 | Corrupción, hash, FTS directo, UTF-8, rollback, auditoría, repetición y reuso de rowid |
| `tests/memory-l1-regression.test.ts` | 14 | Migración real, timestamps, NULL/empty/named, colisiones, TTL y correcciones densas |
| `tests/memory-chat-l1-regression.test.ts` | 18 | Camino real renderer con bridge falso, bloqueo de writes con memoria desactivada |
| `tests/memory-style-regression.test.ts` | 15 | Gramática de veto, persistencia inmediata, causalidad, permiso, legacy, prompt y falso positivo L3 |

Registro: `scripts/run-memory-tests.js`. No confundir estas pruebas con E2E de Electron/UI/audio: el bridge de renderer se simula, pero se llama al código real.

## Pendientes de cobertura y deuda identificada

IDs NOT_VERIFIED: **9, 13, 14, 16, 18, 30, 31–34, 44, 48, 50, 55, 59, 60, 62, 64, 69, 73–76, 78, 79, 81–90, 92, 95–100**.

- #14 parcial: `hablame estrictamente tecnico, cero modismos` produce `neutral` y directriz vacía en el clasificador. La directiva se puede persistir, pero la modulación completa no está demostrada.
- #90 parcial: la regex de referencias culturales no coincide con el kernel. No es una medición de la capacidad del modelo de comprender esas series.
- #30: vaciado lógico pasa; eliminación física/GDPR universal no demostrada.
- #78: el runner solo prueba base virgen; regresiones unitarias adicionales sí prueban migraciones pobladas v2/v3 hacia v4. No fingir que son el mismo escenario.
- #95: nuevas pruebas del renderer sí verifican cero escrituras L1 con memoria deshabilitada. El escenario stateless completo del runner sigue pendiente.
- #81–90: no se llamó un modelo; faltan respuestas, rúbrica y evaluación externa/repetida.
- #62/#64: faltan paráfrasis controladas con ONNX y caída inyectada de la fábrica del embedder.
- #71 verifica el pragma, no una contención real entre procesos. #74–76 requieren procesos/hilos y cierre forzado reales, no solo configuración WAL.
- Faltan pruebas completas de privacidad ante terceros, desambiguación de nombres, vocabulario abierto, confianza por fricción, filtros por categoría y sesión E2E de 20 turnos.

Otros hallazgos de la revisión, **no corregidos en este alcance**:
- `tools.logForensicArtifact` deduplica solo por SHA almacenado: pierde procedencia de recapturas en otro archivo/fecha/proyecto y puede devolver un registro dañado al reenviar contenido sano.
- El bridge genera rangos `YYYY-MM-DD` con mismo inicio/fin, pero SQL compara timestamps completos: una búsqueda de día completo necesita normalizar el límite superior.
- El renderer corta contenido forense a 2000 caracteres sin preservar siempre indicador/puntero de truncado. No equivale a cita completa.
- El kernel/contexto genérico tiene límites por caracteres; esto no demuestra presupuesto total de tokens ni conservación de todo el kernel para cualquier ventana.
- Captura/consolidación del chat sigue teniendo llamadas fire-and-forget. `close()` de prueba no prueba persistencia frente a un cierre forzado de la app.

No se modificó la base personal, no se lanzaron purgas sobre datos del usuario, no se reiniciaron servicios de voz, no se cambiaron parámetros de voz ni se hicieron commits.
