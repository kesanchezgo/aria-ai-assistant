import { useState } from 'react'
import { Check, ChevronDown, Copy, Volume2, Square } from 'lucide-react'
import { motion } from 'motion/react'
import { useTheme } from '../ThemeContext'

export type ConversationMessageRole = 'audio' | 'ai'

export interface MemoryFootprint {
  l2Count?: number
  l1Active?: boolean
  trustScore?: number | string
  references?: string[]
}

export interface StreamMessage {
  id: number
  role: ConversationMessageRole
  content: string
  time: string
  footprint?: MemoryFootprint
}

interface MessageStreamItemProps {
  message: StreamMessage
  operatorLabel: string
  copied: boolean
  speaking: boolean
  onCopy: (id: number, content: string) => void
  onSpeak: (id: number, content: string) => void
  onStopSpeak: () => void
}

type MarkdownBlock =
  | { kind: 'text'; lines: string[] }
  | { kind: 'code'; language: string; value: string }

const parseMarkdownBlocks = (content: string): MarkdownBlock[] => {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let textLines: string[] = []
  let codeLines: string[] = []
  let codeLanguage = ''
  let insideCode = false

  const flushText = () => {
    if (textLines.length > 0) {
      blocks.push({ kind: 'text', lines: textLines })
      textLines = []
    }
  }

  for (const line of lines) {
    const fence = line.match(/^\s*```\s*([\w+#.-]*)\s*$/)
    if (fence) {
      if (insideCode) {
        blocks.push({ kind: 'code', language: codeLanguage, value: codeLines.join('\n') })
        codeLines = []
        codeLanguage = ''
        insideCode = false
      } else {
        flushText()
        codeLanguage = fence[1] || 'text'
        insideCode = true
      }
      continue
    }

    if (insideCode) {
      codeLines.push(line)
    } else {
      textLines.push(line)
    }
  }

  if (insideCode) {
    textLines.push(`\`\`\`${codeLanguage}`)
    textLines.push(...codeLines)
  }
  flushText()
  return blocks
}

const copyText = async (value: string) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // El fallback cubre Electron y navegadores sin permiso de clipboard.
  }

  try {
    const textarea = document.createElement('textarea')
    textarea.value = value
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand('copy')
    textarea.remove()
    return copied
  } catch {
    return false
  }
}

const renderInline = (value: string, primary: string) => {
  const segments = value.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).filter(Boolean)
  return segments.map((segment, index) => {
    if (segment.startsWith('**') && segment.endsWith('**')) {
      return <strong key={`strong-${index}`} style={{ color: primary }}>{segment.slice(2, -2)}</strong>
    }

    if (segment.startsWith('`') && segment.endsWith('`')) {
      return (
        <code key={`inline-code-${index}`} className="mono rounded px-1 py-0.5 text-[12px]" style={{ backgroundColor: `${primary}12`, color: primary }}>
          {segment.slice(1, -1)}
        </code>
      )
    }

    if (segment.startsWith('*') && segment.endsWith('*')) {
      return <em key={`em-${index}`}>{segment.slice(1, -1)}</em>
    }

    return <span key={`text-${index}`}>{segment}</span>
  })
}

const operatorDisplayLabel = (operator: string) => {
  if (operator === 'mateo') return 'family: Mateo'
  return operator || 'owner'
}

const languageLabel = (language: string) => {
  const normalized = language.toLowerCase()
  if (normalized === 'typescript' || normalized === 'tsx') return 'TS'
  if (normalized === 'javascript' || normalized === 'jsx') return 'JS'
  if (normalized === 'java') return 'JAVA'
  if (normalized === 'bash' || normalized === 'shell' || normalized === 'sh') return 'BASH'
  if (normalized === 'python' || normalized === 'py') return 'PY'
  if (normalized === 'json') return 'JSON'
  return normalized ? normalized.toUpperCase() : 'TEXT'
}

function MarkdownContent({ content, primary }: { content: string; primary: string }) {
  const [copiedCode, setCopiedCode] = useState<number | null>(null)
  const blocks = parseMarkdownBlocks(content)

  const copyCode = async (index: number, value: string) => {
    const copied = await copyText(value)
    if (!copied) return
    setCopiedCode(index)
    window.setTimeout(() => setCopiedCode((current) => current === index ? null : current), 1100)
  }

  return (
    <div className="space-y-3">
      {blocks.map((block, blockIndex) => {
        if (block.kind === 'code') {
          const lines = block.value.split('\n')
          return (
            <div key={`code-block-${blockIndex}`} className="overflow-hidden rounded-md border" style={{ backgroundColor: '#0D0E12', borderColor: 'rgba(255,255,255,0.06)' }}>
              <div className="flex items-center justify-between border-b px-3 py-1.5" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                <span className="mono text-[10px] font-semibold tracking-[0.16em]" style={{ color: primary }}>{languageLabel(block.language)}</span>
                <button
                  type="button"
                  onClick={() => void copyCode(blockIndex, block.value)}
                  className="flex items-center gap-1 rounded border px-1.5 py-1 mono text-[9px] tracking-[0.08em]"
                  style={{ borderColor: `${primary}24`, color: copiedCode === blockIndex ? 'var(--aria-success)' : 'var(--aria-text-muted)' }}
                  aria-label="Copiar bloque de código"
                >
                  {copiedCode === blockIndex ? <Check size={10} /> : <Copy size={10} />}
                  {copiedCode === blockIndex ? 'COPIED' : 'COPY'}
                </button>
              </div>
              <pre className="overflow-x-auto py-2 text-[12px] leading-5" style={{ color: '#D7E3F4' }}>
                {lines.map((line, lineIndex) => (
                  <code key={`line-${lineIndex}`} className="flex min-w-max px-3">
                    <span className="mr-4 inline-block w-5 select-none text-right text-zinc-700" aria-hidden="true">{lineIndex + 1}</span>
                    <span>{line || ' '}</span>
                  </code>
                ))}
              </pre>
            </div>
          )
        }

        return (
          <div key={`text-block-${blockIndex}`} className="space-y-2">
            {block.lines.map((line, lineIndex) => {
              if (!line.trim()) return <div key={`blank-${lineIndex}`} className="h-1" aria-hidden="true" />
              const heading = line.match(/^\s*(#{1,6})\s+(.+)$/)
              const unordered = line.match(/^\s*[-*]\s+(.+)$/)
              const ordered = line.match(/^\s*(\d+)\.\s+(.+)$/)
              const quote = line.match(/^\s*>\s?(.*)$/)

              if (heading) {
                return <h3 key={`heading-${lineIndex}`} className="font-semibold tracking-tight" style={{ color: primary }}>{renderInline(heading[2], primary)}</h3>
              }
              if (unordered) {
                return <p key={`unordered-${lineIndex}`} className="pl-4 before:mr-2 before:text-sky-400 before:content-['•']">{renderInline(unordered[1], primary)}</p>
              }
              if (ordered) {
                return <p key={`ordered-${lineIndex}`} className="pl-4"><span className="mono mr-2 text-[11px]" style={{ color: primary }}>{ordered[1]}.</span>{renderInline(ordered[2], primary)}</p>
              }
              if (quote) {
                return <p key={`quote-${lineIndex}`} className="border-l pl-3 italic text-zinc-400" style={{ borderColor: `${primary}44` }}>{renderInline(quote[1], primary)}</p>
              }
              return <p key={`paragraph-${lineIndex}`}>{renderInline(line, primary)}</p>
            })}
          </div>
        )
      })}
    </div>
  )
}

export default function MessageStreamItem({
  message,
  operatorLabel,
  copied,
  speaking,
  onCopy,
  onSpeak,
  onStopSpeak,
}: MessageStreamItemProps) {
  const { theme } = useTheme()
  const isAi = message.role === 'ai'
  const l2Label = typeof message.footprint?.l2Count === 'number' ? String(message.footprint.l2Count) : 'no reportado'
  const l1Label = message.footprint?.l1Active === false ? 'inactivo' : 'activo'
  const references = message.footprint?.references ?? []
  const displayOperator = operatorDisplayLabel(operatorLabel)
  const trustLabel = message.footprint?.trustScore ?? displayOperator

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      className="group border-b py-6 last:border-b-0"
      style={{ borderColor: 'rgba(255,255,255,0.04)' }}
    >
      <div className="mb-3 flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: isAi ? theme.primary : theme.secondary, boxShadow: `0 0 8px ${isAi ? theme.primary : theme.secondary}80` }} />
        <span className="mono text-[10px] font-semibold tracking-[0.16em]" style={{ color: isAi ? theme.primary : theme.textMuted }}>
          {isAi ? 'KIVA' : `[OPERATOR: ${displayOperator}]`}
        </span>
        <span className="mono ml-auto text-[10px]" style={{ color: theme.textGhost }}>{message.time}</span>
      </div>

      {isAi ? (
        <details className="group/footprint mb-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[10px] outline-none" style={{ color: theme.textGhost }}>
            <ChevronDown size={11} className="transition-transform group-open/footprint:rotate-180" />
            <span>[● L2: {l2Label} · L1: {l1Label} · Trust: {trustLabel}]</span>
          </summary>
          <div className="mt-2 border-l pl-4 mono text-[11px] leading-5" style={{ borderColor: `${theme.primary}22`, color: theme.textGhost }}>
            <div>contexto: {l2Label === 'no reportado' ? 'metadata no reportada por el proveedor' : 'contexto ensamblado'}</div>
            <div>task_context: {l1Label}</div>
            {references.length > 0 ? references.map((reference) => <div key={reference}>ref: {reference}</div>) : <div>refs: no reportadas</div>}
          </div>
        </details>
      ) : null}

      <div className={isAi ? 'text-[15px] leading-relaxed text-zinc-100' : 'text-[14px] leading-relaxed text-zinc-400'}>
        {isAi ? <MarkdownContent content={message.content} primary={theme.primary} /> : <p className="whitespace-pre-wrap break-words">{message.content}</p>}
      </div>

      <div className="mt-4 flex min-h-5 items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        {isAi ? (
          <button
            type="button"
            onClick={() => (speaking ? onStopSpeak() : onSpeak(message.id, message.content))}
            className="flex h-6 items-center gap-1 rounded border px-2 mono text-[9px]"
            style={{ borderColor: `${theme.primary}22`, color: speaking ? theme.warning : theme.textGhost }}
            aria-label={speaking ? 'Detener voz' : 'Reproducir voz'}
          >
            {speaking ? <Square size={10} /> : <Volume2 size={10} />}
            {speaking ? 'STOP' : 'VOICE'}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onCopy(message.id, message.content)}
          className="flex h-6 items-center gap-1 rounded border px-2 mono text-[9px]"
          style={{ borderColor: 'rgba(255,255,255,0.08)', color: copied ? theme.success : theme.textGhost }}
          aria-label="Copiar mensaje"
        >
          {copied ? <Check size={10} /> : <Copy size={10} />}
          {copied ? 'COPIED' : 'COPY'}
        </button>
      </div>
    </motion.article>
  )
}
