import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Eye, Layers, ZoomIn, ZoomOut } from 'lucide-react'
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

const DESKTOP_BG =
  'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=1900&q=80'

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
  const [compactChrome, setCompactChrome] = useState(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return window.innerWidth < 980
  })
  const [ultraCompactChrome, setUltraCompactChrome] = useState(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return window.innerWidth < 760
  })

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
    const onResize = () => {
      const width = window.innerWidth
      setCompactChrome(width < 980)
      setUltraCompactChrome(width < 760)
    }

    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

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
      {view === 'panel' ? (
        <header
          className="relative z-30 flex items-center justify-between border-b px-3 py-1.5"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderDim }}
        >
        <motion.span
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
          style={{ background: `linear-gradient(to right, transparent 5%, ${theme.primary}60 40%, ${theme.primary}60 60%, transparent 95%)` }}
          animate={{ opacity: [0.35, 1, 0.35] }}
          transition={{ duration: 4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
        />

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg p-1" style={{ backgroundColor: `${theme.primary}06` }}>
            <button
              type="button"
              onClick={() => setView('panel')}
              className={`flex items-center gap-1.5 rounded-md py-1.5 text-[10px] ${compactChrome ? 'px-2' : 'px-2.5'}`}
              style={{
                color: theme.primary,
                backgroundColor: `${theme.primary}12`,
                border: `1px solid ${theme.primary}26`,
              }}
            >
              <Layers size={11} />
              {!compactChrome ? 'Panel Principal' : null}
            </button>

            <button
              type="button"
              onClick={openOverlayView}
              className={`flex items-center gap-1.5 rounded-md py-1.5 text-[10px] ${compactChrome ? 'px-2' : 'px-2.5'}`}
              style={{
                color: theme.textMuted,
                backgroundColor: 'transparent',
                border: '1px solid transparent',
              }}
            >
              <Eye size={11} />
              {!compactChrome ? 'Vista Overlay' : null}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <motion.span
              className="h-1 w-1 rounded-full"
              style={{ backgroundColor: theme.primary }}
              animate={{ opacity: [0.4, 1, 0.4] }}
              transition={{ duration: 1.1, repeat: Number.POSITIVE_INFINITY }}
            />
            {!compactChrome ? (
              <span className="orbitron text-[10px] tracking-[0.2em]" style={{ color: theme.textVGhost }}>
                KIVA v2.1
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!compactChrome ? (
            <span className="orbitron text-[8px] tracking-[0.2em]" style={{ color: theme.textVGhost }}>
              ZOOM
            </span>
          ) : null}

          <button
            type="button"
            onClick={onGlobalZoomOut}
            disabled={scaleIdx === 0}
            className="flex h-6 w-6 items-center justify-center rounded-md border"
            style={{
              borderColor: theme.borderDim,
              color: scaleIdx === 0 ? theme.textVGhost : theme.textGhost,
              backgroundColor: `${theme.primary}05`,
            }}
          >
            <ZoomOut size={12} />
          </button>

          <button
            type="button"
            onClick={onGlobalZoomReset}
            className={`mono flex items-center rounded-md border text-[10px] ${compactChrome ? 'h-7 px-1.5' : 'h-6 px-2'}`}
            style={{
              borderColor: scaleIdx === DEFAULT_SCALE_INDEX ? `${theme.primary}22` : theme.borderDim,
              color: scaleIdx === DEFAULT_SCALE_INDEX ? `${theme.primary}bb` : theme.textGhost,
              backgroundColor: scaleIdx === DEFAULT_SCALE_INDEX ? `${theme.primary}10` : `${theme.primary}04`,
            }}
          >
            {ultraCompactChrome ? scalePct : `${scalePct}%`}
          </button>

          <button
            type="button"
            onClick={onGlobalZoomIn}
            disabled={scaleIdx === SCALE_STEPS.length - 1}
            className="flex h-6 w-6 items-center justify-center rounded-md border"
            style={{
              borderColor: theme.borderDim,
              color: scaleIdx === SCALE_STEPS.length - 1 ? theme.textVGhost : theme.textGhost,
              backgroundColor: `${theme.primary}05`,
            }}
          >
            <ZoomIn size={12} />
          </button>
        </div>
        </header>
      ) : null}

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
                  desktopBg={DESKTOP_BG}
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
