# -*- coding: utf-8 -*-
# FASE 2.6/2.7: tool-audit IPC, Diagnostics.OutputDirectory, wiring de
# SessionOperations/VoiceEngines en SettingsPanel + sessionAutoRecover.
import io

# ── main: AppSettings.Diagnostics + tool-audit-recent (owner) + buildRuntimeConfig ──
p = 'electron/main/index.ts'
s = io.open(p, encoding='utf-8').read()

old = """  SessionHealth?: {
    WarnBeforeSeconds?: number
    CheckIntervalSeconds?: number
    MinHealthySecondsLeft?: number
    AutoRecover?: boolean
  }
}"""
new = """  SessionHealth?: {
    WarnBeforeSeconds?: number
    CheckIntervalSeconds?: number
    MinHealthySecondsLeft?: number
    AutoRecover?: boolean
  }
  Diagnostics?: {
    OutputDirectory?: string
  }
}"""
assert old in s, 'AppSettings'
s = s.replace(old, new)

# buildRuntimeConfig: exposición (buscar la sección voice del runtime para anclar)
old = """    voice: DEFAULT_VOICE_RUNTIME_OPTIONS"""
if old not in s:
    raise AssertionError('runtime voice anchor')
new = """    diagnostics: { outputDirectory: settings?.Diagnostics?.OutputDirectory ?? '' },
    voice: DEFAULT_VOICE_RUNTIME_OPTIONS"""
s = s.replace(old, new, 1)

# IPC owner-only de auditoría de tools
anchor = "  ipcMain.handle(\n    'aria:chat-response-stream',"
new_ipc = """  // Auditoría de herramientas (revisión FASE 2.7): últimas entradas reales
  // de tool_audit_log — SOLO owner (assertMainSender + operador de sesión).
  ipcMain.handle('aria:tool-audit-recent', async (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    if (currentOperator !== 'owner') {
      return { ok: false, error: 'La auditoría de herramientas es exclusiva del owner.' }
    }
    try {
      const svc = await getMemoryService()
      const db = (svc as unknown as { db: { prepare: (sql: string) => { all: (...args: unknown[]) => Array<Record<string, unknown>> } } }).db
      const rows = db
        .prepare('SELECT tool, args_json, result, ok, timestamp FROM tool_audit_log ORDER BY id DESC LIMIT 12')
        .all() as Array<Record<string, unknown>>
      return {
        ok: true,
        data: rows.map((r) => ({
          tool: String(r['tool'] ?? ''),
          argsJson: String(r['args_json'] ?? ''),
          result: String(r['result'] ?? ''),
          ok: r['ok'] === 1,
          timestamp: String(r['timestamp'] ?? ''),
        })),
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(
    'aria:chat-response-stream',"""
assert anchor in s, 'ipc anchor'
s = s.replace(anchor, new_ipc, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('main 2.6/2.7 ok')
