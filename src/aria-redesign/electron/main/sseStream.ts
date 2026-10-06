/**
 * Consumidor SSE compartido por el handler de chat en streaming.
 * Extrae deltas de texto de ambos formatos (Responses API { delta } y
 * Chat Completions { choices[].delta.content }) y aborta cuando el upstream
 * se queda mudo: un stream estancado nunca debe colgar la consola.
 * Aislado en un módulo propio para poder testearlo sin Electron.
 */

export interface SseConsumeOptions {
  onDelta: (delta: string) => void
  controller: AbortController
  /** Cada evento data: parseado (para acumular tool_calls del stream). */
  onParsed?: (parsed: Record<string, unknown>) => void
  /** Sin datos nuevos en este lapso → abort. Default 15s. */
  idleTimeoutMs?: number
  /** Frecuencia de chequeo del idle. Default 5s; los tests la bajan. */
  idleTickMs?: number
}

export interface SseConsumeResult {
  text: string
  idleTimedOut: boolean
}

const IDLE_TICK_MS = 5_000
const DEFAULT_IDLE_TIMEOUT_MS = 15_000

function abortError(): Error {
  const e = new Error('Stream abortado')
  e.name = 'AbortError'
  return e
}

export class SseIdleTimeoutError extends Error {
  constructor(ms: number) {
    super(`Sin datos del stream en ${ms}ms`)
    this.name = 'SseIdleTimeoutError'
  }
}

/** Extrae el delta de texto de un evento SSE en cualquiera de los dos formatos. */
export function extractSseDelta(parsed: Record<string, unknown>): string | null {
  if (typeof parsed.delta === 'string' && parsed.delta) return parsed.delta
  const choices = parsed.choices as Array<{ delta?: { content?: string } }> | undefined
  return choices?.[0]?.delta?.content ?? null
}

export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  opts: SseConsumeOptions,
): Promise<SseConsumeResult> {
  // Señal ya abortada antes de empezar: cancelación inmediata, sin esperar
  // al idle check (que reportaría el error equivocado).
  if (opts.controller.signal.aborted) {
    throw abortError()
  }
  const idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
  const idleTickMs = opts.idleTickMs ?? IDLE_TICK_MS
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let sse = ''
  let text = ''
  let lastDataTime = Date.now()
  let idleTimedOut = false

  return await new Promise<SseConsumeResult>((resolve, reject) => {
    let settled = false
    let idleCheck: ReturnType<typeof setInterval> | null = null
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      if (idleCheck) clearInterval(idleCheck)
      opts.controller.signal.removeEventListener('abort', onAbort)
      void reader.cancel().catch(() => {})
      fn()
    }
    const finishAbort = () => {
      const reason = opts.controller.signal.reason
      // propagar el motivo real del abort (p.ej. presupuesto del agente
      // agotado) en vez de un 'Stream abortado' genérico
      finish(() => reject(reason instanceof Error && reason.message ? reason : abortError()))
    }
    const onAbort = () => finishAbort()
    opts.controller.signal.addEventListener('abort', onAbort)

    idleCheck = setInterval(() => {
      if (Date.now() - lastDataTime > idleTimeoutMs) {
        idleTimedOut = true
        // asentar ANTES de abortar: abort() dispara el listener externo de
        // forma síncrona y le quitaría el rechazo con el error de idle
        finish(() => reject(new SseIdleTimeoutError(idleTimeoutMs)))
        opts.controller.abort()
      }
    }, idleTickMs)

    const pump = async () => {
      try {
        while (!settled) {
          const { done, value } = await reader.read()
          if (done || settled) break
          lastDataTime = Date.now()
          sse += decoder.decode(value, { stream: true })
          let idx: number
          while ((idx = sse.indexOf('\n')) >= 0 && !settled) {
            const line = sse.slice(0, idx).trim()
            sse = sse.slice(idx + 1)
            if (!line.startsWith('data:')) continue
            const data = line.slice(5).trim()
            if (data === '[DONE]') {
              // Terminador SSE de Chat Completions: la respuesta terminó.
              // Resolver ya y cancelar el reader en vez de esperar al cierre
              // de conexión (o peor, al idle timeout).
              finish(() => resolve({ text, idleTimedOut }))
              return
            }
            try {
              const parsed = JSON.parse(data) as Record<string, unknown>
              opts.onParsed?.(parsed)
              const delta = extractSseDelta(parsed)
              if (delta) {
                text += delta
                opts.onDelta(delta)
              }
              if (parsed.type === 'response.failed' || parsed.type === 'error') {
                // un fallo del upstream NO es un done normal con texto vacío:
                // propagar el motivo para que el usuario vea por qué falló
                const detail = (parsed.response as { error?: { message?: string } } | undefined)?.error?.message
                  ?? (typeof parsed.error === 'string' ? parsed.error : undefined)
                  ?? 'El proveedor reportó un fallo del stream.'
                finish(() => reject(new Error(detail)))
                return
              }
              if (parsed.type === 'response.completed') {
                finish(() => resolve({ text, idleTimedOut }))
                return
              }
            } catch {
              // línea no-JSON (keepalive/padding): ignorar
            }
          }
        }
        finish(() => resolve({ text, idleTimedOut }))
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error(String(error))))
      }
    }
    void pump()
  })
}
