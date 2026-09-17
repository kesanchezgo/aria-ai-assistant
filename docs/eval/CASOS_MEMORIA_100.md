# 100 casos de memoria — KIVA (para feedback de experto)

Cómo funciona el sistema (resumen para el experto): L0 historial por modo en
localStorage + ventana del modelo; L1 `task_context` por modo con TTL
(`last_turn` auto tras cada respuesta); L2 episódica híbrida BM25+vector RRF
k=60 + perfil + kernel; L3 forense brotli+SHA-256 con FTS. Reglas del sistema:
(1) **auto-capture**: todo reply con ``` se snapshot a L3 sin pedir permiso;
(2) **detalle a pedido**: patrón temporal/comparativo/exacto abre L3 con
filtro de fecha y cita textual verificada; (3) **consolidación en 2 tiers**:
heurística determinista (decisiones, compromisos, código, consejos, emociones,
personas, preferencias) + hook LLM pendiente en `service.consolidate`.
Nada depende de palabras mágicas del usuario.

## Cómo leer cada caso

`FLUJO:` niveles consultados en orden. `DEVUELVE:` qué ve el modelo.
`GUARDA:` qué persiste tras el turno. `NIVEL:` memoria que decide.

## L0 — hilo inmediato (1-10)

1. `hola` → FLUJO: L0. DEVUELVE: saludo con tono del hilo. GUARDA: last_turn. NIVEL: L0.
2. `sigue` → FLUJO: L0 últimos turnos. DEVUELVE: continúa sin pedir contexto. GUARDA: last_turn. NIVEL: L0.
3. `y entonces qué pasó` → FLUJO: L0 + L1. DEVUELVE: retoma hilo. GUARDA: last_turn. NIVEL: L0.
4. `repite lo último` → FLUJO: L0. DEVUELVE: cita literal del turno. GUARDA: nada. NIVEL: L0.
5. `en resumen, qué llevamos` → FLUJO: L0 + L1. DEVUELVE: resumen del hilo. GUARDA: last_turn. NIVEL: L0/L1.
6. Cambio de modo y vuelta (`interview` → `code` → `interview`) → FLUJO: L0 por modo + L1 por modo. DEVUELVE: cada modo retoma lo suyo. GUARDA: last_turn por modo. NIVEL: L0/L1.
7. `corrige lo que acabas de decir` → FLUJO: L0. DEVUELVE: autocorrección. GUARDA: last_turn + episódica decision si hay cambio. NIVEL: L0/L2.
8. Hilo de 30 turnos, pregunta del turno 2 → FLUJO: L0 (24 turnos) + L2. DEVUELVE: lo viejo vía retrieval, no L0. GUARDA: last_turn. NIVEL: L0 desborda a L2.
9. Reinicio de app, `dónde íbamos` → FLUJO: L0 localStorage + L1. DEVUELVE: retoma. GUARDA: last_turn. NIVEL: L0/L1 persistidos.
10. `olvida lo último que dije` → FLUJO: L0. DEVUELVE: confirma; borra turno local. GUARDA: nada en L2. NIVEL: L0 (L2 append-only no se borra por chat).

## L1 — estado por modo (11-25)

11. `interview`: `en qué pregunta íbamos` → FLUJO: L1 interview. DEVUELVE: last_turn. NIVEL: L1.
12. `english`: `sigue la práctica de ayer` → FLUJO: L1 english. DEVUELVE: tema + nivel. NIVEL: L1.
13. `code`: `retomamos el pool` → FLUJO: L1 code + L2. DEVUELVE: archivo + estado. NIVEL: L1/L2.
14. `meeting`: `qué action items quedaron` → FLUJO: L1 meeting + L2 commitments. DEVUELVE: lista. NIVEL: L1/L2.
15. `debug`: `el error de ayer seguía, qué probamos` → FLUJO: L1 debug + L2 bugfix. DEVUELVE: pasos probados. NIVEL: L1/L2.
16. `writing`: `cómo iba mi artículo` → FLUJO: L1 writing. DEVUELVE: borrador + tono. NIVEL: L1.
17. `general`: `qué estábamos viendo` → FLUJO: L1 general. DEVUELVE: tema. NIVEL: L1.
18. Contaminación cruzada: entrevista no menciona código → FLUJO: L1 aislado por scope. DEVUELVE: solo su modo. NIVEL: L1 (test: code no ve interview).
19. TTL vencido (7 días sin usar modo) → FLUJO: L1 vacío + L2. DEVUELVE: reconstruye desde episódica. NIVEL: L1 expira, L2 permanece.
20. `cambiamos de proyecto, mismo modo` → FLUJO: L1 con projectId. DEVUELVE: estado del proyecto pedido. NIVEL: L1.
21. `qué modos tienen tarea pendiente` → FLUJO: status taskByMode. DEVUELVE: conteo por modo (inspector). NIVEL: L1.
22. `borra lo de entrevista` → FLUJO: L1 delete por scope. DEVUELVE: confirma; L2 intacto. NIVEL: L1 (L2 no se borra).
23. Dos proyectos mismo modo → FLUJO: L1 filtra projectId. DEVUELVE: el correcto. NIVEL: L1.
24. `resume todo lo pendiente por modo` → FLUJO: L1 todos + commitments L2. DEVUELVE: agenda. NIVEL: L1/L2.
25. Modo nuevo sin historial → FLUJO: L1 vacío + kernel + facts. DEVUELVE: arranca con identidad, sin inventar pasado. NIVEL: kernel.

## L2 — episódica y decisiones (26-45)

26. `qué decidimos del pool` → FLUJO: L2 hybrid top5. DEVUELVE: decisión vigente. NIVEL: L2.
27. Decisión contradicha (`Redis` → `Valkey`) → FLUJO: L2 filtra superseded. DEVUELVE: Valkey, no Redis. NIVEL: L2 causal.
28. `por qué elegimos Valkey` → FLUJO: L2 rationale. DEVUELVE: motivo + fecha. NIVEL: L2.
29. `cuándo lo decidimos` → FLUJO: L2 timestamp. DEVUELVE: fecha. NIVEL: L2.
30. Paráfrasis (`fast store` por `cache`) → FLUJO: vectorial rescata, BM25 ciego. DEVUELVE: igual acierta (adaptive RRF). NIVEL: L2 vector.
31. `recuérdame mañana entregar el reporte` → FLUJO: heurística commitment. GUARDA: L2 commitment. DEVUELVE: confirmación + aparece en identity commitments. NIVEL: L2.
32. `qué compromisos tengo` → FLUJO: L2 commitments activos. DEVUELVE: lista. NIVEL: L2.
33. Compromiso cumplido → FLUJO: invalidate. DEVUELVE: desaparece de activos, queda en ledger. NIVEL: L2.
34. `qué prefiero para los temas` → FLUJO: perfil facts. DEVUELVE: gusto estable. NIVEL: perfil L2.
35. `a partir de ahora responde en inglés técnico` → FLUJO: updateUserPreference. GUARDA: perfil. DEVUELVE: aplica desde ya. NIVEL: perfil.
36. `cómo soy cuando reviso código` → FLUJO: kernel + facts. DEVUELVE: espejo de estilo. NIVEL: identidad.
37. `qué opinas de mi diseño, sé honesto` → FLUJO: kernel franqueza + L2. DEVUELVE: crítica directa estilo Kiva. NIVEL: identidad/L2.
38. Contradicción entre turnos (`nunca reintentar` vs `reintentar 3 veces`) → FLUJO: L2 trae vigente + superseded marcado. DEVUELVE: vigente con aviso de cambio. NIVEL: L2 causal.
39. `quién decidió eso sin mí` → FLUJO: L2 author + decision ledger forense. DEVUELVE: autor + fecha + opinión registrada. NIVEL: L2/L3.
40. `dame el contexto del proyecto X` → FLUJO: L2 filtra projectId. DEVUELVE: solo X. NIVEL: L2.
41. `qué bugs resolvimos esta semana` → FLUJO: L2 category=bugfix + rango fecha. DEVUELVE: lista. NIVEL: L2.
42. `qué aprendimos del incidente` → FLUJO: L2 rationale. DEVUELVE: lección. NIVEL: L2.
43. `repite mi regla de commits` → FLUJO: perfil fact. DEVUELVE: regla exacta. NIVEL: perfil.
44. `cambia mi regla de commits a X` → FLUJO: upsert por key. GUARDA: perfil actualizado. DEVUELVE: confirma. NIVEL: perfil.
45. `qué sabes de mí` → FLUJO: kernel + perfil + commitments + L2 top. DEVUELVE: autorretrato. NIVEL: todos.

## L3 — detalle exacto forense (46-65)

46. `qué hicimos ayer, dame el código exacto` → FLUJO: L2 + L3 con startDate=endDate=ayer. DEVUELVE: snapshot verificado, cita textual. GUARDA: auto-capture ya lo tenía. NIVEL: L3.
47. `cómo estaba el pool antes del cambio` → FLUJO: L3 code_snapshot previo. DEVUELVE: versión anterior literal. NIVEL: L3.
48. `compara antes y después` → FLUJO: L3 trae 2 artefactos. DEVUELVE: lado a lado. NIVEL: L3.
49. `dame las 3 modificaciones` → FLUJO: L3 top2 + L2 tercera. DEVUELVE: 3 con fechas. NIVEL: L3/L2.
50. `el SHA del artefacto del deploy` → FLUJO: L3 metadata sha256. DEVUELVE: hash. NIVEL: L3.
51. `qué error salió en el log del martes` → FLUJO: L3 raw_log con fecha. DEVUELVE: línea exacta. NIVEL: L3.
52. `muéstrame el diff completo` → FLUJO: L3 full_diff. DEVUELVE: diff íntegro. NIVEL: L3.
53. `qué línea falló, textual` → FLUJO: L3. DEVUELVE: cita sin parafrasear. NIVEL: L3.
54. `el código que me diste hace 2 semanas` → FLUJO: L3 rango fecha. DEVUELVE: snapshot. NIVEL: L3.
55. Sin artefacto guardado (solo se habló) → FLUJO: L3 vacío + L2 resúmenes. DEVUELVE: resúmenes + aviso honesto de que no hay snapshot. NIVEL: L2 con degradación explícita.
56. Hash mismatch (corrupción) → FLUJO: L3 integrity=hash_mismatch. DEVUELVE: NO cita, avisa. NIVEL: L3 integridad.
57. `qué archivo tocamos` → FLUJO: L3 filePath. DEVUELVE: ruta. NIVEL: L3.
58. `todo lo del deploy de ayer` → FLUJO: L3 sessionId+fecha. DEVUELVE: lote. NIVEL: L3.
59. Truncado (>4000 chars) → FLUJO: L3 truncated=true. DEVUELVE: parte + ref forensic id. NIVEL: L3.
60. `quién aprobó el cambio, con fecha y hash` → FLUJO: L3 metadata + L2 author. DEVUELVE: quién/cuándo/hash. NIVEL: L3/L2.
61. Pregunta normal que menciona `error` sin pedir exactitud → FLUJO: L2 (patrón exige contexto comparativo/exacto/temporal; palabra suelta no abre L3). DEVUELVE: resumen humano. NIVEL: L2.
62. `dame el error ERR_X` → FLUJO: L3 query exacta. DEVUELVE: ocurrencias. NIVEL: L3.
63. `cómo estaba configurado antes de esa modificación` → FLUJO: L3 previo por fecha. DEVUELVE: config anterior. NIVEL: L3.
64. `qué cambiamos entre el lunes y el viernes` → FLUJO: L3 rango. DEVUELVE: cambios del rango. NIVEL: L3.
65. L3 apagado (servicio caído) → FLUJO: L2 solo. DEVUELVE: resúmenes, sin romper chat. NIVEL: degradación.

(Continúa en `CASOS_MEMORIA_100_PARTE2.md`: casos 66-100 humano/emocional + límites + 8 preguntas para el experto.)
