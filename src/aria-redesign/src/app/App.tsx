import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'

import { AnimatePresence, motion } from 'motion/react'
import { ThemeProvider, useTheme } from './ThemeContext'
import MainWindow from './components/MainWindow'
import OverlayPanel from './components/OverlayPanel'
import { setDesktopWindowViewMode } from '../lib/runtimeBridge'

const SCALE_STEPS = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3]
const ZOOM_STORAGE_KEY = 'aria-global-scale-idx'
const DEFAULT_SCALE_INDEX = 6

const getInitialScaleIndex = () => {
  if (typeof window === 'undefined') {
    return DEFAULT_SCALE_INDEX
  }

  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY)
    if (raw === null) {
      return DEFAULT_SCALE_INDEX
    }

    const parsed = Number(raw)
    if (!Number.isInteger(parsed)) {
      return DEFAULT_SCALE_INDEX
    }

    return Math.max(0, Math.min(SCALE_STEPS.length - 1, parsed))
  } catch {
    return DEFAULT_SCALE_INDEX
  }
}

type ViewMode = 'panel' | 'overlay'

const getInitialViewMode = (): ViewMode => {
  if (typeof window === 'undefined') {
    return 'panel'
  }

  try {
    const params = new URLSearchParams(window.location.search)
    return params.get('view') === 'overlay' ? 'overlay' : 'panel'
  } catch {
    return 'panel'
  }
}

function AppChrome() {
  const { theme } = useTheme()
  const [view, setView] = useState<ViewMode>(getInitialViewMode)
  const [scaleIdx, setScaleIdx] = useState(getInitialScaleIndex)
  const isElectronHost =
    typeof navigator !== 'undefined' &&
    navigator.userAgent.toLowerCase().includes('electron')
  const isDesktopRuntime =
    typeof window !== 'undefined' &&
    (typeof window.ariaDesktop !== 'undefined' || isElectronHost)


  const scale = SCALE_STEPS[scaleIdx]
  const scalePct = Math.round(scale * 100)

  const onGlobalZoomOut = useCallback(() => {
    setScaleIdx((prev) => Math.max(0, prev - 1))
  }, [])

  const onGlobalZoomIn = useCallback(() => {
    setScaleIdx((prev) => Math.min(SCALE_STEPS.length - 1, prev + 1))
  }, [])

  const onGlobalZoomReset = useCallback(() => {
    setScaleIdx(DEFAULT_SCALE_INDEX)
  }, [])

  const scaledStyle = useMemo(
    () => ({
      transform: `scale(${scale})`,
      transformOrigin: 'top left',
      width: `${100 / scale}%`,
      height: `${100 / scale}%`,
    }),
    [scale],
  )

  const syncWindowMode = useCallback(
    async (nextView: ViewMode) => {
      if (!isDesktopRuntime) {
        return
      }

      await setDesktopWindowViewMode(nextView)
    },
    [isDesktopRuntime],
  )

  const openOverlayView = useCallback(() => {
    if (isDesktopRuntime) {
      void setDesktopWindowViewMode('overlay')
      return
    }

    setView('overlay')
  }, [isDesktopRuntime])

  const backToPanelView = useCallback(() => {
    if (isDesktopRuntime) {
      void setDesktopWindowViewMode('panel')
      return
    }

    setView('panel')
  }, [isDesktopRuntime])

  useEffect(() => {
    if (isDesktopRuntime) {
      return
    }

    void syncWindowMode(view)
  }, [isDesktopRuntime, syncWindowMode, view])

  useEffect(() => {
    if (!isDesktopRuntime) {
      return
    }

    return () => {
      void setDesktopWindowViewMode('panel')
    }
  }, [isDesktopRuntime])

  useLayoutEffect(() => {
    if (typeof document === 'undefined') {
      return
    }

    const html = document.documentElement
    const body = document.body
    const root = document.getElementById('root')
    const enableTransparentCanvas = view === 'overlay' && isDesktopRuntime

    if (enableTransparentCanvas) {
      html.style.background = 'transparent'
      body.style.background = 'transparent'
      if (root) {
        root.style.background = 'transparent'
      }
      return
    }

    html.style.background = ''
    body.style.background = ''
    if (root) {
      root.style.background = ''
    }
  }, [isDesktopRuntime, view])


  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(scaleIdx))
    } catch {
      // Ignora errores de storage (entornos restringidos).
    }
  }, [scaleIdx])

  return (
    <div
      className="size-full flex flex-col overflow-hidden"
      style={{
        backgroundColor:
          view === 'overlay' && isDesktopRuntime ? 'transparent' : theme.bgDeep,
      }}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="h-full" style={scaledStyle}>
          <AnimatePresence mode="wait" initial={false}>
            {view === 'panel' ? (
              <motion.div
                key="panel-view"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="h-full"
              >
                <MainWindow onSwitchToOverlay={openOverlayView} />
              </motion.div>
            ) : (
              <motion.div
                key="overlay-view"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                className="h-full"
              >
                <OverlayPanel
                  transparentDesktop={isDesktopRuntime}
                  overlayScalePct={scalePct}
                  onOverlayZoomOut={onGlobalZoomOut}
                  onOverlayZoomIn={onGlobalZoomIn}
                  onOverlayZoomReset={onGlobalZoomReset}
                  onBackToPanel={backToPanelView}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AppChrome />
    </ThemeProvider>
  )
}
