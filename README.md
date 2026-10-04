# KIVA — AI Assistant (cognitive twin console)

KIVA es un gemelo cognitivo de escritorio para Windows: consola conversacional en
tiempo real con memoria persistente (HOCMA), voz local y aislamiento dual-tenant.

**La interfaz principal es la consola KIVA (Electron)** en
`src/aria-redesign` — reconstruida 1:1 sobre el mock de diseño (ver
[src/aria-redesign/README.md](src/aria-redesign/README.md)). El cliente WPF
(`src/AIAssistant.ClientApp`) actúa como puente de sesión capturada en el
puerto 8010 y conserva su propio overlay y hotkeys.

Estado actual de implementacion:
- Consola KIVA (Electron) completa: chat con enfoque adaptativo (AUTO + lentes),
  sello de enfoque por turno e inspector cognitivo con datos reales del gate.
- HUD overlay funcional sobre el escritorio: campo holografico con tarjetas
  reales (memoria/perfil/tareas/bitacora/grafos), radar cruzando ventanas,
  modo fantasma, anclas y telemetria honesta (STANDBY hasta haber medicion).
- Memoria HOCMA en Electron: episodicos L2, perfil, tarea por modo, ledger de
  decisiones sellado, aislamiento dual-tenant y 121 pruebas de regresion.
- Voz local con provisioning on-demand: Kokoro-82M (8021), F5/Chatterbox (8020)
  o voz del sistema; instalacion de engines desde Settings.
- Sonido de consola WebAudio: cues tonales, reactor de fondo y sello de
  respuesta; silenciable desde la UI.
- Solucion .NET 8 creada con arquitectura por capas.
- Cliente WPF funcional para probar conexion con API, inicializar sesion y enviar turnos de texto.
- Cliente REST tipado para endpoints de sesion/conversacion.
- Base de SessionManager, ConversationManager y PromptPolicy por modo.
- Captura de audio en vivo implementada (WASAPI loopback + microfono opcional).
- Detector de turnos por silencio implementado para cerrar segmentos de voz.
- Pipeline de transcripcion cloud configurable (OpenAI-compatible) integrado.
- Overlay dedicated always-on-top implementado con resaltado de ultimo mensaje de IA.
- Resiliencia HTTP implementada en cliente API (retry + exponential backoff).
- Watchdog de sesion con auto-recover periodico implementado.
- Metricas de latencia por etapa visibles en UI (STT, API, render, total).
- Hotkeys globales del sistema implementados.
- Respuesta de IA integrada via endpoint REST `/sessions/{id}/message`.
- Exportacion de metricas de latencia a JSON y CSV implementada.
- Panel de diagnostico con muestras recientes de latencia integrado.
- Modo de tema claro/oscuro con opcion Sistema (default) implementado.

## Arquitectura

Proyectos principales:
- src/AIAssistant.ClientApp
- src/AIAssistant.Shared.Contracts
- src/AIAssistant.Infrastructure.ApiClient
- src/AIAssistant.Core.Session
- src/AIAssistant.Core.Conversation
- src/AIAssistant.Core.Audio
- src/AIAssistant.Core.Transcription
- src/AIAssistant.Core.Prompting
- src/AIAssistant.UI.Overlay
- src/aria-redesign (React + Tailwind v4 + Motion + Electron-Vite)
- tests/AIAssistant.Tests

## Consola KIVA (Electron) — interfaz principal

El modulo `src/aria-redesign` es hoy la UI completa del asistente (no un
rediseño en curso): consola 1:1 con el mock de diseño, HUD overlay funcional
sobre el escritorio, memoria HOCMA integrada y voz local. Detalles de
arquitectura, contrato entre ventanas y provisioning de voz en su propio README.

Incluye:
- Panel Principal y Vista Overlay (HUD) 1:1 con el mock de diseño.
- Integracion con API real (`/health`, `/sessions`, `/message`) y proveedor
  OpenAI-compatible configurable.
- Runtime desktop via Electron-Vite con lectura de configuracion desde `src/AIAssistant.ClientApp/appsettings.json`.
- Captura de audio real SYS/MIC en Electron con deteccion de turnos, streaming
  STT (`WhisperLocal`/`OpenAiCompatible`/puente) y voz por oracion.
- Memoria HOCMA en el proceso Electron (`electron/memory/*`) con IPC propio y
  suite de regresion (`npm run test:memory`, 121 pruebas).

Comandos (desde raiz del repo):

```powershell
npm install --prefix src/aria-redesign
npm run --prefix src/aria-redesign dev
npm run --prefix src/aria-redesign dev:electron
```

## Documentacion API exacta

Documentacion publicada por backend FastAPI:
- http://127.0.0.1:8010/docs
- http://127.0.0.1:8010/redoc
- http://127.0.0.1:8010/openapi.json

Notas clave de contrato actual:
- El endpoint soportado para mensajes es `POST /sessions/{session_id}/message`.
- El endpoint de streaming recomendado es `POST /sessions/{session_id}/message/stream`.
- Si `/message/stream` no existe en un backend anterior, el cliente hace fallback automatico a `/message`.

Uso recomendado para otros clientes:
- Importar contrato desde /openapi.json.
- Generar cliente HTTP tipado segun stack (httpx/requests, Dio, Retrofit, etc.).
- Flujo minimo: /sessions/import -> /sessions/{id}/conversation/new -> /sessions/{id}/message -> DELETE /sessions/{id}.

## Prerrequisitos

- Windows 10/11
- .NET SDK 8
- API levantada en http://127.0.0.1:8010

## Ejecucion

Arranque rapido (PowerShell, copiar y pegar):

```powershell
cd D:\Proyectos\OTROS\AI-ASSISTANT

# 1) Verificar API
Invoke-RestMethod -Uri http://127.0.0.1:8010/health -Method Get

# 1.1) Verificar sesiones activas (debe haber al menos 1 para iniciar conversacion)
Invoke-RestMethod -Uri http://127.0.0.1:8010/sessions -Method Get

# 2) Compilar
dotnet build AIAssistant.sln

# 3) Ejecutar app (se abre ventana WPF)
dotnet run --project src/AIAssistant.ClientApp/AIAssistant.ClientApp.csproj
```

Primer arranque importante:
- Al pulsar "Reiniciar sesion", la app consulta GET /sessions.
- Si count = 0, intenta primero POST /sessions/import cuando Api.AutoImportBundleOnEmptySessions = true y Api.SessionBundlePath apunta a un bundle valido.
- Si no hay bundle o el import no deja sesion activa, hace fallback a POST /sessions/bootstrap usando Api.BootstrapCaptureFile.
- Si SessionBundlePath esta vacio y BootstrapCaptureFile no existe o no tiene flow valido, el backend seguira en sessions=0 (no es fallo de disponibilidad, falta material de sesion).
- Si /sessions/{session_id}/message devuelve 404 "Model not found", la sesion esta viva pero el modelo capturado en el bundle/NDJSON ya no esta disponible para esa cuenta/backend; recaptura flow o actualiza el model del bundle a uno valido.
- Si una ruta de sesion responde 404/Session not found, la app reintenta una vez recuperando session_id automaticamente.
- En Configuracion > API, el boton "Probar API + sesiones" ya muestra si hay sesiones activas o no.

Si prefieres un unico comando para correr directo (asumiendo API arriba):

```powershell
cd D:\Proyectos\OTROS\AI-ASSISTANT; dotnet run --project src/AIAssistant.ClientApp/AIAssistant.ClientApp.csproj
```

Recuperacion automatica de sesiones desde launcher:
- El script run-ai-assistant.bat ahora intenta asegurar sesion activa cuando detecta sessions=0.
- Prioriza POST /sessions/import usando Api.SessionBundlePath.
- Si import no aplica, hace fallback a POST /sessions/bootstrap con Api.BootstrapCaptureFile.
- Puedes ejecutar solo esta verificacion con:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\ensure-backend-session.ps1 -ConfigPath .\src\AIAssistant.ClientApp\appsettings.json
```

Si al ejecutar no abre la ventana, prueba:

```powershell
cd D:\Proyectos\OTROS\AI-ASSISTANT
dotnet restore AIAssistant.sln
dotnet build AIAssistant.sln
dotnet run --project src/AIAssistant.ClientApp/AIAssistant.ClientApp.csproj
```

Si el proceso corre pero no ves la ventana:

```powershell
# Ver si la app esta viva
Get-Process -Name AIAssistant.ClientApp | Select-Object Id, MainWindowTitle, MainWindowHandle, Responding

# Si aparece con MainWindowHandle > 0, cierrala y vuelve a arrancar
Get-Process -Name AIAssistant.ClientApp -ErrorAction SilentlyContinue | Stop-Process -Force
dotnet run --project src/AIAssistant.ClientApp/AIAssistant.ClientApp.csproj
```

Si aun falla sin mostrar logs en consola, revisa eventos de .NET Runtime:

```powershell
$start=(Get-Date).AddMinutes(-15)
Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=$start} |
  Where-Object { $_.ProviderName -eq '.NET Runtime' } |
  Select-Object -First 5 TimeCreated, Id, Message
```

La configuracion diaria de API/STT/audio se hace desde la UI en el boton "Configuracion".
El archivo appsettings.json queda como soporte avanzado o automatizacion.

## Smoke tests E2E contra API real

Se agregaron pruebas de integracion en tests/AIAssistant.Tests/Integration para validar:
- /health
- bootstrap + /status + /watchdog
- /conversations + /message

Por defecto no se ejecutan automaticamente. Para correrlas en PowerShell:

```powershell
$env:AI_ASSISTANT_RUN_INTEGRATION_TESTS = "true"
$env:AI_ASSISTANT_API_BASE_URL = "http://127.0.0.1:8010/"
dotnet test tests/AIAssistant.Tests/AIAssistant.Tests.csproj --filter "Category=Integration"
```

Nota:
- En backends nuevos existe `POST /sessions/{session_id}/message/stream` para primer token temprano.
- Si el backend no expone esa ruta, el cliente vuelve automaticamente a `POST /sessions/{session_id}/message`.

Para volver al comportamiento normal de unit tests:

```powershell
Remove-Item Env:AI_ASSISTANT_RUN_INTEGRATION_TESTS -ErrorAction SilentlyContinue
dotnet test AIAssistant.sln
```

## CI y packaging

Se agrego el workflow .github/workflows/dotnet-ci-package.yml con:
- Build + unit tests en pushes y pull requests.
- Smoke tests de integracion opcionales en workflow_dispatch.
- Publicacion win-x64 como artefacto en workflow_dispatch o tags v*.

## Flujo de uso en la app

1. Pulsa "Reiniciar sesion" para inicializar session/conversation en el API.
2. Elige perfil activo (Entrevista Asistida o English Practice).
3. Abre "Configuracion" para ajustar API/STT/audio sin editar JSON manualmente.
  - En pestaña "Apariencia" puedes elegir Sistema, Claro u Oscuro.
  - Tema se aplica en vivo al guardar.
  - Puedes usar "Probar conexion /health" antes de guardar.
  - Puedes usar "Restaurar defaults" para volver a valores base.
4. Opcional: marca "Capturar microfono".
5. Pulsa "Iniciar escucha".
6. Cuando se detecta fin de turno por silencio:
  - Si STT esta activo, se transcribe audio y se envia a /message.
  - Si STT esta desactivado, solo se notifica turno detectado.
7. Pulsa "Detener" para finalizar captura.

Nota:
- Al guardar configuracion desde UI, la app avisa reiniciar para aplicar cambios globales (API/STT/audio).
- La ventana de configuracion esta separada por pestañas (API, Transcripcion y Audio) para uso diario.

## Overlay always-on-top

El proyecto incluye una ventana flotante independiente con estas propiedades:
- Siempre al frente (Topmost=true)
- Mostrar/ocultar desde UI principal
- Resalta la ayuda mas reciente
- Historial compacto de mensajes recientes

Controles disponibles:
- Boton "Mostrar/Ocultar overlay"
- Boton "Limpiar historial"

Atajos en ventana principal:
- Ctrl+Shift+L: limpiar historial (atajo local de la ventana)

Atajos globales del sistema:
- Ctrl+Shift+O: mostrar/ocultar overlay
- Ctrl+Shift+S: iniciar/detener escucha

## Endpoints integrados

- GET /health
- GET /sessions
- POST /sessions/bootstrap
- POST /sessions/import
- GET /sessions/{session_id}/status
- GET /sessions/{session_id}/watchdog
- GET /sessions/{session_id}/conversations
- POST /sessions/{session_id}/conversation/new
- POST /sessions/{session_id}/message
- POST /sessions/{session_id}/recover

## Caracteristicas configurables (More / Default / Less)

Significado practico para tu app:

- Warm
  - More: mas cercano/personal.
  - Default: equilibrio neutral.
  - Less: mas profesional/factual.

- Enthusiastic
  - More: mas energia y entusiasmo.
  - Default: energia moderada.
  - Less: tono mas calmado y neutral.

- Headers & Lists
  - More: usa mas formato/listas.
  - Default: balance.
  - Less: mas parrafos, menos estructura de lista.

- Emoji
  - More: usa mas emoji.
  - Default: uso moderado.
  - Less: minimo emoji.

## Regla operativa importante

Solo se puede tener un perfil activo a la vez.

Recomendacion:
1. Activar Perfil A para entrevistas.
2. Cambiar manualmente a Perfil B para practica de ingles.

## Perfiles recomendados

### Perfil A: Entrevista Asistida (ES)

- Preset: Efficient
- Warm: Less
- Enthusiastic: Less
- Headers & Lists: Less
- Emoji: Less

Objetivo:
- Respuestas cortas, naturales y profesionales.
- Facil de decir en voz alta sin sonar "texto de libro".

### Perfil B: English Practice

- Preset: Friendly
- Warm: More
- Enthusiastic: Default
- Headers & Lists: Less
- Emoji: Less

Objetivo:
- Conversacion fluida para speaking.
- Ingles simple (B1) y natural.

## Prompt policy implementada

La app genera prompts por modo:
- Entrevista Asistida: 1-3 frases, tono profesional, accionable.
- English Practice: respuesta corta en ingles y linea final de correccion con prefijo "Fix:".

## Configuracion de audio y STT

Archivo avanzado (opcional): src/AIAssistant.ClientApp/appsettings.json

Recomendado para usuario final:
- Usar el boton "Configuracion" en la app.

Secciones relevantes:
- Api
  - BaseUrl
  - TimeoutSeconds
  - RetryCount
  - InitialBackoffMs
  - AutoImportBundleOnEmptySessions
  - SessionBundlePath
  - SessionImportStrictCheck
  - BootstrapCaptureFile

- SessionHealth
  - WarnBeforeSeconds
  - CheckIntervalSeconds
  - MinHealthySecondsLeft
  - AutoRecover

- Audio
  - SilenceToCloseMs
  - MaxTurnSeconds
  - SpeechDbThreshold
  - MinTurnDurationMs
  - TargetSource (SystemLoopback recomendado)

Flujo visible en el overlay:
- Capturando audio del PC
- Transcribiendo audio
- Enviando a la IA
- Esperando respuesta de la IA
- Renderizando respuesta en UI

Para reducir latencia percibida:
- El cierre por silencio esta configurado con un valor mas agresivo por defecto.
- El render de respuesta mantiene animacion typewriter no bloqueante y de baja duracion.

Nota importante:
- SystemLoopback captura todo el audio que suena en el PC. Si aparecen frases como "suscríbete", "Amara.org" o URLs, suele ser ruido/captions/hallucination del STT sobre audio de baja calidad o silencios, no la API de GPT.
- Para ese caso, mantén SystemLoopback, pero revisa el filtro de transcripción y la configuración del motor STT.

- Transcription
  - Enabled (true por defecto)
  - BaseUrl (endpoint del proveedor STT)
  - Endpoint
  - ApiKey
  - Model
  - Language
  - Prompt
  - TimeoutSeconds

- Diagnostics
  - OutputDirectory (si queda vacio, usa LocalApplicationData/AIAssistant/diagnostics)

Ejemplo minimo para activar STT cloud:
1. Transcription.Enabled = true
2. Transcription.BaseUrl = URL de tu proveedor STT
3. Transcription.Endpoint = ruta del endpoint de transcripcion
4. Transcription.ApiKey = tu clave

## Observabilidad y resiliencia

Implementado:
- Retry y backoff para llamadas HTTP transitorias (408, 429, 5xx y timeouts).
- Watchdog de sesion en bucle periodico con recover automatico configurable.
- Estado de watchdog visible en UI.
- Resumen de latencia visible en UI:
  - p95 total
  - promedio total
  - ultimo STT/API/render
- Tabla de diagnostico con muestras recientes (hora, origen, STT, API, render, total, turno audio).
- Exportacion bajo demanda de metricas a JSON/CSV desde UI principal.

## Siguientes pasos de implementacion

1. Añadir mezcla y diarizacion basica de fuentes (sistema/microfono) para mayor control de contexto.
2. Afinar umbrales de deteccion de silencio por entorno de ruido.
3. Persistir historico opcional cifrado con retencion configurable.
4. Integrar instalador (MSIX o Inno Setup) sobre el output win-x64 ya publicado por CI.
5. Definir entorno de staging con API real para ejecutar smoke tests programados (nightly).
