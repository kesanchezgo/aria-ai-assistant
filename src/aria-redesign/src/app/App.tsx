import { useEffect, useMemo, useState } from 'react'
import { Eye, Layers, ZoomIn, ZoomOut } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { ThemeProvider, useTheme } from './ThemeContext'
import MainWindow from './components/MainWindow'
import OverlayPanel from './components/OverlayPanel'

const SCALE_STEPS = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3]

type ViewMode = 'panel' | 'overlay'

const DESKTOP_BG =
  'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=1900&q=80'

function AppChrome() {
  const { theme } = useTheme()
  const [view, setView] = useState<ViewMode>('panel')
  const [scaleIdx, setScaleIdx] = useState(6)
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

  const scaledStyle = useMemo(
    () => ({
      transform: `scale(${scale})`,
      transformOrigin: 'top left',
      width: `${100 / scale}%`,
      height: `${100 / scale}%`,
    }),
    [scale],
  )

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

  return (
    <div className="flex h-full flex-col" style={{ backgroundColor: theme.bg }}>
      <header
        className="relative z-30 flex h-8 items-center justify-between border-b px-2"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderDim }}
      >
        <motion.span
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
          style={{ background: `linear-gradient(to right, transparent 5%, ${theme.primary}60 40%, ${theme.primary}60 60%, transparent 95%)` }}
          animate={{ opacity: [0.35, 1, 0.35] }}
          transition={{ duration: 4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
        />

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border p-[2px]" style={{ borderColor: theme.borderDim, backgroundColor: `${theme.primary}06` }}>
            <button
              type="button"
              onClick={() => setView('panel')}
              className={`flex items-center gap-1 rounded-lg py-1 text-[10px] ${compactChrome ? 'px-2' : 'px-3'}`}
              style={{
                color: view === 'panel' ? theme.primary : `${theme.primary}30`,
                backgroundColor: view === 'panel' ? `${theme.primary}12` : 'transparent',
                border: view === 'panel' ? `1px solid ${theme.primary}26` : '1px solid transparent',
              }}
            >
              <Layers size={10} />
              {!compactChrome ? 'Panel Principal' : null}
            </button>

            <button
              type="button"
              onClick={() => setView('overlay')}
              className={`flex items-center gap-1 rounded-lg py-1 text-[10px] ${compactChrome ? 'px-2' : 'px-3'}`}
              style={{
                color: view === 'overlay' ? theme.primary : `${theme.primary}30`,
                backgroundColor: view === 'overlay' ? `${theme.primary}12` : 'transparent',
                border: view === 'overlay' ? `1px solid ${theme.primary}26` : '1px solid transparent',
              }}
            >
              <Eye size={10} />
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
              <span className="orbitron text-[10px] tracking-[0.2em]" style={{ color: `${theme.primary}45` }}>
                ARIA v2.1
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!compactChrome ? (
            <span className="orbitron text-[8px] tracking-[0.2em]" style={{ color: `${theme.primary}35` }}>
              ZOOM
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => setScaleIdx((prev) => Math.max(0, prev - 1))}
            className="flex h-6 w-6 items-center justify-center rounded-md border"
            style={{ borderColor: theme.borderDim, color: `${theme.primary}55`, backgroundColor: `${theme.primary}06` }}
          >
            <ZoomOut size={12} />
          </button>

          <button
            type="button"
            onClick={() => setScaleIdx(6)}
            className={`mono flex items-center rounded-md border text-[10px] ${compactChrome ? 'h-7 px-1.5' : 'h-6 px-2'}`}
            style={{ borderColor: theme.borderDim, color: theme.primary, backgroundColor: `${theme.primary}0a` }}
          >
            {ultraCompactChrome ? scalePct : `${scalePct}%`}
          </button>

          <button
            type="button"
            onClick={() => setScaleIdx((prev) => Math.min(SCALE_STEPS.length - 1, prev + 1))}
            className="flex h-6 w-6 items-center justify-center rounded-md border"
            style={{ borderColor: theme.borderDim, color: `${theme.primary}55`, backgroundColor: `${theme.primary}06` }}
          >
            <ZoomIn size={12} />
          </button>
        </div>
      </header>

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
                <MainWindow onSwitchToOverlay={() => setView('overlay')} />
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
                <OverlayPanel desktopBg={DESKTOP_BG} onBackToPanel={() => setView('panel')} />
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
