/**
 * Selección de binario/modelo de Whisper: escritura del appsettings con
 * validación y error estructurado. Extraído de index.ts para poder probar el
 * camino de error (p. ej. archivo read-only) sin Electron.
 */
import { rename, writeFile } from 'node:fs/promises'

export interface WhisperSelectionResult {
  ok: boolean
  path?: string
  error?: string
}

export interface WhisperSelectionParams {
  settingsPath: string
  /** Contenido vigente del appsettings (el llamador lo relee fresco). */
  raw: Record<string, unknown>
  picked: string
  isModel: boolean
  /** Validación de ubicación/contenido (raíces confiables + magic ggml). */
  validate: (path: string) => boolean
}

export async function applyWhisperFileSelection(params: WhisperSelectionParams): Promise<WhisperSelectionResult> {
  const { settingsPath, raw, picked, isModel, validate } = params
  if (!validate(picked)) {
    return {
      ok: false,
      error: isModel
        ? 'El modelo debe ser un archivo .bin ggml válido dentro de .local/whisper o userData/whisper.'
        : 'El ejecutable debe ser whisper-cli/main dentro de .local/whisper o userData/whisper.',
    }
  }
  const next = { ...raw, Transcription: { ...((raw.Transcription as Record<string, unknown> | undefined) ?? {}) } }
  const transcription = next.Transcription as Record<string, unknown>
  if (isModel) transcription.WhisperModelPath = picked
  else transcription.WhisperExecutablePath = picked
  // atómica: tmp + rename. El módulo es dueño del contrato de error: CUALQUIER
  // fallo de IO resuelve { ok: false, error } — nunca un rejection (el handler
  // IPC lo devuelve tal cual al renderer).
  const tmpPath = `${settingsPath}.tmp`
  try {
    await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8')
    await rename(tmpPath, settingsPath)
  } catch (error) {
    return {
      ok: false,
      error: `No se pudo escribir el appsettings: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  return { ok: true, path: picked }
}
