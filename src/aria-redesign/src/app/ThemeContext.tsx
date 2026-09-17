import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react'
import { DEFAULT_THEME_ID, findThemeById, type AppTheme } from './themes'

interface ThemeContextValue {
  theme: AppTheme
  themeId: string
  setThemeId: (id: string) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

const STORAGE_KEY = 'aria-theme-id'

const applyThemeCssVars = (theme: AppTheme) => {
  const root = document.documentElement
  const isLight = theme.id === 'porcelain' || theme.id === 'glacier'
  root.setAttribute('data-theme-light', isLight ? 'true' : 'false')
  root.style.setProperty('--aria-bg', theme.bg)
  root.style.setProperty('--aria-bg-deep', theme.bgDeep)
  root.style.setProperty('--aria-bg-card', theme.bgCard)
  root.style.setProperty('--aria-bg-hover', theme.bgHover)
  root.style.setProperty('--aria-border', theme.border)
  root.style.setProperty('--aria-border-dim', theme.borderDim)
  root.style.setProperty('--aria-border-hov', theme.borderHov)
  root.style.setProperty('--aria-primary', theme.primary)
  root.style.setProperty('--aria-primary-dim', theme.primaryDim)
  root.style.setProperty('--aria-primary-deep', theme.primaryDeep)
  root.style.setProperty('--aria-primary-glow', theme.primaryGlow)
  root.style.setProperty('--aria-secondary', theme.secondary)
  root.style.setProperty('--aria-secondary-dim', theme.secondaryDim)
  root.style.setProperty('--aria-success', theme.success)
  root.style.setProperty('--aria-warning', theme.warning)
  root.style.setProperty('--aria-danger', theme.danger)
  root.style.setProperty('--aria-text-primary', theme.textPrimary)
  root.style.setProperty('--aria-text-sec', theme.textSec)
  root.style.setProperty('--aria-text-audio', theme.textAudio)
  root.style.setProperty('--aria-text-muted', theme.textMuted)
  root.style.setProperty('--aria-text-ghost', theme.textGhost)
  root.style.setProperty('--aria-text-vghost', theme.textVGhost)
  root.style.setProperty('--aria-scanline', theme.scanline)
  root.style.setProperty('--aria-gridline', theme.gridLine)
}

const getInitialThemeId = () => {
  if (typeof window === 'undefined') {
    return DEFAULT_THEME_ID
  }

  const stored = window.localStorage.getItem(STORAGE_KEY)
  return stored || DEFAULT_THEME_ID
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const [themeId, setThemeIdState] = useState(getInitialThemeId)

  const theme = useMemo(() => findThemeById(themeId), [themeId])

  const setThemeId = useCallback((id: string) => {
    setThemeIdState(id)
  }, [])

  useEffect(() => {
    applyThemeCssVars(theme)
    window.localStorage.setItem(STORAGE_KEY, theme.id)
  }, [theme])

  useEffect(() => {
    const syncThemeFromStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue) {
        setThemeIdState(event.newValue)
      }
    }

    window.addEventListener('storage', syncThemeFromStorage)
    return () => window.removeEventListener('storage', syncThemeFromStorage)
  }, [])

  const value = useMemo(
    () => ({ theme, themeId: theme.id, setThemeId }),
    [theme, setThemeId],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used inside ThemeProvider')
  }

  return context
}
