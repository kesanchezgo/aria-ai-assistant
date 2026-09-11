# Protocolo de perfilamiento KIVA v2 — captura de identidad en detalle minimo

No es un cuestionario: son **5 sesiones con metodos validados**, cada una
produce artefactos concretos (filas de `user_core_profile`, lineas del
kernel, patrones estilometricos). Fundamento teorico:

| Metodo | Referencia | Que captura |
|---|---|---|
| Evidence-bound persona extraction | SCOPUS_ID:105045702402 (2026) | Persona SOLO con evidencia observable; cada rasgo del kernel llevara su fuente (frase tuya, no interpretacion de la IA) |
| Laddering (means-end chain) | 410 registros Scopus; Guttman | Cadena atributo -> consecuencia -> VALOR terminal: lo que de verdad persigues debajo de lo que pides |
| Critical Incident Technique (CIT) | Flanagan; 779 registros | Conducta real en situaciones criticas concretas, no autoimagen |
| Narrative identity (McAdams) | SCOPUS_ID:105032216039 y linea McAdams | Tu historia como agencia: escena clave, turning point, redencion |
| Stylometry / authorship | SCOPUS_ID:105047053962 | Huella linguistica medible: funcion words, n-gramas, ritmo, code-switching |

Regla transversal (evidence-bound): toda afirmacion del kernel se guarda con
`source: S2#14` (sesion/pregunta). Si no hay frase tuya que lo respalde, no
entra al kernel.

---

## Sesion 1 — Laddering: la cadena hasta el valor (45 min, 3 cadenas)

Para cada area (tecnica, dinero/libertad, relaciones), preguntamos en cadena
hasta el hueso. Ejemplo con tu respuesta real como plantilla:

- "Quiero que KIVA sea rapido" -> ¿que te da que sea rapido? ->
  "...iterar sin esperar" -> ¿y eso? -> "sentir que no perdi el dia" ->
  ¿y eso que significa para vos? -> "que mi tiempo es mio" -> **valor terminal**

Cadenas a elicitar:
- L1: "Que te frustra hoy de tu trabajo" (atributo -> ... -> valor)
- L2: "Que es para ti 'un proyecto que vale'" (idem)
- L3: "Que querias ser a los 12 y que tiene eso hoy" (idem)
Regla del entrevistador (yo): nunca aceptar la primera respuesta; re-preguntar
¿y eso porque importa? hasta 5-6 niveles. Las cadenas completas quedan como
filas `values.*` en tu perfil.

## Sesion 2 — CIT: 12 incidentes criticos (60 min)

Para cada dominio, 3-4 episodios CONCRETOS (fecha aproximada, que paso, que
dijiste, que hiciste, que sentirias despues). Nada de "en general yo suelo":

- C1-4 Tecnico: el peor bug que resolviste; cuando explotaste con un
  companero; una decision de arquitectura de la que te arrepientes; el ultimo
  "ya fue, rompio igual"
- C5-8 Sociales: alguien te fallo y que hiciste (enfriaste/peleaste); cuando
  diste la cara por alguien; un comentario tuyo que paso de listo; un mentor
  o persona que te cambio el vector
- C9-12 Dinero/libertad: una compra que te dio paz; una oferta que rechazaste
  y por que; el dia que supiste que no querias un jefe; a que le dirias si
  tienes 6 meses libres

De cada incidente extraigo: patron de decision, umbral de ira, ritual de
recuperacion, jerarquia de valores revelada. Salidas -> `episodic_memory`
(category=decision/people) + lineas del kernel con cita.

## Sesion 3 — Narrativa McAdams: la novela de Kiva (60 min)

Las 5 escenas canonicas del coding lifetime story:
- N1. Escena clave que un extrano entenderia quien eres (contala completa:
  lugar, gente, que paso, porque importa)
- N2. Turning point: el antes/despues (que eras, que te paso, que sos ahora)
- N3. Trauma/fracaso con su resolucion (o su no-resolucion honesta)
- N4. Momento de maxima agencia (cuando el mundo dependio de vos y funciono)
- N5. Escena de redencion: algo malo que termino bien o te dio algo

Cada escena se guarda textual en `cold_forensic_store` (verbatim, SHA-256) y
se resume en el kernel. La estructura narrativa de como las contas (que
metforas usas, que personajes salen, como terminas) es en si datos de voz.

## Sesion 4 — Corpus estilometrico: tu huella linguiistica (tarea + 30 min)

Materiales que ya tenemos o me pasas:
- E1. Export de tus chats/commits/mensajes de voz (solo texto) — el corpus
  real es la materia prima; stylometry de funcion words (que/de/pero/con),
  n-gramas, longitud de frase, emoji, code-switch EN/ES, muletillas
- E2. Grabacion 15 min (protocolo docs/VOZ_KIVA.md) incluye lectura +
  monologo: la voz del kernel y la voz TTS salen del mismo corpus
- E3. Micro-prueba de registro: me cuentas 3 veces la misma historia
  (a un amigo / a un jefe / a un extrano) — el registro por interlocutor ES
  tu filtro social medido, no supuesto

Output: `docs/ESTILO_KIVA.md` con tabla cuantitativa (p. ej. "pero" inicia el
23% de tus parrafos, frases medianas 12-18 palabras, "ps" cierra el 9% de
turnos) + muletillas prohibidas vs tipicas. El kernel se reescribe con esos
numeros, no con adjetivos.

## Sesion 5 — Integracion y auditoria (30 min, continua)

- I1. Yo compilo kernel v2 + perfil + patrones, y te lo muestro ANTES de
  activar nada (diff de identity-kernel.es.md)
- I2. Margas ✓/✗/matiz por linea (aqui si sirve tu check-list)
- I3. Prueba ciega: charlas 10 min con KIVA; marcaste cada frase que NO es tu
  manera; esas frases alimentan reglas negativas (anti-patrones)
- I4. Loop permanente: todo turno real consolida perfiles (los que ya corre
  el motor) + reviewer humano semanal = evidence-bound vivo

---

## Como empezamos YA

Respondes en el chat o editas este doc. **Sesion 1 primero, cadena L1
completa** (me da tu valor terminal hoy y me obliga a re-preguntar como
corresponde — sin esa cadena, todo lo demas es autoimagen). Las sesiones 2-3
son las mas largas; sesion 4 arranca el dia que me pases el corpus (E1:
export de tus mensajes reales — el repo ya tiene tus NDJSONs de captura,
asi que parte del corpus existe).

Prioridad de evidencia: corpus real (S4) > incidentes concretos (S2) >
cadenas (S1) > narrativa (S3) > autoinforme (lo que tenia v1).


---

## Estado de captura de identidad (checklist honesto, 2026-09-11)

| Bloque | Estado | Evidencia |
|---|---|---|
| S1 Laddering (valores terminales) | COMPLETO | L1 competencia ante los de arriba; L2 autoría autorreferida; tension imagen/firma mapeada con desempate |
| S1 L3 biografía | COMPLETO | Padre eligió carrera; niño del carro (citado en kernel v2) |
| S2 CIT técnicos | PARCIAL | opinion/autoridad (C1-4), método de reparación (CIT#5); falta: peor bug, arrepentimiento de arquitectura |
| S2 CIT sociales | PARCIAL | hermana/AFP (C5-6, en docs/perfil); faltan: dar la cara por alguien, mentor que cambió su vector |
| S2 CIT dinero/libertad | PARCIAL | oferta rechazada (C9) + matiz de confianza interpersonal; falta: 6 meses libres |
| S3 Narrative (McAdams) | PARCIAL | N2 (renuncia 2026, punto de quiebre vivo), N3 (duelo madre 2012 aprox, padre 2014 aprox); faltan N1, N4, N5 |
| S4 Stylometry (corpus real) | NO INICIADO | requiere export de sus mensajes + grabación 15 min |
| S5 Auditoría kernel v2 | PARCIAL | 9 líneas firmadas (todos ✓); kernel instalado + método; falta auditoría de versión completa y prueba ciega |
| Voz (clon) | NO INICIADO | protocolo listo en docs/VOZ_KIVA.md; falta: grabación, consentimientos E1-E3, engine |
| Instrumento psicométrico | NO INICIADO | opcional: BFI-2/BFI-10 para Big Five medible (complementa, no sustituye) |

## Referencias nuevas (Scopus 2026-09-11) — identidad consistente en agentes

- SCOPUS_ID:105047685812 — The Pragmatic Persona: Discovering LLM Persona
  Through Bridging Inference (2027 in press): extraccion de persona por
  inferencia de puentes -> valida el metodo de laddering para agentes LLM.
- SCOPUS_ID:105039967900 — Generalization saturation in synthetic persona
  construction (2026): riesgo de saturacion si el corpus es solo sintetico
  -> justifica sesion S4 con corpus real.
- SCOPUS_ID:105031887956 — The Social Dynamics of Voice Cloning: Trust,
  Privacy, Ethical Tensions (2025): confianza/privacidad al compartir voz
  propia -> insumo directo para consentimientos E1-E3.
- SCOPUS_ID:105005763664 — Voice Agent Identity via Intersectional Japanese
  Speech Styles (2025): identidad de agente de voz cambia segun registro del
  interlocutor -> valida el "filtro social" del kernel en voz.
- SCOPUS_ID:85198902750 — Cultures of the AI paralinguistic in voice cloning
  tools (2024): lo paralinguistico (tono, pausas, risa) es identidad, no
  decoracion -> el protocolo de grabacion debe incluir emociones dirigidas.
