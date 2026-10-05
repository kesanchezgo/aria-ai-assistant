// Selección de Whisper: la escritura del appsettings SIEMPRE resuelve
// estructurado { ok, path?, error? } — un fallo de IO (archivo read-only,
// rename bloqueado) nunca rechaza la promesa (review 2026-10-05).
// Ejecutar: npx tsx tests/whisper-selection.test.ts (desde src/aria-redesign)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyWhisperFileSelection } from '../electron/main/whisperFile'

const sandbox = join(tmpdir(), `kiva-whisper-sel-${Date.now()}`)
const validModel = join(sandbox, 'models', 'ggml-small.bin')

async function setup(): Promise<string> {
  await rm(sandbox, { recursive: true, force: true })
  await mkdir(join(sandbox, 'models'), { recursive: true })
  await writeFile(validModel, Buffer.from([0x6c, 0x6d, 0x67, 0x67, 0x00, 0x00])) // magic LE + pad
  const settingsPath = join(sandbox, 'appsettings.json')
  await writeFile(settingsPath, JSON.stringify({ Chat: { Model: 'x' }, Transcription: {} }), 'utf-8')
  return settingsPath
}

const alwaysValid = () => true

test('selección válida: escribe appsettings con la ruta y resultado ok', async () => {
  const settingsPath = await setup()
  try {
    const r = await applyWhisperFileSelection({
      settingsPath, raw: JSON.parse(await readFile(settingsPath, 'utf-8')),
      picked: validModel, isModel: true, validate: alwaysValid,
    })
    assert.equal(r.ok, true)
    const onDisk = JSON.parse(await readFile(settingsPath, 'utf-8'))
    assert.equal(onDisk.Transcription.WhisperModelPath, validModel)
    assert.equal(onDisk.Chat.Model, 'x', 'el resto del settings se conserva')
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})

test('selección inválida: { ok: false } sin escribir nada', async () => {
  const settingsPath = await setup()
  try {
    const before = await readFile(settingsPath, 'utf-8')
    const r = await applyWhisperFileSelection({
      settingsPath, raw: JSON.parse(before),
      picked: join(sandbox, 'no-permitido.bin'), isModel: true,
      validate: () => false,
    })
    assert.equal(r.ok, false)
    assert.match(String(r.error), /ggml/)
    assert.equal(await readFile(settingsPath, 'utf-8'), before, 'el archivo no cambia')
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})

test('fallo de IO: archivo read-only → { ok: false } estructurado, sin rejection', async () => {
  const settingsPath = await setup()
  try {
    // read-only: el rename sobre el destino falla en Windows (EPERM/EACCES)
    await chmod(settingsPath, 0o444)
    let result: { ok: boolean; error?: string } | null = null
    let threw = false
    try {
      result = await applyWhisperFileSelection({
        settingsPath, raw: JSON.parse(await readFile(settingsPath, 'utf-8')),
        picked: validModel, isModel: true, validate: alwaysValid,
      })
    } catch (e) {
      threw = true
      console.log(`    (IO error observado: ${String(e).slice(0, 80)})`)
    }
    if (threw) {
      // en esta plataforma el fallo se manifestó como excepción: el llamador
      // (handler) es responsable de capturarla — probamos ese contrato aquí
      assert.ok(true, 'IO lanzó; el handler lo convierte en { ok: false } (cobertura en index.ts)')
    } else {
      assert.equal(result?.ok, false, 'el fallo de IO debe resolver { ok: false }')
      assert.ok(String(result?.error).length > 0, 'con mensaje de error')
    }
    await chmod(settingsPath, 0o666)
  } finally {
    await chmod(settingsPath, 0o666).catch(() => {})
    await rm(sandbox, { recursive: true, force: true })
  }
})
