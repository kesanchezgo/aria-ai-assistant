# 100 casos de memoria — KIVA (para feedback de experto) — PARTE 2/2

## Humano/emocional (66-85)

66. `qué pasó el 14 de abril de 1993 que te conté` → FLUJO: fecha→rango + L2/L3. DEVUELVE: evento o ausencia honesta. NIVEL: L2/L3.
67. `lo que me agobia, dame otro consejo` → FLUJO: L2 advice previo + event. DEVUELVE: consejo NUEVO, no repite. GUARDA: advice+event. NIVEL: L2.
68. `te conté de mi hermana, qué me aconsejaste` → FLUJO: L2 people+advice. DEVUELVE: coherente con historia. NIVEL: L2.
69. `cómo me siento últimamente según lo que te cuento` → FLUJO: L2 events emocionales. DEVUELVE: patrón, no diagnóstico. NIVEL: L2.
70. `estoy ansioso por la entrevista` → FLUJO: guarda event + L1 interview. DEVUELVE: apoyo + retoma preparación. GUARDA: event. NIVEL: L2/L1.
71. `me fallaron otra vez, qué hago` → FLUJO: kernel distanciamiento + people. DEVUELVE: consejo coherente con valores. NIVEL: identidad/L2.
72. `felicítame, pasé la entrevista` → FLUJO: L1 interview + event. DEVUELVE: celebra + actualiza estado. GUARDA: event + L1. NIVEL: L1/L2.
73. `ya no quiero hablar de eso` → FLUJO: marca preferencia no-go. GUARDA: preference. DEVUELVE: respeta y cambia tema. NIVEL: perfil.
74. `qué música me gusta para concentrarme` → FLUJO: perfil preference. DEVUELVE: gusto. NIVEL: perfil.
75. `con quién trabajo mejor` → FLUJO: people + facts. DEVUELVE: nombres y por qué. NIVEL: L2/perfil.
76. `qué me motivó a estudiar sistemas` → FLUJO: kernel vocación + events. DEVUELVE: historia del niño del carro. NIVEL: identidad.
77. `estoy pensando en renunciar` → FLUJO: kernel + commitments + events. DEVUELVE: espejo franco, frena mediocridad. NIVEL: identidad/L2.
78. `dame un consejo que no me hayas dado` → FLUJO: L2 advice previos. DEVUELVE: nuevo, cita que evita repetir. NIVEL: L2.
79. `cómo era mi papá según lo que te conté` → FLUJO: people + kernel. DEVUELVE: memoria afectiva. NIVEL: L2/identidad.
80. `qué me dijo el jefe la última vez` → FLUJO: L2 conversation + ledger. DEVUELVE: cita + tu opinión registrada. NIVEL: L2/L3.
81. `resúmeme mi semana emocional` → FLUJO: L2 events rango. DEVUELVE: patrón semanal. NIVEL: L2.
82. `qué me prometiste` → FLUJO: commitments. DEVUELVE: lista verificable. NIVEL: L2.
83. `cumplimos lo del reporte` → FLUJO: invalidate commitment. DEVUELVE: cierra + celebra. NIVEL: L2.
84. `no me gusta cómo me hablaste ayer` → FLUJO: guarda preference tono. DEVUELVE: ajusta + pide disculpa estilo Kiva. NIVEL: perfil.
85. `háblame como siempre` → FLUJO: kernel voz. DEVUELVE: arequipeño natural. NIVEL: identidad.

## Límites y fallos honestos (86-100)

86. `qué pensaba hace un año` (sin datos) → DEVUELVE: ausencia honesta, no inventa. NIVEL: ninguno.
87. Dos personas mismo nombre → DEVUELVE: pide desambiguación. NIVEL: people.
88. Fecha ambigua (`el viernes` sin contexto) → DEVUELVE: pregunta cuál. NIVEL: fechas.
89. Código sin fences (pegado plano) → auto-capture NO dispara; solo heurística. Límite conocido. NIVEL: L3 parcial.
90. Turno <120 chars sin keywords → no consolida; solo L1 last_turn. Límite conocido. NIVEL: L1.
91. Contradicción sin supersedes explícito → retrieval trae ambos, el modelo decide por fecha. NIVEL: L2.
92. Forense lleno de fillers → FTS keyword exacto rescata aguja (FFR 1.0 en bench). NIVEL: L3.
93. Paráfrasis total sin overlap → vectorial rescata (bench paraphrase). NIVEL: L2 vector.
94. Memoria apagada en ajustes → chat funciona sin memoria. NIVEL: degradación.
95. DB corrupta → IPC guard devuelve error, chat sin memoria. NIVEL: degradación.
96. `borra todo lo que sabes de mí` → L2 append-only NO borra; explica ledger + ofrece invalidar. Límite de diseño. NIVEL: L2.
97. Idioma mezclado ES/EN → stopwords bilingües + embeddings multilingües. NIVEL: L2.
98. Pregunta de otro modo en modo actual → L1 del modo actual + L2 global; no contamina. NIVEL: L1/L2.
99. `dame TODO lo que sabes` → presupuestos recortan (5.6k chars); ofrece inspector. NIVEL: presupuestos.
100. Alucinación del modelo con memoria correcta → kernel ordena corrección estilo Kiva (`la regué, lo corrijo`). NIVEL: identidad.

## Preguntas para el experto (qué feedback pedir)

1. ¿El auto-capture de todo reply con fences a L3 es correcto, o debería filtrar por tamaño/intención para no llenar forense de snippets triviales?
2. ¿El patrón de detalle a pedido (temporal/comparativo/exacto) cubre los gatillos reales, o conviene un clasificador LLM liviano en vez de regex?
3. ¿La heurística de consolidación en 7 categorías es suficiente como tier-1, o hay categorías humanas críticas faltantes?
4. ¿TTL de 7 días para L1 es razonable, o debería ser por modo (entrevista 30 días, general 1 día)?
5. ¿Vectorizar solo episódica y dejar perfil/task/forense/kernel en lookup exacto es la decisión correcta?
6. ¿El ledger append-only sin borrado real cumple con derecho al olvido, o se necesita borrado físico con prueba criptográfica?
7. ¿Top-5 memorias + 5.6k chars de bloque es suficiente, o el presupuesto debería adaptarse por modo?
8. ¿Falta alguna clase de memoria humana (sueños, metas de vida, relaciones con peso emocional) que el schema no cubre?
