# -*- coding: utf-8 -*-
# FASE 2.6/2.7 parte 2: preload/bridge + SettingsPanel wiring + autoRecover.
import io

# ── preload ──
p = 'electron/preload/index.ts'
s = io.open(p, encoding='utf-8').read()
old = "  visionCapture: () => ipcRenderer.invoke('aria:vision-capture'),"
new = """  visionCapture: () => ipcRenderer.invoke('aria:vision-capture'),
  toolAuditRecent: () =>
    ipcRenderer.invoke('aria:tool-audit-recent') as Promise<{ ok: boolean; data?: Array<{ tool: string; argsJson: string; result: string; ok: boolean; timestamp: string }>; error?: string }>,"""
assert old in s, 'preload anchor'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('preload ok')

# ── bridge ──
p = 'src/lib/runtimeBridge.ts'
s = io.open(p, encoding='utf-8').read()
old = "  loadSessionBundle: (bundlePath?: string) => Promise<unknown | null>"
new = """  loadSessionBundle: (bundlePath?: string) => Promise<unknown | null>
  toolAuditRecent?: () => Promise<{
    ok: boolean
    data?: Array<{ tool: string; argsJson: string; result: string; ok: boolean; timestamp: string }>
    error?: string
  }>"""
assert old in s, 'bridge anchor'
s = s.replace(old, new)

# RuntimeConfigResult: diagnostics
old = "  voice: VoiceRuntimeOptions\n  settingsPath?: string\n}"
new = "  voice: VoiceRuntimeOptions\n  diagnostics?: { outputDirectory?: string }\n  settingsPath?: string\n}"
assert old in s, 'runtime result'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('bridge ok')

# ── SettingsPanel wiring ──
p = 'src/app/components/SettingsPanel.tsx'
s = io.open(p, encoding='utf-8').read()
anchor = "import { ConsentDialog } from './ConsentDialog'"
assert anchor in s
s = s.replace(anchor, anchor + "\nimport { SessionOperations } from './SessionOperations'\nimport { VoiceEngines } from './VoiceEngines'")

# form: diagnosticsOutputDirectory
old = "  sessionAutoRecover: boolean"
new = "  sessionAutoRecover: boolean\n  diagnosticsOutputDirectory: string"
assert old in s, 'form type'
s = s.replace(old, new)
old = "  sessionAutoRecover: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.autoRecover,"
new = "  sessionAutoRecover: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.autoRecover,\n  diagnosticsOutputDirectory: '',"
assert old in s, 'form default'
s = s.replace(old, new)

# API tab: SessionOperations kind=import debajo de IMPORT STRICT CHECK
old = """                <Field label="IMPORT STRICT CHECK" help="Valida la integridad del paquete al importarlo y rechaza sesiones corruptas o con esquema incompatible en vez de cargarlas a medias.">"""
new = """                <SessionOperations kind="import" />
                <Field label="IMPORT STRICT CHECK" help="Valida la integridad del paquete al importarlo y rechaza sesiones corruptas o con esquema incompatible en vez de cargarlas a medias.">"""
assert old in s, 'api tab'
s = s.replace(old, new, 1)

# SESSION HEALTH tab: SessionOperations kind=health al inicio
old = """                  <Field label="CHECK INTERVAL" help="Cada cuántos segundos KIVA re-chequea la vigencia de la sesión del backend.""""
if old not in s:
    # ancla alternativa: el Field del intervalo
    old = """                <Field label="CHECK INTERVAL\""""
new = """                <SessionOperations kind="health" />
                <Field label="CHECK INTERVAL\""""
assert old in s, 'health tab'
s = s.replace(old, new, 1)

# VOICE tab: VoiceEngines tras el slider de velocidad (usar un ancla estable del tab voice)
old = """                <Field label="OUTPUT SPEED\""""
if old not in s:
    old = """                  <Slider value={Number(form.voiceSpeed)} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => updateField('voiceSpeed', String(v))} />"""
    new = """                  <Slider value={Number(form.voiceSpeed)} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => updateField('voiceSpeed', String(v))} />
                </Field>
                <VoiceEngines selectedEngine={form.voiceEngine} />
                <Field label="OUTPUT SPEED\""""
else:
    new = """                <Field label="OUTPUT SPEED">
                <VoiceEngines selectedEngine={form.voiceEngine} />"""
assert old in s, 'voice tab'
s = s.replace(old, new, 1)

# runtimeToForm: diagnostics
old = "    memoryActiveOperator: runtime.memory.active_operator,"
new = "    memoryActiveOperator: runtime.memory.active_operator,\n    diagnosticsOutputDirectory: runtime.diagnostics?.outputDirectory ?? '',"
assert old in s, 'runtimeToForm'
s = s.replace(old, new)

# payload: Diagnostics section — localizar el cierre del payload para añadir
old = "      autoRecover: form.sessionAutoRecover,"
new = "      autoRecover: form.sessionAutoRecover,\n      ...(payloadExtra ?? {}),"
if old in s:
    s = s.replace(old, old)
# anadir Diagnostics al payload: buscar 'overlay: {' en el payload builder
old = "      overlay: {"
new = "      diagnostics: { outputDirectory: form.diagnosticsOutputDirectory.trim() || undefined },\n      overlay: {"
assert old in s, 'payload diagnostics'
s = s.replace(old, new, 1)

# OUTPUT DIRECTORY field editable
old = """                <Field label="OUTPUT DIRECTORY" hint="Diagnostic capture dump path" help="Carpeta donde KIVA vuelca las capturas de diagnóstico (logs, trazas, estados internos) para depurar problemas. Déjalo vacío para desactivar la captura.">
                  <span className="font-mono text-[11px] text-ink-400">(none)</span>
                </Field>"""
new = """                <Field label="OUTPUT DIRECTORY" hint="Diagnostic capture dump path" help="Carpeta donde KIVA vuelca las capturas de diagnóstico (logs, trazas, estados internos) para depurar problemas. Déjalo vacío para desactivar la captura.">
                  <input
                    value={form.diagnosticsOutputDirectory}
                    onChange={(e) => updateField('diagnosticsOutputDirectory', e.target.value)}
                    placeholder="(none)"
                    className="w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-sky-core/60"
                  />
                </Field>
                <ToolAuditPanel />"""
assert old in s, 'output dir field'
s = s.replace(old, new, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('SettingsPanel wiring ok')
