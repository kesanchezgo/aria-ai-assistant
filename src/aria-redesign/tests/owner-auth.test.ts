/**
 * Verificación real del propietario (auditoría FASE 1.1): el módulo
 * ownerAuth es libre de Electron — hashing PBKDF2 salado, verificación
 * timing-safe y persistencia en el userData que main inyecta (el sandbox
 * de acceptance usa el suyo vía KIVA_USER_DATA_DIR).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {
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
})

test('hashing: mismo PIN+salt produce el mismo hash; distinto salt cambia el hash', () => {
  const h1 = hashPin('kiva-owner', 'aabbccdd')
  const h2 = hashPin('kiva-owner', 'aabbccdd')
  const h3 = hashPin('kiva-owner', '11223344')
  assert.equal(h1, h2)
  assert.notEqual(h1, h3)
  assert.equal(h1.length, 64, 'sha512 truncado a 32 bytes = 64 hex')
})

test('verificación: el PIN correcto pasa, el incorrecto falla (timing-safe)', () => {
  const cred = createCredential('s3cret-pin')
  assert.equal(verifyPin(cred, 's3cret-pin'), true)
  assert.equal(verifyPin(cred, 'wrong-pin'), false)
  assert.equal(verifyPin(cred, ''), false)
})

test('persistencia: ensure → load roundtrip en userData temporal', () => {
  const dir = tempDir()
  const missing = loadCredential(dir)
  assert.equal(missing, null, 'sin credencial previa devuelve null')

  const created = ensureCredential(dir, '  4242  ')
  assert.equal(created.ok, true)
  const loaded = loadCredential(dir)
  assert.ok(loaded)
  assert.equal(verifyPin(loaded!, '4242'), true, 'el PIN se recorta al definirlo')
  assert.equal(verifyPin(loaded!, '9999'), false)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('persistencia: PIN demasiado corto no crea credencial', () => {
  const dir = tempDir()
  const created = ensureCredential(dir, 'abc')
  assert.equal(created.ok, false)
  assert.equal(loadCredential(dir), null, 'sin fichero parcial')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('persistencia: fichero corrupto degrada a null (no rompe el arranque)', () => {
  const dir = tempDir()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'owner-credential.json'), '{ not json', 'utf-8')
  assert.equal(loadCredential(dir), null)
  fs.rmSync(dir, { recursive: true, force: true })
})
