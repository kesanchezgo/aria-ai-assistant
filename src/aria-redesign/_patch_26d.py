# -*- coding: utf-8 -*-
# FASE 2.6/2.7 parte 3: SettingsPanel wiring con anclas exactas.
import io

p = 'src/app/components/SettingsPanel.tsx'
s = io.open(p, encoding='utf-8').read()

anchor = "import { ConsentDialog } from './ConsentDialog'"
assert anchor in s, 'import'
s = s.replace(anchor, anchor + "\nimport { SessionOperations } from './SessionOperations'\nimport { VoiceEngines } from './VoiceEngines'", 1)

# form type + default
old = "  sessionAutoRecover: boolean"
assert old in s
s = s.replace(old, old + "\n  diagnosticsOutputDirectory: string", 1)
old = "  sessionAutoRecover: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.autoRecover,"
assert old in s
s = s.replace(old, old + "\n  diagnosticsOutputDirectory: '',", 1)

# API tab: import panel encima de IMPORT STRICT CHECK
old = '                <Field label="IMPORT STRICT CHECK" help="Valida la integridad del paquete al importarlo y rechaza sesiones corruptas o con esquema incompatible en vez de cargarlas a medias.">'
assert old in s, 'api tab'
s = s.replace(old, '                <SessionOperations kind="import" />\n' + old, 1)

# SESSION HEALTH tab: health panel antes de CHECK INTERVAL (línea 1401)
old = '                <Field label="CHECK INTERVAL" help="Cada cuántos segundos KIVA sondea el estado de la sesión. Intervalos más cortos detectan problemas antes a cambio de un poco más de tráfico.">'
assert old in s, 'health tab'
s = s.replace(old, '                <SessionOperations kind="health" />\n' + old, 1)

# VOICE tab: VoiceEngines después del slider de velocidad
old = '                  <Slider value={Number(form.voiceSpeed)} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => updateField(\'voiceSpeed\', String(v))} />'
assert old in s, 'voice tab'
s = s.replace(old, old + "\n                </Field>\n                <VoiceEngines selectedEngine={form.voiceEngine} />\n                <Field label=\"OUTPUT SPEED (oculto)\">", 1)
# el Field duplicado debe cerrarse bien: revertimos a una estructura limpia
old2 = old + "\n                </Field>\n                <VoiceEngines selectedEngine={form.voiceEngine} />\n                <Field label=\"OUTPUT SPEED (oculto)\">"
new2 = old + "\n                </Field>\n                <VoiceEngines selectedEngine={form.voiceEngine} />"
s = s.replace(old2, new2, 1)

# runtimeToForm
old = "    memoryActiveOperator: runtime.memory.active_operator,"
assert old in s
s = s.replace(old, old + "\n    diagnosticsOutputDirectory: runtime.diagnostics?.outputDirectory ?? '',", 1)

# payload: diagnostics section
old = "      overlay: {"
assert old in s
s = s.replace(old, "      diagnostics: { outputDirectory: form.diagnosticsOutputDirectory.trim() || undefined },\n      overlay: {", 1)

# OUTPUT DIRECTORY editable + ToolAuditPanel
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
assert old in s, 'output dir'
s = s.replace(old, new, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('SettingsPanel wiring ok')
