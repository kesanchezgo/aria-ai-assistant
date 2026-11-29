/**
 * Aislamiento por tenant del log proactivo (auditoría FASE 1.3): lo que
 * KIVA notó bajo `owner` jamás aparece en el snapshot de `mateo` o
 * `stranger`, y viceversa. markActed y clearProactiveLog solo tocan las
 * entradas del tenant activo; las de otros interlocutores se conservan.
 * En node no hay localStorage: el store vive en memoria (load/persist
 * degradan con try/catch) y el estado de módulo se controla con
 * configureProactiveTenant antes de cada caso.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  recordMurmur,
  markActed,
  clearProactiveLog,
  configureProactiveTenant,
  snapshotProactiveLog,
} from '../src/lib/proactive'

test('tenant: lo grabado bajo owner es invisible para mateo y stranger', () => {
  configureProactiveTenant('owner')
  clearProactiveLog()
  const ownerKey = recordMurmur({ id: 'owner-obs', text: 'Observación del dueño', seed: 'seed-owner' })
  assert.ok(ownerKey)

  configureProactiveTenant('mateo')
  assert.equal(snapshotProactiveLog().length, 0, 'mateo NO ve la observación de owner')
  recordMurmur({ id: 'mateo-obs', text: 'Observación de mateo' })
  assert.equal(snapshotProactiveLog().length, 1, 'mateo ve SOLO lo suyo')

  configureProactiveTenant('stranger')
  assert.equal(snapshotProactiveLog().length, 0, 'stranger no ve nada de owner ni mateo')

  // volver a owner restaura sus entradas (no se borran al cambiar de tenant)
  configureProactiveTenant('owner')
  const ownerEntries = snapshotProactiveLog()
  assert.equal(ownerEntries.length, 1, 'owner conserva su observación')
  assert.equal(ownerEntries[0].tenant, 'owner')
})

test('tenant: markActed de un secundario no muta entradas de owner', () => {
  configureProactiveTenant('owner')
  clearProactiveLog()
  const ownerKey = recordMurmur({ id: 'act-owner', text: 'del dueño' })

  configureProactiveTenant('mateo')
  markActed(ownerKey)
  configureProactiveTenant('owner')
  const ownerEntries = snapshotProactiveLog()
  assert.equal(ownerEntries.length, 1)
  assert.equal(ownerEntries[0].acted, false, 'mateo NO puede marcar como accionada la entrada de owner')

  // su propia entrada sí se puede accionar
  configureProactiveTenant('mateo')
  const mateoKey = recordMurmur({ id: 'act-mateo', text: 'de mateo' })
  markActed(mateoKey)
  const mateoEntries = snapshotProactiveLog()
  assert.equal(mateoEntries[0].acted, true, 'el tenant activo SÍ puede accionar lo suyo')
  clearProactiveLog()
})

test('tenant: clearProactiveLog solo limpia el tenant activo', () => {
  configureProactiveTenant('owner')
  clearProactiveLog()
  recordMurmur({ id: 'keep-owner', text: 'se conserva' })
  configureProactiveTenant('mateo')
  recordMurmur({ id: 'drop-mateo', text: 'se borra' })
  clearProactiveLog()
  assert.equal(snapshotProactiveLog().length, 0, 'el log de mateo queda vacío')
  configureProactiveTenant('owner')
  assert.equal(snapshotProactiveLog().length, 1, 'la observación de owner sobrevive al clear de mateo')
  clearProactiveLog()
})

test('tenant: owner normalizado y reconfiguración idempotente', () => {
  configureProactiveTenant('owner')
  recordMurmur({ id: 'idem', text: 'x' })
  configureProactiveTenant('  owner  ')
  configureProactiveTenant('')
  assert.equal(snapshotProactiveLog().length, 1, 'tenant vacío degrada a owner sin perder entradas')
  clearProactiveLog()
})
