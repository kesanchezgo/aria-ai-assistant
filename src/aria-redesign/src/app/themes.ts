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
    bgDeep: '#101320',
    bgCard: '#1c2031',
    bgHover: '#222740',
    border: '#818cf835',
    borderDim: '#818cf81a',
    borderHov: '#818cf855',
    primary: '#818cf8',
    primaryDim: '#818cf866',
    primaryDeep: '#4f46e5',
    primaryGlow: '#818cf8aa',
    secondary: '#c084fc',
    secondaryDim: '#c084fc66',
    success: '#6ee7b7',
    warning: '#f59e0b',
    danger: '#fb7185',
    textPrimary: '#e8ebff',
    textSec: '#c8d0f9',
    textAudio: '#d9d1fb',
    textMuted: '#8a93bc',
    textGhost: '#66709e',
    textVGhost: '#515980',
    scanline: '#818cf80a',
    gridLine: '#818cf81a',
  },
  {
    id: 'cyber',
    name: 'Cyber',
    description: 'Cyan electrico clasico sobre navy profundo',
    preview: { bg: '#141b2c', primary: '#00d4ff', secondary: '#a78bfa' },
    bg: '#141b2c',
    bgDeep: '#0c1220',
    bgCard: '#162238',
    bgHover: '#1a2d48',
    border: '#00d4ff30',
    borderDim: '#00d4ff18',
    borderHov: '#00d4ff50',
    primary: '#00d4ff',
    primaryDim: '#00d4ff66',
    primaryDeep: '#0067d8',
    primaryGlow: '#00d4ffaa',
    secondary: '#a78bfa',
    secondaryDim: '#a78bfa66',
    success: '#34d399',
    warning: '#f59e0b',
    danger: '#ef4444',
    textPrimary: '#e2ebff',
    textSec: '#c2ddf0',
    textAudio: '#cfc7f8',
    textMuted: '#7a99b7',
    textGhost: '#446482',
    textVGhost: '#2b4f6c',
    scanline: '#00d4ff0a',
    gridLine: '#00d4ff16',
  },
  {
    id: 'dusk',
    name: 'Dusk',
    description: 'Navy suave, acentos sky blue y lavanda',
    preview: { bg: '#131a2d', primary: '#7dd3fc', secondary: '#a5b4fc' },
    bg: '#131a2d',
    bgDeep: '#0c1324',
    bgCard: '#1a2440',
    bgHover: '#222f53',
    border: '#7dd3fc35',
    borderDim: '#7dd3fc1a',
    borderHov: '#7dd3fc55',
    primary: '#7dd3fc',
    primaryDim: '#7dd3fc66',
    primaryDeep: '#2563eb',
    primaryGlow: '#7dd3fcaa',
    secondary: '#a5b4fc',
    secondaryDim: '#a5b4fc66',
    success: '#4ade80',
    warning: '#f59e0b',
    danger: '#f87171',
    textPrimary: '#e5eeff',
    textSec: '#c6d8ef',
    textAudio: '#d9dcff',
    textMuted: '#8ca2c0',
    textGhost: '#5f7697',
    textVGhost: '#445c7d',
    scanline: '#7dd3fc0a',
    gridLine: '#7dd3fc18',
  },
  {
    id: 'sage',
    name: 'Sage',
    description: 'Bosque oscuro calido, esmeralda y rosa',
    preview: { bg: '#14201d', primary: '#6ee7b7', secondary: '#f9a8d4' },
    bg: '#14201d',
    bgDeep: '#0d1513',
    bgCard: '#1b2b27',
    bgHover: '#233833',
    border: '#6ee7b735',
    borderDim: '#6ee7b71a',
    borderHov: '#6ee7b755',
    primary: '#6ee7b7',
    primaryDim: '#6ee7b766',
    primaryDeep: '#059669',
    primaryGlow: '#6ee7b7aa',
    secondary: '#f9a8d4',
    secondaryDim: '#f9a8d466',
    success: '#34d399',
    warning: '#f59e0b',
    danger: '#fb7185',
    textPrimary: '#e5f7f1',
    textSec: '#c7e4dc',
    textAudio: '#f4d7e7',
    textMuted: '#8ba8a1',
    textGhost: '#5d7b73',
    textVGhost: '#45645d',
    scanline: '#6ee7b70a',
    gridLine: '#6ee7b716',
  },
]

export const DEFAULT_THEME_ID = 'void'

export const findThemeById = (id: string): AppTheme => {
  return APP_THEMES.find((theme) => theme.id === id) ?? APP_THEMES[0]
}
