export interface AppTheme {
  id: string
  name: string
  description: string
  preview: { bg: string; primary: string; secondary: string }
  bg: string
  bgDeep: string
  bgCard: string
  bgHover: string
  border: string
  borderDim: string
  borderHov: string
  primary: string
  primaryDim: string
  primaryDeep: string
  primaryGlow: string
  secondary: string
  secondaryDim: string
  success: string
  warning: string
  danger: string
  textPrimary: string
  textSec: string
  textAudio: string
  textMuted: string
  textGhost: string
  textVGhost: string
  scanline: string
  gridLine: string
}

export const APP_THEMES: AppTheme[] = [
  {
    id: 'void',
    name: 'Void',
    description: 'Indigo profundo sobre navy oscuro',
    preview: { bg: '#181a27', primary: '#818cf8', secondary: '#c084fc' },
    bg: '#181a27',
    bgDeep: '#151722',
    bgCard: 'rgba(129,140,248,0.05)',
    bgHover: 'rgba(129,140,248,0.08)',
    border: 'rgba(129,140,248,0.11)',
    borderDim: 'rgba(129,140,248,0.06)',
    borderHov: 'rgba(129,140,248,0.22)',
    primary: '#818cf8',
    primaryDim: '#6366f1',
    primaryDeep: '#4f46e5',
    primaryGlow: 'rgba(129,140,248,0.35)',
    secondary: '#c084fc',
    secondaryDim: '#a855f7',
    success: '#34d399',
    warning: '#fbbf24',
    danger: '#f87171',
    textPrimary: '#ebebff',
    textSec: '#c4c8ff',
    textAudio: '#d4b8ff',
    textMuted: 'rgba(129,140,248,0.50)',
    textGhost: 'rgba(129,140,248,0.28)',
    textVGhost: 'rgba(129,140,248,0.14)',
    scanline: 'rgba(129,140,248,0.009)',
    gridLine: 'rgba(129,140,248,0.055)',
  },
  {
    id: 'cyber',
    name: 'Cyber',
    description: 'Cyan electrico clasico sobre navy profundo',
    preview: { bg: '#141b2c', primary: '#00d4ff', secondary: '#a78bfa' },
    bg: '#141b2c',
    bgDeep: '#111826',
    bgCard: 'rgba(0,212,255,0.04)',
    bgHover: 'rgba(0,212,255,0.07)',
    border: 'rgba(0,212,255,0.10)',
    borderDim: 'rgba(0,212,255,0.05)',
    borderHov: 'rgba(0,212,255,0.22)',
    primary: '#00d4ff',
    primaryDim: '#00aacc',
    primaryDeep: '#0066ff',
    primaryGlow: 'rgba(0,212,255,0.40)',
    secondary: '#a78bfa',
    secondaryDim: '#7c3aed',
    success: '#10b981',
    warning: '#f59e0b',
    danger: '#ef4444',
    textPrimary: '#e2ebff',
    textSec: '#b8d8ee',
    textAudio: '#c4b4f0',
    textMuted: 'rgba(0,212,255,0.50)',
    textGhost: 'rgba(0,212,255,0.28)',
    textVGhost: 'rgba(0,212,255,0.13)',
    scanline: 'rgba(0,212,255,0.009)',
    gridLine: 'rgba(0,212,255,0.055)',
  },
  {
    id: 'dusk',
    name: 'Dusk',
    description: 'Navy suave, acentos sky blue - no tan oscuro',
    preview: { bg: '#131a2d', primary: '#7dd3fc', secondary: '#a5b4fc' },
    bg: '#131a2d',
    bgDeep: '#0f1629',
    bgCard: 'rgba(125,211,252,0.06)',
    bgHover: 'rgba(125,211,252,0.10)',
    border: 'rgba(125,211,252,0.13)',
    borderDim: 'rgba(125,211,252,0.07)',
    borderHov: 'rgba(125,211,252,0.26)',
    primary: '#7dd3fc',
    primaryDim: '#38bdf8',
    primaryDeep: '#0ea5e9',
    primaryGlow: 'rgba(125,211,252,0.32)',
    secondary: '#a5b4fc',
    secondaryDim: '#818cf8',
    success: '#4ade80',
    warning: '#fbbf24',
    danger: '#fb7185',
    textPrimary: '#e8f2ff',
    textSec: '#bfdbfe',
    textAudio: '#c7d2fe',
    textMuted: 'rgba(125,211,252,0.55)',
    textGhost: 'rgba(125,211,252,0.32)',
    textVGhost: 'rgba(125,211,252,0.16)',
    scanline: 'rgba(125,211,252,0.008)',
    gridLine: 'rgba(125,211,252,0.06)',
  },
  {
    id: 'sage',
    name: 'Sage',
    description: 'Bosque oscuro calido, esmeralda y rosa - el mas suave',
    preview: { bg: '#14201d', primary: '#6ee7b7', secondary: '#f9a8d4' },
    bg: '#14201d',
    bgDeep: '#111a1b',
    bgCard: 'rgba(110,231,183,0.06)',
    bgHover: 'rgba(110,231,183,0.10)',
    border: 'rgba(110,231,183,0.13)',
    borderDim: 'rgba(110,231,183,0.07)',
    borderHov: 'rgba(110,231,183,0.26)',
    primary: '#6ee7b7',
    primaryDim: '#34d399',
    primaryDeep: '#059669',
    primaryGlow: 'rgba(110,231,183,0.30)',
    secondary: '#f9a8d4',
    secondaryDim: '#f472b6',
    success: '#34d399',
    warning: '#fcd34d',
    danger: '#fca5a5',
    textPrimary: '#ecfdf5',
    textSec: '#a7f3d0',
    textAudio: '#fce7f3',
    textMuted: 'rgba(110,231,183,0.55)',
    textGhost: 'rgba(110,231,183,0.32)',
    textVGhost: 'rgba(110,231,183,0.16)',
    scanline: 'rgba(110,231,183,0.007)',
    gridLine: 'rgba(110,231,183,0.055)',
  },
]

export const DEFAULT_THEME_ID = 'void'

export const findThemeById = (id: string): AppTheme => {
  return APP_THEMES.find((theme) => theme.id === id) ?? APP_THEMES[0]
}
