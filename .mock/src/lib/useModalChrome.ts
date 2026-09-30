import { useEffect, useRef } from 'react'

/**
 * Shared modal chrome — the invisible polish every overlay should share:
 *   · Escape closes it
 *   · focus moves into the panel on open, and is restored to the trigger on close
 *   · Tab is trapped inside the panel (no tabbing out to the console behind it)
 *
 * Returns a ref to attach to the panel element (the focus-trap boundary).
 * A JARVIS-grade console should never let the keyboard fall through a modal.
 */
export function useModalChrome<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const panelRef = useRef<T>(null)

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const restoreTo = document.activeElement as HTMLElement | null

    const focusables = () =>
      panel
        ? Array.from(
            panel.querySelectorAll<HTMLElement>(
              'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => el.offsetParent !== null || el === document.activeElement)
        : []

    // Move focus into the panel so the keyboard starts inside the modal.
    const first = focusables()[0]
    ;(first ?? panel)?.focus?.()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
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
      restoreTo?.focus?.()
    }
  }, [open, onClose])

  return panelRef
}
