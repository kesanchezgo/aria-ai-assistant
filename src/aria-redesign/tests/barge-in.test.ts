// Regresiones de evalBargeIn — función pura de detección de barge-in.
// Cubre los 5 casos del review: MIC rechazado, MIC respaldo, SYS continuo,
// solo MIC, y voz sostenida sin interrupciones repetidas.
// Ejecutar: npx tsx tests/barge-in.test.ts (desde src/aria-redesign)
import test from 'node:test'
import assert from 'node:assert/strict'
import { evalBargeIn } from '../src/lib/bargeIn'

const T = 0.05 // umbral de voz

test('MIC rechazado, SYS disponible: no interrumpe (micRms=0, no hay mic analyser)', () => {
  // sin mic, micRms es 0 (el analyser no existe y no se lee)
  const r = evalBargeIn(0, T, true, true)
  assert.equal(r.fire, false)
})

test('MIC como respaldo de SYS: interrumpe cuando la voz cruza el umbral', () => {
  const r = evalBargeIn(0.08, T, true, true)
  assert.equal(r.fire, true)
  assert.equal(r.armed, false)
})

test('SYS continuo: no rearma la mezcla (rearme por silencio de mic)', () => {
  // SYS ruidoso mantiene rms alto pero el MIC está en silencio
  const r = evalBargeIn(0, T, true, false)
  assert.equal(r.fire, false)
  // el rearme ocurre porque micRms=0 < threshold
  assert.equal(r.armed, true)
})

test('solo MIC: interrumpe cuando la voz cruza el umbral', () => {
  const r = evalBargeIn(0.08, T, true, true)
  assert.equal(r.fire, true)
})

test('voz sostenida: una sola interrupción (armed=false tras disparar)', () => {
  const first = evalBargeIn(0.08, T, true, true)
  assert.equal(first.fire, true)
  // sin rearme (el usuario sigue hablando), no hay segunda interrupción
  const second = evalBargeIn(0.08, T, true, first.armed)
  assert.equal(second.fire, false)
})

test('usuario habla antes de TTS: el estado armado se conserva', () => {
  const speaking = evalBargeIn(0.08, T, false, true)
  assert.equal(speaking.fire, false, 'sin KIVA hablando no hay interrupción')
  assert.equal(speaking.armed, true, 'el armed se conserva (no se desarma prematuramente)')
  const during = evalBargeIn(0.08, T, true, speaking.armed)
  assert.equal(during.fire, true, 'el barge-in dispara cuando KIVA empieza el TTS')
})

test('rearme: silencio de mic rearma para la siguiente interrupción', () => {
  let state = evalBargeIn(0.08, T, true, true) // primera interrupción
  assert.equal(state.fire, true)
  // el usuario guarda silencio
  state = evalBargeIn(0, T, true, state.armed)
  assert.equal(state.armed, true)
  // el usuario vuelve a hablar
  state = evalBargeIn(0.08, T, true, state.armed)
  assert.equal(state.fire, true, 'segunda interrupción tras silencio')
})
