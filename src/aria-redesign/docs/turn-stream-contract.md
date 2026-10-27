# Contrato del ciclo de turno — `runTurnStream` / `useTurnStream`

Documentado ANTES de la extracción (revisión 2026-10: "primero documentar su
contrato y probar cancelación, cambio de sesión, errores y consolidación;
después extraer sin cambiar comportamiento"). Este documento describe el
comportamiento EXACTO que `sendPromptWithBackend` tenía en MainWindow.tsx y
que `src/lib/turnStream.ts` conserva verbatim.

## Entrada

```ts
runTurnStream(deps, { prompt, fallbackText, signal?, allowRecovery? })
```

- `prompt` — texto del turno del usuario.
- `fallbackText` — mensaje mostrado si falla todo el pipeline SOLO en la ruta
  backend (la ruta OpenAiCompatible muestra el error real, nunca el fallback).
- `signal` — cancelación del usuario (botón stop / barge-in).
- `allowRecovery` (default `true`) — las reintentaciones internas lo pasan en
  `false`: máximo UN reintento por turno; sin esto un backend roto provocaría
  un bucle de reintentos infinito.

## Dos rutas mutuamente excluyentes

### Ruta A — `provider === 'OpenAiCompatible'` (streaming por IPC)

1. `setThinking(true)`, `setLiveThroughput(null)` al inicio (siempre, ambas rutas).
2. Crea la burbuja AI VACÍA primero (`addMessage` con `content: ''`) — el id
   existe antes del primer delta para que el delta tenga dónde aterrizar.
3. Detiene el TTS previo (`sentenceTTSRef.current?.stop()`).
4. Si `voice.enabled`: nuevo `SentenceTTSScheduler` (el scheduler ES la voz;
   `speakWithKivaVoice` NO se llama — evita doble audio). `onStateChange`
   mapea speaking→`setSpeakingMessageId(createdId)`, resto→null. Los deltas
   alimentan `sentenceTTS.feed(delta)` además de la burbuja.
   Si la voz está apagada: solo burbuja.
5. Streaming vía `deps.sendWithOpenAiProviderStreaming(activeMode, prompt,
   onDelta, signal, createdId)`; después `flush(finalText.slice(streamedText.length))`
   al TTS (el residuo entre lo streamado y el texto final).
6. Éxito: `play('seal')`, latencia, `attachReplyMeta`, **consolidación**
   `consolidateTurn(prompt, finalText)` (no bloqueante, `.then` →
   `attachMemoryFootprint(createdId)`), throughput, stats (api/p95/tokens/words),
   `turnStats.ok+1/total+1`, `apiConnection 'online'`, status con el modelo.
7. RETURN — la ruta A nunca cae a la B.

### Ruta B — backend (cliente API, `client.sendMessageStreaming`)

1. Sesión: si no hay cliente/sesión, `initializeBackend()`; si no hay sesión
   lista → throw `No hay sesion activa en backend`.
2. `ensureModeConversation(client, sessionId, activeMode, operatorLabel)` —
   un chat por modo; el id resultante se bindea a `conversationIdRef` +
   `setConversationId` si cambió. Si no se puede preparar, NO se envía al
   chat anterior por accidente (throw implícito del helper).
3. Health check NO bloqueante (`void checkBackendSessionHealth().then(...)`).
4. TTS: scheduler solo con voz habilitada; `sentenceTTSRef` a null si no.
   El scheduler captura `streamMessageId` POR CIERRE (`?? -1` antes del primer
   delta) — el id real llega con el primer delta.
5. `onTextDelta`: en el PRIMER delta crea la burbuja (`streamMessageId`) +
   `play('seal')`; acumula, appenda, `sentenceTTS?.feed`, throughput vivo.
6. Post-respuesta: `parseMessagePayloadMeta(response.response)`; binding
   dinámico del conversation id (`resolveDynamicIdentifier(['conversation_id',
   'conversationId'])` + `bindConversationIdToMode`).
7. Recuperación `conversationDeleted` (solo con `allowRecovery`): 
   `recoverConversationAfterDeletion` → reintento único con `allowRecovery: false`.
8. Texto vacío (solo con `allowRecovery`): `initializeBackend(true)` →
   reintento único. Sin recuperación → throw `API sin respuesta util: <reason>`.
9. Reconciliación del texto final con el stream (4 casos, verbatim):
   sin burbuja → mensaje completo + `speakWithKivaVoice` (voz apagada en
   streaming parcial, por eso aquí SÍ se llama); stream vacío → replace;
   final extiende al stream → append del residuo; resto → replace.
10. Éxito: consolidación + footprint (con `streamMessageId`), latencia, stats,
    `turnStats.ok+1/total+1`, status de backend.

## Cancelación (contract: AbortError)

`DOMException` con `name === 'AbortError'` → **return silencioso**: no cuenta
como fallo (`turnStats` intacto), no muestra error, `finally` resetea
`setThinking(false)`. Cualquier otra excepción sigue al manejo de error.

## Cambio de sesión (contract: recuperación única)

Tres gatillos de recuperación, TODOS limitados por `allowRecovery`:
`conversation_deleted` → recover + rebind de conversación; texto vacío →
refresh de sesión; error de sesión perdida (404 / `session not found`) →
`initializeBackend(true)` + reintento. El reintento llama a `runTurnStream`
con `allowRecovery: false` — máximo un salto.

## Errores (contract: visible, contado, sin fallback silencioso en ruta A)

- Ruta A: mensaje visible `No pude responder con <model>: <detail>`,
  `turnStats.total+1` (ok sin cambio), `apiConnection 'offline'`, status con
  el detalle. NUNCA el fallback genérico.
- Ruta B (no-OpenAiCompatible): mensaje `fallbackText`, stats contabilizan el
  fallback, offline, status `Error de API: <detail>. Fallback temporal.`
- `finally` SIEMPRE: `setThinking(false)`.

## Consolidación (contract: el gemelo recuerda)

Ambas rutas: `consolidateTurn(prompt, finalText)` NO bloquea el turno
(fire-and-forget) y al resolver adjunta la huella real de memoria
(`attachMemoryFootprint`) al mensaje del turno. La consolidación NUNCA
rompe el chat (try/catch vive dentro del bridge).

## Deuda conocida (documentada, no cambia en la extracción)

- `turnFocusRef.current` se lee al crear cada mensaje (getter `deps.turnFocus`).
- El scheduler TTS de la ruta B captura `streamMessageId` por cierre: el
  `speaking` previo al primer delta apunta a `-1` (id inválido) — behavior
  original preservado.
- `setStats`/`setTurnStats` usan actualización funcional — los deps reciben
  updater functions, no valores.
