import { useEffect, useRef, type KeyboardEvent } from 'react'
import { AudioLines, Command, LoaderCircle, Mic, Send, UserRound } from 'lucide-react'
import { motion } from 'motion/react'
import { useTheme } from '../ThemeContext'

interface TacticalOmnibarProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  disabled?: boolean
  processing?: boolean
  listening?: boolean
  amplitude?: number
  operatorLabel?: string
  onOperatorChange?: (operator: string) => void
  placeholder?: string
}

const OPERATORS = [
  { value: 'owner', label: 'owner' },
  { value: 'mateo', label: 'family: Mateo' },
  { value: 'stranger', label: 'stranger' },
]

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export default function TacticalOmnibar({
  value,
  onChange,
  onSubmit,
  onKeyDown,
  disabled = false,
  processing = false,
  listening = false,
  amplitude = 0,
  operatorLabel = 'owner',
  onOperatorChange,
  placeholder = 'Escribe una directriz para KIVA...',
}: TacticalOmnibarProps) {
  const { theme } = useTheme()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const level = clamp(amplitude, 0, 1)
  const canSubmit = value.trim().length > 0 && !disabled && !processing
  const operatorOptions = OPERATORS.some((operator) => operator.value === operatorLabel)
    ? OPERATORS
    : [...OPERATORS, { value: operatorLabel, label: operatorLabel }]

  useEffect(() => {
    const handleGlobalShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        textareaRef.current?.focus()
      }
    }

    window.addEventListener('keydown', handleGlobalShortcut)
    return () => window.removeEventListener('keydown', handleGlobalShortcut)
  }, [])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(136, Math.max(42, textarea.scrollHeight))}px`
  }, [value])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onKeyDown) {
      onKeyDown(event)
      return
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (canSubmit) onSubmit()
    }
  }

  return (
    <div
      className="mx-auto w-full max-w-3xl rounded-xl border px-3 py-2 shadow-2xl"
      style={{
        backgroundColor: 'rgba(9, 10, 12, 0.82)',
        borderColor: 'rgba(255,255,255,0.08)',
        boxShadow: `0 18px 50px rgba(0,0,0,0.32), 0 0 28px ${theme.primary}0d`,
        backdropFilter: 'blur(24px) saturate(1.25)',
      }}
    >
      <div className="flex items-start gap-2">
        <div
          className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
          style={{ borderColor: `${theme.primary}2e`, backgroundColor: `${theme.primary}0d`, color: theme.primary }}
          aria-hidden="true"
        >
          {listening ? <AudioLines size={14} /> : <Command size={14} />}
        </div>

        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled || processing}
          spellCheck={false}
          autoCorrect="off"
          className="min-h-[42px] flex-1 resize-none overflow-y-auto border-0 bg-transparent py-1.5 text-[13px] leading-6 outline-none placeholder:text-zinc-600 focus:border-0 focus:outline-none focus:ring-0"
          style={{ color: theme.textPrimary, caretColor: theme.primary }}
          placeholder={placeholder}
          aria-label="Directriz para KIVA"
        />

        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          onClick={onSubmit}
          disabled={!canSubmit}
          className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-opacity disabled:cursor-not-allowed disabled:opacity-35"
          style={{
            borderColor: canSubmit ? `${theme.primary}55` : 'rgba(255,255,255,0.07)',
            backgroundColor: canSubmit ? `${theme.primary}18` : 'rgba(255,255,255,0.03)',
            color: canSubmit ? theme.primary : theme.textGhost,
          }}
          aria-label={processing ? 'Procesando mensaje' : 'Enviar mensaje'}
        >
          {processing ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
        </motion.button>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2" style={{ borderColor: 'rgba(255,255,255,0.05)' }}>
        <label className="flex items-center gap-1.5" style={{ color: theme.textMuted }}>
          <UserRound size={11} style={{ color: theme.primary }} />
          <span className="mono text-[10px] uppercase tracking-[0.08em]">operator</span>
          <select
            value={operatorLabel}
            onChange={(event) => onOperatorChange?.(event.target.value)}
            className="mono max-w-[130px] bg-transparent text-[10px] outline-none"
            style={{ color: theme.textSec }}
            aria-label="Operador activo"
          >
            {operatorOptions.map((operator) => (
              <option key={operator.value} value={operator.value} style={{ backgroundColor: theme.bgDeep, color: theme.textPrimary }}>
                {operator.label}
              </option>
            ))}
          </select>
        </label>

        {listening ? (
          <span className="flex items-center gap-1.5" style={{ color: theme.success }} aria-label="Amplitud del micrófono">
            <Mic size={11} />
            <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
              {Array.from({ length: 12 }, (_, index) => {
                const wave = 0.25 + Math.abs(Math.sin(index * 1.7 + level * 8)) * 0.75
                const height = Math.max(2, Math.round(3 + wave * (4 + level * 8)))
                return (
                  <motion.span
                    key={`meter-${index}`}
                    className="w-[2px] rounded-full"
                    style={{ height, backgroundColor: theme.success }}
                    animate={{ opacity: [0.35, 1, 0.35] }}
                    transition={{ duration: 0.55 + index * 0.03, repeat: Number.POSITIVE_INFINITY, delay: index * 0.025 }}
                  />
                )
              })}
            </span>
            <span className="mono text-[9px]">LISTENING</span>
          </span>
        ) : (
          <span className="mono text-[9px]" style={{ color: theme.textGhost }}>
            ENTER enviar · SHIFT+ENTER nueva línea
          </span>
        )}

        <span className="ml-auto hidden items-center gap-1 sm:flex" style={{ color: theme.textGhost }}>
          <Command size={10} />
          <span className="mono text-[9px]">K</span>
          <span className="text-[9px]">enfocar</span>
        </span>
      </div>
    </div>
  )
}
