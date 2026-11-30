import { useEffect, useRef } from 'react'

/**
 * Shared modal chrome — the invisible polish every overlay should share:
 *   · Escape closes it
 *   · focus moves into the panel on open, and is restored to the trigger on close
 *   · Tab is trapped inside the panel (no tabbing out to the console behind it)
 *
 * Returns a ref to attach to the panel element (the focus-trap boundary).
 * A KIVA-grade console should never let the keyboard fall through a modal.
 */
// Pila de modales abiertos: SOLO el modal del tope procesa Escape y Tab.
// Sin esto, pulsar Escape en el ConsentDialog dentro de SettingsPanel cerraba
// AMBOS (revisión A7). Lógica extraída a modalStack.ts para testearla (V2).
import { modalStack } from './modalStack'

export function useModalChrome<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const panelRef = useRef<T>(null)
  // onClose suele ser una función inline de MainWindow: guardarla en un ref
  // evita que el efecto se re-ejecute en cada render (robo de foco, V2).
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const restoreTo = document.activeElement as HTMLElement | null
    if (panel) modalStack.push(panel)

    const focusables = () =>
      panel
        ? Array.from(
            panel.querySelectorAll<HTMLElement>(
              'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
            ),
          ).filter(
            (el) =>
              // los controles bajo [inert] no reciben foco ni cuentan en el trap
              !el.closest('[inert]') &&
              // offsetParent es null en position: fixed — usar getClientRects
              (el.getClientRects().length > 0 || el === document.activeElement) &&
              getComputedStyle(el).visibility !== 'hidden',
          )
        : []

    // Move focus into the panel so the keyboard starts inside the modal.
    const first = focusables()[0]
    ;(first ?? panel)?.focus?.()

    const onKey = (e: KeyboardEvent) => {
      // solo el modal del TOPE de la pila reacciona; los de abajo ignoran
      if (panel && !modalStack.isTop(panel)) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab' || !panel) return
      const items = focusables()
      if (items.length === 0) {
        e.preventDefault()
        return
      }
      const firstEl = items[0]
      const lastEl = items[items.length - 1]
      const activeEl = document.activeElement
      if (e.shiftKey && activeEl === firstEl) {
        e.preventDefault()
        lastEl.focus()
      } else if (!e.shiftKey && activeEl === lastEl) {
        e.preventDefault()
        firstEl.focus()
      } else if (panel && !panel.contains(activeEl)) {
        e.preventDefault()
        firstEl.focus()
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      const wasTop = panel ? modalStack.isTop(panel) : false
      if (panel) modalStack.remove(panel)
      // Restaurar foco SOLO si este modal era el tope y el trigger sigue
      // conectado — nunca robar el foco de una capa superior (V2).
      if (wasTop && restoreTo?.isConnected) {
        restoreTo.focus({ preventScroll: true })
      }
    }
    // SOLO [open]: el close se sincroniza en su propio efecto (V2).
  }, [open])

  return panelRef
}
