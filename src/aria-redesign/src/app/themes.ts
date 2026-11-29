export interface AppTheme {
  id: string
  name: string
  description: string
  preview: { bg: string; primary: string; secondary: string }
  bg: string
  bgDeep: string
  surfaceDeep: string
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
  textSecHi: string
  textSec: string
  textAudio: string
  textMutedHi: string
  textMuted: string
  textGhost: string
  textVGhost: string
  textVGhostLo: string
  scanline: string
  gridLine: string
}

/* Dos temas, como la referencia: Core Obsidian (oscuro) y Daylight/Porcelain
   (claro). Los valores replican 1:1 el @theme y el bloque [data-theme='light']
   del mock — rampa de tinta de 8 pasos, acentos de señal y hairlines. */
export const APP_THEMES: AppTheme[] = [
  {
    id: 'core-obsidian',
    name: 'Core Obsidian',
    description: 'Obsidiana profunda con acentos de señal tácticos',
    preview: { bg: '#08090A', primary: '#38BDF8', secondary: '#a78bfa' },
    bg: '#08090A',
    bgDeep: '#08090A',
    surfaceDeep: '#0b0d11',
    bgCard: '#0F1115',
    bgHover: 'rgba(255,255,255,0.04)',
    border: 'rgba(255,255,255,0.1)',
    borderDim: 'rgba(255,255,255,0.06)',
    borderHov: 'rgba(56,189,248,0.35)',
    primary: '#38BDF8',
    primaryDim: '#0EA5E9',
    primaryDeep: '#0369A1',
    primaryGlow: 'rgba(56,189,248,0.30)',
    secondary: '#a78bfa',
    secondaryDim: '#f472b6',
    success: '#10b981',
    warning: '#F59E0B',
    danger: '#F87171',
    textPrimary: '#f4f4f5',
    textSecHi: '#dcdce1',
    textSec: '#c6c6cd',
    textAudio: '#a78bfa',
    textMutedHi: '#b4b4bd',
    textMuted: '#9d9da7',
    textGhost: '#8b8b95',
    textVGhost: '#6a6a73',
    textVGhostLo: '#4a4a52',
    scanline: 'rgba(56,189,248,0.006)',
    gridLine: 'rgba(255,255,255,0.035)',
  },
  {
    id: 'porcelain',
    name: 'Daylight',
    description: 'Consola diurna: superficie blanca, acentos oscurecidos para AA',
    // Paleta alineada al prototipo (auditoría FASE 4): #f8fafc de base con
    // tarjeta blanca pura y primario #0779b8.
    preview: { bg: '#f8fafc', primary: '#0779b8', secondary: '#7c3aed' },
    bg: '#f8fafc',
    bgDeep: '#f8fafc',
    surfaceDeep: '#f8fafc',
    bgCard: '#ffffff',
    bgHover: '#f1f5f9',
    border: 'rgba(9,12,20,0.22)',
    borderDim: 'rgba(9,12,20,0.12)',
    borderHov: 'rgba(7,121,184,0.35)',
    primary: '#0779b8',
    primaryDim: '#0284c7',
    primaryDeep: '#075985',
    primaryGlow: 'rgba(7,121,184,0.18)',
    secondary: '#7c3aed',
    secondaryDim: '#be185d',
    success: '#047857',
    warning: '#b45309',
    danger: '#dc2626',
    textPrimary: '#0b0d11',
    textSecHi: '#23262d',
    textSec: '#363b43',
    textAudio: '#6d28d9',
    textMutedHi: '#4b5563',
    textMuted: '#5a6270',
    textGhost: '#6b7280',
    textVGhost: '#6a7080',
    textVGhostLo: '#9298a3',
    scanline: 'rgba(9,12,20,0.015)',
    gridLine: 'rgba(9,12,20,0.06)',
  },
]

export const DEFAULT_THEME_ID = 'core-obsidian'

export const findThemeById = (id: string): AppTheme => {
  return APP_THEMES.find((theme) => theme.id === id) ?? APP_THEMES[0]
}
