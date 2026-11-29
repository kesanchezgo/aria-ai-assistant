/**
 * Máquina de decisión de operador (PASO 0 — revisión de 6399355): la política
 * de elevación/abandono de OWNER es una función pura testeada. Cubre los
 * cuatro escenarios exigidos:
 *   (a) owner SIN credencial intentando pasar a mateo -> needsOwnerSetup
 *   (b) definir PIN desde owner y luego pasar a mateo -> commit
 *   (c) volver de mateo a owner con PIN correcto/incorrecto
 *   (d) sesión stranger SIN credencial: set-operator('owner') y
 *       owner-verify({ setup: true }) rechazados SIEMPRE
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { decideOwnerVerify, decideSetOperator } from '../electron/main/ownerAuth'

const state = (currentOperator: string, credentialConfigured: boolean, acceptanceSandbox = false) => ({
  currentOperator,
  credentialConfigured,
  acceptanceSandbox,
})

test('(a) owner sin credencial intentando pasar a mateo -> need-setup', () => {
  const d = decideSetOperator(state('owner', false), 'mateo')
  assert.equal(d.kind, 'need-setup')
  assert.equal((d as { pendingOperator: string }).pendingOperator, 'mateo')

  const d2 = decideSetOperator(state('owner', false), 'stranger')
  assert.equal(d2.kind, 'need-setup')
})

test('(b) PIN definido desde owner y luego pasar a mateo -> commit', () => {
  // tras definir el PIN, credentialConfigured pasa a true
  const d = decideSetOperator(state('owner', true), 'mateo')
  assert.deepEqual(d, { kind: 'commit', operator: 'mateo' })
  const d2 = decideSetOperator(state('owner', true), 'stranger')
  assert.deepEqual(d2, { kind: 'commit', operator: 'stranger' })
})

test('(c) volver de mateo a owner: set-operator pide verificación; owner-verify decide por PIN', () => {
  const ask = decideSetOperator(state('mateo', true), 'owner')
  assert.equal(ask.kind, 'need-verify', 'la elevación exige verificación (sin ofrecer setup)')

  const ok = decideOwnerVerify(state('mateo', true), { setup: false, pinVerified: true })
  assert.deepEqual(ok, { kind: 'commit', operator: 'owner' })

  const bad = decideOwnerVerify(state('mateo', true), { setup: false, pinVerified: false })
  assert.equal(bad.kind, 'reject')
  assert.equal((bad as { retryable?: boolean }).retryable, true, 'fallo reintentable (fricción creciente)')
})

test('(d) stranger SIN credencial: elevación y setup rechazados SIEMPRE', () => {
  const setOp = decideSetOperator(state('stranger', false), 'owner')
  assert.equal(setOp.kind, 'reject')
  assert.ok('error' in setOp && setOp.error.includes('No hay PIN de dueño configurado'))

  const setupTry = decideOwnerVerify(state('stranger', false), { setup: true })
  assert.equal(setupTry.kind, 'reject', 'un secundario JAMÁS define el PIN del dueño')
  assert.ok('error' in setupTry && setupTry.error.includes('OWNER vigente'))

  const verifyTry = decideOwnerVerify(state('stranger', false), { setup: false, pinVerified: false })
  assert.equal(verifyTry.kind, 'reject')

  const mateoSetupTry = decideOwnerVerify(state('mateo', false), { setup: true })
  assert.equal(mateoSetupTry.kind, 'reject', 'tampoco mateo puede definir el PIN')
})

test('acceptance sandbox: bypass exclusivo commit directo', () => {
  const d = decideSetOperator(state('owner', false, true), 'mateo')
  assert.deepEqual(d, { kind: 'commit', operator: 'mateo' })
  const d2 = decideSetOperator(state('stranger', false, true), 'owner')
  assert.deepEqual(d2, { kind: 'commit', operator: 'owner' })
})

test('mismo operador: commit idempotente sin tocar credencial', () => {
  assert.deepEqual(decideSetOperator(state('owner', false), 'owner'), { kind: 'commit', operator: 'owner' })
  assert.deepEqual(decideSetOperator(state('mateo', true), 'mateo'), { kind: 'commit', operator: 'mateo' })
})

test('owner-verify sin credencial desde owner dirige a definir (need-setup)', () => {
  const d = decideOwnerVerify(state('owner', false), { setup: false, pinVerified: false })
  assert.equal(d.kind, 'need-setup')
})
