/**
 * Lógica de pila de modales (revisión V2): solo el modal del tope procesa
 * Escape/Tab; cerrar una capa intermedia NO roba el foco de la superior.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { modalStack } from '../src/lib/modalStack'

const panel = (id: string) => ({ id }) as unknown as HTMLElement

test('pila: solo el modal del tope responde', () => {
  modalStack.clear()
  const base = panel('settings')
  const dialog = panel('consent')
  modalStack.push(base)
  assert.equal(modalStack.isTop(base), true)
  modalStack.push(dialog)
  assert.equal(modalStack.isTop(dialog), true)
  assert.equal(modalStack.isTop(base), false, 'el modal de abajo ignora Escape/Tab')
  assert.equal(modalStack.size, 2)
  modalStack.clear()
})

test('pila: cerrar una capa intermedia no devuelve el foco (wasTop=false)', () => {
  modalStack.clear()
  const base = panel('settings')
  const middle = panel('pin')
  const top = panel('consent')
  modalStack.push(base)
  modalStack.push(middle)
  modalStack.push(top)
  const closingMiddle = modalStack.remove(middle)
  assert.equal(closingMiddle.wasTop, false)
  assert.equal(modalStack.isTop(top), true, 'el consent sigue en el tope')
  // el foco solo se restaura cuando quien se cierra era el tope
  const closingTop = modalStack.remove(top)
  assert.equal(closingTop.wasTop, true)
  assert.equal(modalStack.isTop(base), true)
  modalStack.clear()
})

test('pila: push idempotente y clear', () => {
  modalStack.clear()
  const p = panel('unique')
  modalStack.push(p)
  modalStack.push(p)
  assert.equal(modalStack.size, 1, 'un panel no se apila dos veces')
  modalStack.clear()
  assert.equal(modalStack.size, 0)
})
