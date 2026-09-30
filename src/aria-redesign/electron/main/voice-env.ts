/**
 * voice-env.ts — provisioning manager for KIVA's local voice engines.
 *
 * The voice servers run in an EXTERNAL Python venv:
 *   - userData/voice-env  (packaged installs) or repo `.venv-voice` (dev)
 *   - voice/voice_server.py -> F5-TTS / Chatterbox on :8020
 *   - voice/kokoro_server.py -> Kokoro-82M on :8021
 *
 * This module only provisions the venv + the pip package per engine. Model
 * weights are downloaded by the packages themselves on first run; cache
 * presence under ~/.cache/huggingface/hub is reported as informational only.
 * The System engine needs no Python and is always ready.
 *
 * Never throws from the public surface: status/install degrade to error
 * results so a broken Python setup can never take the app down.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, ipcMain } from 'electron'

export type VoiceEngineName = 'F5' | 'Chatterbox' | 'Kokoro' | 'System'

export type VoiceEngineInstallStatus =
  | 'ready'
  | 'missing-venv'
  | 'missing-package'
  | 'installing'
  | 'python-missing'

export interface VoiceEngineEnvStatus {
  engine: VoiceEngineName
  status: VoiceEngineInstallStatus
  package?: string
  modelCached?: boolean
  detail?: string
}

export interface VoiceInstallProgressEvent {
  engine: VoiceEngineName
  line: string
  done: boolean
  ok?: boolean
}

export interface VoiceInstallResult {
  ok: boolean
  error?: string
}

export const VOICE_ENV_STATUS_CHANNEL = 'aria:voice-env-status'
export const VOICE_ENV_INSTALL_CHANNEL = 'aria:voice-env-install'
export const VOICE_INSTALL_PROGRESS_CHANNEL = 'aria:voice-install-progress'

interface VoiceEngineSpec {
  engine: VoiceEngineName
  pipPackage: string
  importModule: string
  /** HuggingFace hub cache dir — informational only, never blocks install. */
  modelCacheDir?: string
}

const VOICE_ENGINE_SPECS: VoiceEngineSpec[] = [
  {
    engine: 'F5',
    pipPackage: 'f5-tts',
    importModule: 'f5_tts',
    modelCacheDir: 'models--SWivid--F5-TTS',
  },
  {
    engine: 'Chatterbox',
    // El cache de modelos de chatterbox no tiene nombre estable; se omite.
    pipPackage: 'chatterbox-tts',
    importModule: 'chatterbox',
  },
  {
    engine: 'Kokoro',
    pipPackage: 'kokoro',
    importModule: 'kokoro',
    modelCacheDir: 'models--hexgrad--Kokoro-82M',
  },
]

const INSTALL_IN_FLIGHT = new Set<VoiceEngineName>()

const PYTHON_PROBE_TIMEOUT_MS = 10_000
const IMPORT_CHECK_TIMEOUT_MS = 10_000
const VENV_CREATE_TIMEOUT_MS = 180_000
// pip puede bajar torch entero (varios GB en chatterbox-tts): watchdog largo.
const PIP_INSTALL_TIMEOUT_MS = 1_800_000
const MAX_PROGRESS_LINE_CHARS = 400

interface PythonCommand {
  file: string
  /** Prefijo extra (ej. ['-3'] para el launcher py.exe de Windows). */
  args: string[]
}

/* ── proceso genérico ──────────────────────────────────────────────────── */

interface CapturedRun {
  exitCode: number
  output: string
}

const runCaptured = (
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<CapturedRun | null> =>
  new Promise((resolvePromise) => {
    let settled = false
    let child: ChildProcess
    const finish = (value: CapturedRun | null) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      resolvePromise(value)
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // no-op
      }
      finish(null)
    }, timeoutMs)

    try {
      child = spawn(file, args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch {
      finish(null)
      return
    }

    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.on('error', () => finish(null))
    child.on('close', (exitCode) => {
      finish({ exitCode: exitCode ?? -1, output })
    })
  })

const makeLineSplitter = (emit: (line: string) => void) => {
  let rest = ''
  return {
    feed(chunk: string) {
      rest += chunk
      const parts = rest.split(/\r\n|\n|\r/)
      rest = parts.pop() ?? ''
      for (const part of parts) {
        emit(part)
      }
    },
    flush() {
      if (rest) {
        emit(rest)
        rest = ''
      }
    },
  }
}

const truncateLine = (line: string) => {
  const cleaned = line.replace(/\s+$/, '')
  if (!cleaned) {
    return ''
  }
  return cleaned.length > MAX_PROGRESS_LINE_CHARS
    ? `${cleaned.slice(0, MAX_PROGRESS_LINE_CHARS)}…`
    : cleaned
}

interface StreamedRun {
  ok: boolean
  exitCode: number
  summary: string
}

/** Ejecuta un proceso etiquetado por engine y manda cada línea de salida
    al renderer como evento de progreso. Resuelve al cerrar el proceso. */
const spawnWithProgress = (
  file: string,
  args: string[],
  cwd: string,
  engine: VoiceEngineName,
  timeoutMs: number,
): Promise<StreamedRun> =>
  new Promise((resolvePromise) => {
    let child: ChildProcess
    try {
      child = spawn(file, args, {
        cwd,
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      sendInstallProgress({
        engine,
        line: `No se pudo ejecutar ${file}: ${message}`,
        done: false,
      })
      resolvePromise({ ok: false, exitCode: -1, summary: `No se pudo ejecutar ${file}.` })
      return
    }

    let lastLine = ''
    let timedOut = false
    let settled = false

    const emit = (rawLine: string) => {
      const line = truncateLine(rawLine)
      if (!line) {
        return
      }
      lastLine = line
      sendInstallProgress({ engine, line, done: false })
    }

    const stdoutSplitter = makeLineSplitter(emit)
    const stderrSplitter = makeLineSplitter(emit)

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGKILL')
      } catch {
        // no-op
      }
    }, timeoutMs)

    const settle = (result: StreamedRun) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      resolvePromise(result)
    }

    child.stdout?.on('data', (chunk: Buffer) => stdoutSplitter.feed(chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => stderrSplitter.feed(chunk.toString()))

    child.on('error', (error) => {
      const message = error instanceof Error ? error.message : String(error)
      emit(`Error ejecutando ${file}: ${message}`)
      stdoutSplitter.flush()
      stderrSplitter.flush()
      settle({ ok: false, exitCode: -1, summary: `Error ejecutando ${file}: ${message}` })
    })

    child.on('close', (exitCode) => {
      stdoutSplitter.flush()
      stderrSplitter.flush()
      const code = exitCode ?? -1
      const ok = code === 0 && !timedOut
      const summary = timedOut
        ? `Proceso cancelado por timeout (${Math.round(timeoutMs / 1000)}s).`
        : ok
          ? lastLine || 'Completado.'
          : `Fallo con codigo ${code}${lastLine ? `: ${lastLine}` : ''}.`
      settle({ ok, exitCode: code, summary })
    })
  })

/* ── progreso hacia el renderer ────────────────────────────────────────── */

let progressWindowGetter: (() => BrowserWindow | null) | null = null

const resolveProgressWindow = (): BrowserWindow | null => {
  try {
    const viaGetter = progressWindowGetter?.() ?? null
    if (viaGetter && !viaGetter.isDestroyed()) {
      return viaGetter
    }
    const windows = BrowserWindow.getAllWindows()
    return windows.length > 0 ? windows[0] : null
  } catch {
    return null
  }
}

const sendInstallProgress = (payload: VoiceInstallProgressEvent) => {
  try {
    const target = resolveProgressWindow()
    target?.webContents.send(VOICE_INSTALL_PROGRESS_CHANNEL, payload)
  } catch {
    // La UI puede no estar lista; la instalacion sigue igual.
  }
}

/* ── entorno: venv + python ────────────────────────────────────────────── */

const venvPythonPath = (venvDir: string) =>
  process.platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')

/** userData/voice-env si existe; si no, el `.venv-voice` del repo (dev):
    primero junto al app path y luego subiendo hacia la raíz del repo (mismo
    criterio que candidateRoots() en index.ts); si no existe ninguno, devuelve
    el camino userData como DESTINO a crear. */
export const resolveVoiceEnvDir = (): string => {
  const userDataEnv = join(app.getPath('userData'), 'voice-env')
  try {
    if (existsSync(userDataEnv)) {
      return userDataEnv
    }

    const appPath = app.getAppPath()
    const repoCandidates = [
      join(appPath, '.venv-voice'),
      join(appPath, '..', '.venv-voice'),
      join(appPath, '..', '..', '.venv-voice'),
    ]
    for (const candidate of repoCandidates) {
      if (existsSync(candidate)) {
        return candidate
      }
    }
  } catch {
    // Si el fs falla, devolvemos el destino por defecto.
  }
  return userDataEnv
}

let pythonCommandCache: { value: PythonCommand | null; expiresAt: number } | null = null
const PYTHON_LOOKUP_TTL_MS = 30_000

/** `python` -> `py -3` -> %LOCALAPPDATA%\Programs\Python\Python3xx. Devuelve
    el primer comando que responde `--version`, o null si no hay Python. */
export const findSystemPython = async (): Promise<PythonCommand | null> => {
  if (pythonCommandCache && pythonCommandCache.expiresAt > Date.now()) {
    return pythonCommandCache.value
  }

  const candidates: PythonCommand[] = [
    { file: 'python', args: [] },
    { file: 'py', args: ['-3'] },
  ]
  if (process.platform !== 'win32') {
    candidates.push({ file: 'python3', args: [] })
  }

  const localAppData = process.env.LOCALAPPDATA?.trim()
  if (localAppData) {
    for (let minor = 13; minor >= 8; minor -= 1) {
      candidates.push({
        file: join(localAppData, 'Programs', 'Python', `Python3${minor}`, 'python.exe'),
        args: [],
      })
    }
  }

  let resolved: PythonCommand | null = null
  for (const candidate of candidates) {
    const probe = await runCaptured(
      candidate.file,
      [...candidate.args, '--version'],
      PYTHON_PROBE_TIMEOUT_MS,
    )
    if (probe && probe.exitCode === 0) {
      resolved = candidate
      break
    }
  }

  pythonCommandCache = { value: resolved, expiresAt: Date.now() + PYTHON_LOOKUP_TTL_MS }
  return resolved
}

/* ── estado ────────────────────────────────────────────────────────────── */

const isModelCached = (spec: VoiceEngineSpec): boolean => {
  if (!spec.modelCacheDir) {
    return false
  }
  try {
    return existsSync(join(homedir(), '.cache', 'huggingface', 'hub', spec.modelCacheDir))
  } catch {
    return false
  }
}

const checkPackageImport = async (
  venvDir: string,
  importModule: string,
): Promise<boolean> => {
  try {
    const probe = await runCaptured(
      venvPythonPath(venvDir),
      ['-c', `import ${importModule}`],
      IMPORT_CHECK_TIMEOUT_MS,
    )
    return !!probe && probe.exitCode === 0
  } catch {
    return false
  }
}

/** Estado por engine para la UI. Nunca lanza. */
export const getVoiceEnvStatus = async (): Promise<VoiceEngineEnvStatus[]> => {
  const statuses: VoiceEngineEnvStatus[] = [{ engine: 'System', status: 'ready' }]

  try {
    const venvDir = resolveVoiceEnvDir()
    const venvPresent = existsSync(venvPythonPath(venvDir))

    let systemPython: PythonCommand | null = null
    if (!venvPresent) {
      try {
        systemPython = await findSystemPython()
      } catch {
        systemPython = null
      }
    }

    // Los imports son procesos independientes: en paralelo ahorra segundos
    // (importar f5_tts arrastra torch y puede rozar el timeout).
    const entries = await Promise.all(
      VOICE_ENGINE_SPECS.map(async (spec): Promise<VoiceEngineEnvStatus> => {
        const base: VoiceEngineEnvStatus = {
          engine: spec.engine,
          status: 'missing-venv',
          package: spec.pipPackage,
          modelCached: isModelCached(spec),
        }

        if (INSTALL_IN_FLIGHT.has(spec.engine)) {
          return { ...base, status: 'installing' }
        }

        if (!venvPresent) {
          return systemPython
            ? { ...base, detail: `venv no encontrado en ${venvDir}` }
            : {
                ...base,
                status: 'python-missing',
                detail: 'No se encontro Python en el sistema para crear el entorno.',
              }
        }

        const importOk = await checkPackageImport(venvDir, spec.importModule)
        return {
          ...base,
          status: importOk ? 'ready' : 'missing-package',
          detail: importOk
            ? undefined
            : `"${spec.pipPackage}" no se pudo importar en el venv`,
        }
      }),
    )

    statuses.push(...entries)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    for (const spec of VOICE_ENGINE_SPECS) {
      if (statuses.some((entry) => entry.engine === spec.engine)) {
        continue
      }
      statuses.push({
        engine: spec.engine,
        status: 'missing-venv',
        package: spec.pipPackage,
        detail,
      })
    }
  }

  return statuses
}

/* ── instalación ───────────────────────────────────────────────────────── */

const normalizeEngineName = (value: unknown): VoiceEngineName | null => {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === 'f5') return 'F5'
  if (text === 'chatterbox') return 'Chatterbox'
  if (text === 'kokoro') return 'Kokoro'
  if (text === 'system') return 'System'
  return null
}

/** Instala el paquete pip del engine en el venv. Crea el venv antes si falta
    (usando el Python del sistema). Una sola instalacion por engine a la vez. */
export const installVoiceEngine = async (
  engineLike: unknown,
  getMainWindow?: () => BrowserWindow | null,
): Promise<VoiceInstallResult> => {
  const engine = normalizeEngineName(engineLike)
  if (!engine || engine === 'System') {
    return { ok: false, error: 'Engine no instalable.' }
  }

  const spec = VOICE_ENGINE_SPECS.find((entry) => entry.engine === engine)
  if (!spec) {
    return { ok: false, error: 'Engine desconocido.' }
  }

  if (INSTALL_IN_FLIGHT.has(engine)) {
    return { ok: false, error: 'Ya hay una instalacion en curso para este engine.' }
  }

  INSTALL_IN_FLIGHT.add(engine)
  if (getMainWindow) {
    progressWindowGetter = getMainWindow
  }

  try {
    const venvDir = resolveVoiceEnvDir()
    const venvPython = venvPythonPath(venvDir)

    if (!existsSync(venvPython)) {
      const python = await findSystemPython()
      if (!python) {
        const message = 'Python no encontrado en el sistema. Instala Python 3 y reintenta.'
        sendInstallProgress({ engine, line: message, done: true, ok: false })
        return { ok: false, error: message }
      }

      sendInstallProgress({
        engine,
        line: `Creando entorno virtual en ${venvDir}…`,
        done: false,
      })
      const created = await spawnWithProgress(
        python.file,
        [...python.args, '-m', 'venv', venvDir],
        app.getAppPath(),
        engine,
        VENV_CREATE_TIMEOUT_MS,
      )

      if (!created.ok || !existsSync(venvPython)) {
        const message = created.summary || 'No se pudo crear el entorno virtual.'
        sendInstallProgress({ engine, line: message, done: true, ok: false })
        return { ok: false, error: message }
      }
    }

    sendInstallProgress({
      engine,
      line: `Instalando ${spec.pipPackage} (esto puede tardar varios minutos)…`,
      done: false,
    })
    const pipResult = await spawnWithProgress(
      venvPython,
      ['-m', 'pip', 'install', '--upgrade', spec.pipPackage],
      app.getAppPath(),
      engine,
      PIP_INSTALL_TIMEOUT_MS,
    )

    sendInstallProgress({
      engine,
      line:
        pipResult.summary ||
        (pipResult.ok ? 'Instalacion completada.' : 'Instalacion fallida.'),
      done: true,
      ok: pipResult.ok,
    })
    return { ok: pipResult.ok }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      sendInstallProgress({ engine, line: `Error inesperado: ${message}`, done: true, ok: false })
    } catch {
      // Nunca lanzar desde el provisioning.
    }
    return { ok: false, error: message }
  } finally {
    INSTALL_IN_FLIGHT.delete(engine)
  }
}

/* ── registro IPC ──────────────────────────────────────────────────────── */

/** Registra los handlers de provisioning. Llamar una sola vez desde index.ts
    (ipcMain.handle lanza si el canal ya tiene handler). */
export const registerVoiceEnvIpc = (getMainWindow?: () => BrowserWindow | null): void => {
  if (getMainWindow) {
    progressWindowGetter = getMainWindow
  }

  ipcMain.handle(VOICE_ENV_STATUS_CHANNEL, () => getVoiceEnvStatus())
  ipcMain.handle(VOICE_ENV_INSTALL_CHANNEL, (_event, engine: unknown) =>
    installVoiceEngine(engine),
  )
}
