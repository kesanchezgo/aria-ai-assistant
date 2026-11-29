/**
 * Verificación real del propietario (auditoría FASE 1.1 + revisión A2):
 * hashing PBKDF2 ASÍNCRONO (no congela el main), verificación timing-safe,
 * normalización de PIN CONSISTENTE entre crear y verificar (el desajuste
 * .trim() hacía fallar ' 4242 ' aunque '4242' hubiera sido el PIN definido)
 * y persistencia 0o600 en el userData que main inyecta.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {
  hasCredential,
  validatePin,
  hashPin,
  createCredential,
  verifyPin,
  loadCredential,
  ensureCredential,
} from '../electron/main/ownerAuth'

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kiva-owner-'))

test('PIN: longitud mínima 4 y rechazo de vacío', () => {
  assert.equal(validatePin('1234').ok, true)
  assert.equal(validatePin('123').ok, false)
  assert.equal(validatePin('').ok, false)
  assert.equal(validatePin('a'.repeat(65)).ok, false)
  assert.equal(validatePin('   1234   ').ok, true, 'espacios se recortan en la validación')
})

test('hashing: mismo PIN+salt produce el mismo hash; distinto salt cambia el hash', async () => {
  const h1 = await hashPin('kiva-owner', 'aabbccdd')
  const h2 = await hashPin('kiva-owner', 'aabbccdd')
  const h3 = await hashPin('kiva-owner', '11223344')
  assert.equal(h1, h2)
  assert.notEqual(h1, h3)
  assert.equal(h1.length, 64, 'sha512 truncado a 32 bytes = 64 hex')
})

test('verificación: el PIN correcto pasa, el incorrecto falla (timing-safe)', async () => {
  const cred = await createCredential('s3cret-pin')
  assert.equal(await verifyPin(cred, 's3cret-pin'), true)
  assert.equal(await verifyPin(cred, 'wrong-pin'), false)
  assert.equal(await verifyPin(cred, ''), false)
})

test('A2: desajuste de trim reproducido y corregido — definir con espacios, verificar con espacios', async () => {
  const dir = tempDir()
  const created = await ensureCredential(dir, '  4242  ')
  assert.equal(created.ok, true)
  const loaded = await loadCredential(dir)
  assert.ok(loaded)
  // AMBAS formas deben verificar: el recorte es idéntico al crear y al verificar
  assert.equal(await verifyPin(loaded!, ' 4242 '), true, 'PIN con espacios alrededor verifica (antes fallaba)')
  assert.equal(await verifyPin(loaded!, '4242'), true, 'PIN recortado también verifica')
  assert.equal(await verifyPin(loaded!, '9999'), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('persistencia: ensure → load roundtrip en userData temporal con mode 0o600', async () => {
  const dir = tempDir()
  const missing = await loadCredential(dir)
  assert.equal(missing, null, 'sin credencial previa devuelve null')

  const created = await ensureCredential(dir, '4242')
  assert.equal(created.ok, true)
  const loaded = await loadCredential(dir)
  assert.ok(loaded)
  assert.equal(await verifyPin(loaded!, '4242'), true)
  assert.equal(await verifyPin(loaded!, '9999'), false)
  // permisos 0o600 en la credencial: fs/promises mode SOLO aplica en POSIX
  // (Windows resuelve permisos por ACL y reporta 0o666 aunque se pida 0o600)
  if (process.platform !== 'win32') {
    const stat = fs.statSync(path.join(dir, 'owner-credential.json'))
    const mode = stat.mode & 0o777
    assert.equal(mode, 0o600, `la credencial no debe ser legible por terceros (mode=${mode.toString(8)})`)
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

test('persistencia: PIN demasiado corto no crea credencial', async () => {
  const dir = tempDir()
  const created = await ensureCredential(dir, 'abc')
  assert.equal(created.ok, false)
  assert.equal(await loadCredential(dir), null, 'sin fichero parcial')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('R1: hasCredential es asíncrono real — false sin fichero, true tras definir', async () => {
  const dir = tempDir()
  assert.equal(await hasCredential(dir), false, 'sin owner-credential.json NO debe reportar configurado')
  await ensureCredential(dir, '4242')
  assert.equal(await hasCredential(dir), true, 'tras ensureCredential SÍ debe reportar configurado')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('persistencia: fichero corrupto degrada a null (no rompe el arranque)', async () => {
  const dir = tempDir()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'owner-credential.json'), '{ not json', 'utf-8')
  assert.equal(await loadCredential(dir), null)
  fs.rmSync(dir, { recursive: true, force: true })
})
