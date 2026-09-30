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

export type ThemePreference = 'system' | 'manual'
export type ContrastPreference = 'normal' | 'high'

interface ThemeContextValue {
  theme: AppTheme
  themeId: string
  themePreference: ThemePreference
  contrast: ContrastPreference
  setThemeId: (id: string) => void
  setSystemTheme: () => void
  setContrast: (contrast: ContrastPreference) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

const STORAGE_KEY = 'aria-theme-id'
const MANUAL_STORAGE_KEY = 'aria-theme-manual-v1'
const CONTRAST_STORAGE_KEY = 'aria-contrast'
const CORE_OBSIDIAN_THEME_ID = 'core-obsidian'
const LIGHT_THEME_ID = 'porcelain'

const isValidThemeId = (id: string | null): id is string => {
  return Boolean(id && findThemeById(id).id === id)
}

const getSystemThemeId = () => {
  if (typeof window === 'undefined') {
    return DEFAULT_THEME_ID
  }

  return window.matchMedia?.('(prefers-color-scheme: light)').matches
    ? LIGHT_THEME_ID
    : CORE_OBSIDIAN_THEME_ID
}

/* Remapeo de alto contraste — mismos valores que el bloque [data-contrast='high']
   de la referencia. Vive aquí en JS porque los --aria-* se inyectan inline y un
   rule de stylesheet no puede ganarles. */
const HIGH_CONTRAST_DARK = {
  textPrimary: '#ffffff',
  textSecHi: '#f6f6f8',
  textSec: '#eaeaee',
  textMutedHi: '#dadade',
  textMuted: '#c8c8ce',
  textGhost: '#b6b6bd',
  textVGhost: '#a0a0a8',
  textVGhostLo: '#86868f',
  borderDim: 'rgba(255,255,255,0.3)',
  border: 'rgba(255,255,255,0.52)',
  bgCard: '#14171d',
  surfaceDeep: '#0b0d11',
  primary: '#7dd3fc',
  warning: '#fcd34d',
  success: '#34d399',
  danger: '#fca5a5',
  secondary: '#c4b5fd',
  secondaryDim: '#f9a8d4',
}

const HIGH_CONTRAST_LIGHT = {
  textPrimary: '#000000',
  textSecHi: '#0a0c10',
  textSec: '#171a20',
  textMutedHi: '#262b33',
  textMuted: '#343a43',
  textGhost: '#434954',
  textVGhost: '#434954',
  textVGhostLo: '#565c67',
  borderDim: 'rgba(9,12,20,0.34)',
  border: 'rgba(9,12,20,0.58)',
  bgCard: '#ffffff',
  surfaceDeep: '#eef1f5',
  primary: '#075985',
  warning: '#92400e',
  success: '#065f46',
  danger: '#b91c1c',
  secondary: '#6d28d9',
  secondaryDim: '#9d174d',
}

const applyThemeCssVars = (theme: AppTheme, contrast: ContrastPreference) => {
  const root = document.documentElement
  const isLight = theme.id === 'porcelain'
  root.setAttribute('data-theme-light', isLight ? 'true' : 'false')
  root.setAttribute('data-theme', isLight ? 'light' : 'dark')
  root.setAttribute('data-contrast', contrast)

  const hc = contrast === 'high'
  const lift = hc ? (isLight ? HIGH_CONTRAST_LIGHT : HIGH_CONTRAST_DARK) : null
  const pick = (base: string, lifted: string | undefined) => lift && lifted ? lifted : base

  root.style.setProperty('--aria-bg', theme.bg)
  root.style.setProperty('--aria-bg-deep', theme.bgDeep)
  root.style.setProperty('--aria-surface-deep', pick(theme.surfaceDeep, lift?.surfaceDeep))
  root.style.setProperty('--aria-bg-card', pick(theme.bgCard, lift?.bgCard))
  root.style.setProperty('--aria-bg-hover', theme.bgHover)
  root.style.setProperty('--aria-border', pick(theme.border, lift?.border))
  root.style.setProperty('--aria-border-dim', pick(theme.borderDim, lift?.borderDim))
  root.style.setProperty('--aria-border-hov', theme.borderHov)
  root.style.setProperty('--aria-primary', pick(theme.primary, lift?.primary))
  root.style.setProperty('--aria-primary-dim', theme.primaryDim)
  root.style.setProperty('--aria-primary-deep', theme.primaryDeep)
  root.style.setProperty('--aria-primary-glow', theme.primaryGlow)
  root.style.setProperty('--aria-secondary', pick(theme.secondary, lift?.secondary))
  root.style.setProperty('--aria-secondary-dim', pick(theme.secondaryDim, lift?.secondaryDim))
  root.style.setProperty('--aria-success', pick(theme.success, lift?.success))
  root.style.setProperty('--aria-warning', pick(theme.warning, lift?.warning))
  root.style.setProperty('--aria-danger', pick(theme.danger, lift?.danger))
  root.style.setProperty('--aria-text-primary', pick(theme.textPrimary, lift?.textPrimary))
  root.style.setProperty('--aria-text-sec-hi', pick(theme.textSecHi, lift?.textSecHi))
  root.style.setProperty('--aria-text-sec', pick(theme.textSec, lift?.textSec))
  root.style.setProperty('--aria-text-audio', theme.textAudio)
  root.style.setProperty('--aria-text-muted-hi', pick(theme.textMutedHi, lift?.textMutedHi))
  root.style.setProperty('--aria-text-muted', pick(theme.textMuted, lift?.textMuted))
  root.style.setProperty('--aria-text-ghost', pick(theme.textGhost, lift?.textGhost))
  root.style.setProperty('--aria-text-vghost', pick(theme.textVGhost, lift?.textVGhost))
  root.style.setProperty('--aria-text-vghost-lo', pick(theme.textVGhostLo, lift?.textVGhostLo))
  root.style.setProperty('--aria-scanline', theme.scanline)
  root.style.setProperty('--aria-gridline', theme.gridLine)
}

const getInitialThemePreference = (): ThemePreference => {
  if (typeof window === 'undefined') return 'system'
  try {
    return window.localStorage.getItem(MANUAL_STORAGE_KEY) === '1' ? 'manual' : 'system'
  } catch {
    return 'system'
  }
}

const getInitialThemeId = () => {
  if (typeof window === 'undefined') {
    return DEFAULT_THEME_ID
  }

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    const manual = window.localStorage.getItem(MANUAL_STORAGE_KEY) === '1'

    // A stored value is authoritative only after an explicit user selection.
    // The previous build wrote Core Obsidian on every launch, so that value is
    // intentionally ignored unless the manual marker exists.
    if (manual && isValidThemeId(stored)) {
      return stored
    }

    // Preserve a real pre-v1 selection when it is not the forced legacy value.
    if (!manual && isValidThemeId(stored) && stored !== CORE_OBSIDIAN_THEME_ID) {
      window.localStorage.setItem(MANUAL_STORAGE_KEY, '1')
      return stored
    }
  } catch {
    // Storage or matchMedia can be restricted in a renderer; use system fallback.
  }

  return getSystemThemeId()
}

const getInitialContrast = (): ContrastPreference => {
  if (typeof window === 'undefined') return 'normal'
  try {
    return window.localStorage.getItem(CONTRAST_STORAGE_KEY) === 'high' ? 'high' : 'normal'
  } catch {
    return 'normal'
  }
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const [themeId, setThemeIdState] = useState(getInitialThemeId)
  const [themePreference, setThemePreference] = useState<ThemePreference>(getInitialThemePreference)
  const [contrast, setContrastState] = useState<ContrastPreference>(getInitialContrast)

  const theme = useMemo(() => findThemeById(themeId), [themeId])

  const setThemeId = useCallback((id: string) => {
    if (!isValidThemeId(id)) {
      return
    }

    setThemeIdState(id)
    setThemePreference('manual')
    try {
      window.localStorage.setItem(STORAGE_KEY, id)
      window.localStorage.setItem(MANUAL_STORAGE_KEY, '1')
    } catch {
      // The in-memory selection still applies when storage is unavailable.
    }
  }, [])

  const setSystemTheme = useCallback(() => {
    setThemePreference('system')
    setThemeIdState(getSystemThemeId())
    try {
      window.localStorage.removeItem(STORAGE_KEY)
      window.localStorage.removeItem(MANUAL_STORAGE_KEY)
    } catch {
      // The in-memory system selection still applies when storage is unavailable.
    }
  }, [])

  const setContrast = useCallback((next: ContrastPreference) => {
    setContrastState(next)
    try {
      if (next === 'high') {
        window.localStorage.setItem(CONTRAST_STORAGE_KEY, 'high')
      } else {
        window.localStorage.removeItem(CONTRAST_STORAGE_KEY)
      }
    } catch {
      // The in-memory selection still applies when storage is unavailable.
    }
  }, [])

  useEffect(() => {
    applyThemeCssVars(theme, contrast)
  }, [theme, contrast])

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: light)')
    const syncFromSystem = () => {
      try {
        if (window.localStorage.getItem(MANUAL_STORAGE_KEY) === '1') {
          return
        }
      } catch {
        // If storage is unavailable, system changes remain the safest source.
      }

      setThemePreference('system')
      setThemeIdState(getSystemThemeId())
    }

    const syncThemeFromStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== MANUAL_STORAGE_KEY) {
        return
      }

      try {
        const stored = window.localStorage.getItem(STORAGE_KEY)
        const manual = window.localStorage.getItem(MANUAL_STORAGE_KEY) === '1'
        setThemePreference(manual ? 'manual' : 'system')
        setThemeIdState(manual && isValidThemeId(stored) ? stored : getSystemThemeId())
      } catch {
        setThemePreference('system')
        setThemeIdState(getSystemThemeId())
      }
    }

    window.addEventListener('storage', syncThemeFromStorage)
    media?.addEventListener?.('change', syncFromSystem)
    return () => {
      window.removeEventListener('storage', syncThemeFromStorage)
      media?.removeEventListener?.('change', syncFromSystem)
    }
  }, [])

  const value = useMemo(
    () => ({ theme, themeId: theme.id, themePreference, contrast, setThemeId, setSystemTheme, setContrast }),
    [theme, themePreference, contrast, setThemeId, setSystemTheme, setContrast],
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
