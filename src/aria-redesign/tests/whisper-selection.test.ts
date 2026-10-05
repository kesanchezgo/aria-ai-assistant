// Selección de Whisper: la escritura del appsettings SIEMPRE resuelve
// estructurado { ok, path?, error? } — incluidos los fallos de IO, que el
// módulo convierte él mismo (review 2026-10-05: el test anterior usaba
// chmod 0444, que en POSIX no bloquea un rename, y aceptaba excepciones
// como si probaran la conversión).
// Ejecutar: npx tsx tests/whisper-selection.test.ts (desde src/aria-redesign)
// Portable: pasa igual en Windows y Linux (corre en ambos en CI).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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

test('fallo de IO determinista y portable: rename sobre un DIRECTORIO no vacío → { ok: false }', async () => {
  await setup()
  try {
    // el destino del rename es un directorio con contenido: falla en ambas
    // plataformas (Windows: EPERM/EISDIR; POSIX: EISDIR/ENOTEMPTY)
    const notAFile = join(sandbox, 'not-a-file')
    await mkdir(notAFile, { recursive: true })
    await writeFile(join(notAFile, 'inner.txt'), 'hace el directorio no vacío', 'utf-8')
    const r = await applyWhisperFileSelection({
      settingsPath: notAFile, raw: { Chat: { Model: 'x' } },
      picked: validModel, isModel: true, validate: alwaysValid,
    })
    assert.equal(r.ok, false, 'el fallo de IO debe resolver { ok: false } — nunca lanzar')
    assert.ok(String(r.error).includes('No se pudo escribir el appsettings'), `con mensaje de IO: ${r.error}`)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})
