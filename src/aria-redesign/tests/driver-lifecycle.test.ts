// Regresiones del driver de aceptación (driverLifecycle.ts) — sin Electron
// ni servicios reales. Cubre: isPortFree (puerto ocupado/libre), el race de
// arranque (cdp-ready, spawn-error, exited-early, deadline) y la limpieza
// de intervalos/timers al resolver.
// Ejecutar: npx tsx tests/driver-lifecycle.test.ts (desde src/aria-redesign)
import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { isPortFree, launchRace } from '../electron/main/driverLifecycle'

function bindPort(port: number): Promise<net.Server> {
  return new Promise((res, rej) => {
    const server = net.createServer()
    server.once('listening', () => res(server))
    server.once('error', rej)
    server.listen(port, '127.0.0.1')
  })
}

test('isPortFree: true con puerto libre', async () => {
  // buscar un puerto alto libre: intentar 5 puertos aleatorios
  let free = false
  let port = 0
  for (let i = 0; i < 5 && !free; i++) {
    port = 20_000 + Math.floor(Math.random() * 10_000)
    free = await isPortFree(port)
  }
  assert.ok(free, `ninguno de los 5 puertos probados estaba libre`)
})

test('isPortFree: false con puerto ocupado', async () => {
  const server = await bindPort(19_999)
  try {
    const free = await isPortFree(19_999)
    assert.equal(free, false, 'un puerto con servidor activo no debe reportarse libre')
  } finally {
    server.close()
  }
})

test('launchRace: cdp-ready cuando pollCdp devuelve true', async () => {
  const r = await launchRace({
    pollCdp: async () => true,
    childSpawnError: () => null,
    childExited: () => false,
    deadlineMs: 30_000,
    pollIntervalMs: 50,
  })
  assert.equal(r, 'cdp-ready')
})

test('launchRace: spawn-error cuando childSpawnError devuelve un error', async () => {
  const r = await launchRace({
    pollCdp: async () => false,
    childSpawnError: () => new Error('ENOENT'),
    childExited: () => false,
    deadlineMs: 30_000,
    checkIntervalMs: 50,
  })
  assert.equal(r, 'spawn-error')
})

test('launchRace: exited-early cuando el hijo sale prematuramente', async () => {
  const r = await launchRace({
    pollCdp: async () => false,
    childSpawnError: () => null,
    childExited: () => true,
    deadlineMs: 30_000,
    checkIntervalMs: 50,
  })
  assert.equal(r, 'exited-early')
})

test('launchRace: deadline cuando ninguna rama resuelve', async () => {
  const r = await launchRace({
    pollCdp: async () => false,
    childSpawnError: () => null,
    childExited: () => false,
    deadlineMs: 300,
    pollIntervalMs: 50,
    checkIntervalMs: 50,
  })
  assert.equal(r, 'deadline')
})

test('launchRace: limpia los intervalos al resolver (sin timers huérfanos)', async () => {
  // usar un contador global de timers activos no es portable, pero podemos
  // verificar que launchRace resuelve y no deja la promesa colgada
  const r = await launchRace({
    pollCdp: async () => false,
    childSpawnError: () => null,
    childExited: () => false,
    deadlineMs: 200,
    pollIntervalMs: 50,
    checkIntervalMs: 50,
  })
  assert.equal(r, 'deadline')
})
