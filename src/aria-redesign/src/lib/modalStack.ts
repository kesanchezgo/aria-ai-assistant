/**
 * Pila de modales abiertos (revisión V2): SOLO el modal del tope procesa
 * Escape/Tab. Módulo puro, sin React, para poder testear la lógica de pila
 * con node:test.
 */
const stack: HTMLElement[] = []

export const modalStack = {
  push(panel: HTMLElement) {
    if (!stack.includes(panel)) stack.push(panel)
  },
  remove(panel: HTMLElement): { wasTop: boolean } {
    const idx = stack.indexOf(panel)
    if (idx < 0) return { wasTop: false }
    const wasTop = idx === stack.length - 1
    stack.splice(idx, 1)
    return { wasTop }
  },
  isTop(panel: HTMLElement): boolean {
    return stack.length > 0 && stack[stack.length - 1] === panel
  },
  get size(): number {
    return stack.length
  },
  clear() {
    stack.length = 0
  },
}
