/**
 * createAutoRecoverScheduler — núcleo puro del reintento periódico de
 * useSessionAutoRecover (auditoría S4). Timers reales con esperas cortas
 * (intervalMs=20); los mismos contratos que cumple el hook:
 * dispara mientras la condición siga activa, reprograma cada tick,
 * se detiene con stop() y no dispara con la condición en false.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutoRecoverScheduler } from '../src/lib/sessionAutoRecover'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

test('scheduler: dispara onFire repetidamente mientras isDue siga true (fallos en serie)', async () => {
  const due = true
  let fires = 0
  const scheduler = createAutoRecoverScheduler({
    intervalMs: 20,
    isDue: () => due,
    onFire: () => {
      fires += 1
    },
  })
  await sleep(150)
  assert.ok(fires >= 3, `con 20ms de intervalo y 150ms de ventana esperabamos >=3 disparos, hubo ${fires}`)
  // isDue sigue true tras cada fire: la cadena se reprograma y sigue disparando.
  const before = fires
  await sleep(50)
  assert.ok(fires > before, 'debe seguir disparando mientras isDue siga true')
  scheduler.stop()
})

test('scheduler: deja de disparar tras stop()', async () => {
  const due = true
  let fires = 0
  const scheduler = createAutoRecoverScheduler({
    intervalMs: 20,
    isDue: () => due,
    onFire: () => {
      fires += 1
    },
  })
  await sleep(60)
  assert.ok(fires >= 1, 'antes del stop debio haber al menos un disparo')
  scheduler.stop()
  const atStop = fires
  await sleep(80)
  assert.equal(fires, atStop)
})

test('scheduler: no dispara cuando isDue devuelve false', async () => {
  const due = false
  let fires = 0
  const scheduler = createAutoRecoverScheduler({
    intervalMs: 20,
    isDue: () => due,
    onFire: () => {
      fires += 1
    },
  })
  await sleep(80)
  assert.equal(fires, 0)
  scheduler.stop()
})

test('scheduler: si isDue pasa a false a mitad de corrida, los disparos se congelan', async () => {
  let due = true
  let fires = 0
  const scheduler = createAutoRecoverScheduler({
    intervalMs: 20,
    isDue: () => due,
    onFire: () => {
      fires += 1
    },
  })
  await sleep(60)
  assert.ok(fires >= 1)
  due = false
  await sleep(60)
  const frozen = fires
  await sleep(60)
  assert.equal(fires, frozen)
  scheduler.stop()
})
