import { useState } from 'react'
import type { FocusId } from '../../lib/promptPolicy'
import { FOCUS_REASON, LENS_META } from '../lensMeta'
import { CodeBlock } from './CodeBlock'
import { useTheme } from '../ThemeContext'

export type ConversationMessageRole = 'audio' | 'ai'

export interface MemoryFootprint {
  l2Count?: number
  l1Active?: boolean
  trustScore?: number | string
  references?: string[]
  /** latencia real de la respuesta que aterrizó, en segundos */
  latencySeconds?: number
}

/** Declaración de enfoque por turno — cómo KIVA abordó esta respuesta. */
export interface TurnFocus {
  modeId: Exclude<FocusId, 'auto'>
  auto: boolean
  shifted?: boolean
}

export interface StreamMessage {
  id: number
  role: ConversationMessageRole
  content: string
  time: string
  footprint?: MemoryFootprint
  focus?: TurnFocus
}

/**
 * Live micro-seal above each KIVA reply — the twin visibly declares how it
 * approached this turn. In AUTO it reasons freely and self-selects the register;
 * a shift announces itself. KIVA decides, the human doesn't drive a mode selector.
 */
function FocusSeal({ focus }: { focus: TurnFocus }) {
  const mode = LENS_META[focus.modeId] ?? LENS_META.general
  const free = focus.auto && focus.modeId === 'general'

  // Free reasoning reads as titanium/sky; a specialized register wears its accent.
  const color = free ? '#38bdf8' : mode.accent
  const label = !focus.auto
    ? `lente fija · ${mode.label}`
    : free
      ? 'razonando libre'
      : focus.shifted
        ? `reenfoqué · ${mode.label}`
        : `foco · ${mode.label}`

  // KIVA thinks out loud when it self-selects a register (AUTO) — most vividly
  // the moment it re-focuses. A pinned lens is the human's choice, so no rationale.
  const reason = focus.auto && (focus.shifted || free) ? FOCUS_REASON[focus.modeId] : null

  return (
    <div className="animate-seal mb-2.5">
      <div className="flex items-center gap-2">
        <span className="animate-spark" style={{ color }}>
          {/* four-point spark — the moment KIVA commits to a register */}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.7 6.3L20 11l-6.3 1.7L12 21l-1.7-8.3L4 11l6.3-1.7L12 3Z" />
          </svg>
        </span>
        <span className="font-mono text-[10px] tracking-[0.22em] uppercase" style={{ color }}>
          {label}
        </span>
        <span className="h-px flex-1 max-w-[64px]" style={{ background: `linear-gradient(90deg, color-mix(in srgb, ${color} 33%, transparent), transparent)` }} />
      </div>
      {reason && (
        <div className="mt-1.5 flex items-start gap-2 pl-[4px]">
          <span className="mt-[6px] h-2.5 w-px shrink-0" style={{ backgroundColor: color, opacity: 0.45 }} />
          <span className="font-mono text-[10px] leading-relaxed tracking-[0.02em] text-ink-400 italic">
            {reason}
          </span>
        </div>
      )}
    </div>
  )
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

const renderInline = (value: string, primary: string) => {
  const segments = value.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).filter(Boolean)
  return segments.map((segment, index) => {
    if (segment.startsWith('**') && segment.endsWith('**')) {
      return <strong key={`strong-${index}`} style={{ color: primary }}>{segment.slice(2, -2)}</strong>
    }

    if (segment.startsWith('`') && segment.endsWith('`')) {
      return (
        <code key={`inline-code-${index}`} className="font-mono rounded px-1 py-0.5 text-[12px]" style={{ backgroundColor: `color-mix(in srgb, ${primary} 7%, transparent)`, color: primary }}>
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

/** Párrafos como el mock: líneas contiguas forman un párrafo, una línea vacía
    lo separa — ritmo natural en vez de un <p> por salto de línea. */
function TextSegments({ lines, primary }: { lines: string[]; primary: string }) {
  const renderLine = (line: string, lineKey: string) => {
    const heading = line.match(/^\s*(#{1,6})\s+(.+)$/)
    const unordered = line.match(/^\s*[-*]\s+(.+)$/)
    const ordered = line.match(/^\s*(\d+)\.\s+(.+)$/)
    const quote = line.match(/^\s*>\s?(.*)$/)

    if (heading) {
      return <h3 key={lineKey} className="font-semibold tracking-tight" style={{ color: primary }}>{renderInline(heading[2], primary)}</h3>
    }
    if (unordered) {
      return <p key={lineKey} className="pl-4 text-[15.5px] leading-[1.72] tracking-[-0.006em] text-pretty text-ink-100 before:mr-2 before:text-sky-core before:content-['•']">{renderInline(unordered[1], primary)}</p>
    }
    if (ordered) {
      return <p key={lineKey} className="pl-4 text-[15.5px] leading-[1.72] tracking-[-0.006em] text-pretty text-ink-100"><span className="font-mono mr-2 text-[11px]" style={{ color: primary }}>{ordered[1]}.</span>{renderInline(ordered[2], primary)}</p>
    }
    if (quote) {
      return (
        <blockquote key={lineKey} className="border-l-2 border-sky-core/40 pl-4 text-[15px] leading-[1.7] tracking-[-0.004em] text-pretty text-ink-400 italic">
          {renderInline(quote[1], primary)}
        </blockquote>
      )
    }
    return <p key={lineKey} className="text-[15.5px] leading-[1.72] tracking-[-0.006em] text-pretty text-ink-100">{renderInline(line, primary)}</p>
  }

  // Agrupa líneas contiguas sin estructura markdown en un solo párrafo.
  const groups: Array<{ lines: string[]; plain: boolean }> = []
  let current: string[] = []
  let currentPlain = true
  const flush = () => {
    if (current.length > 0) groups.push({ lines: current, plain: currentPlain })
    current = []
    currentPlain = true
  }
  for (const line of lines) {
    if (!line.trim()) {
      flush()
      continue
    }
    const structured = /^\s*(#{1,6}\s|[-*]\s|\d+\.\s|>\s?)/.test(line)
    if (structured) {
      flush()
      groups.push({ lines: [line], plain: false })
      continue
    }
    current.push(line)
  }
  flush()

  return (
    <>
      {groups.map((group, groupIndex) =>
        group.plain && group.lines.length > 1 ? (
          <p key={`g-${groupIndex}`} className="text-[15.5px] leading-[1.72] tracking-[-0.006em] text-pretty text-ink-100">
            {renderInline(group.lines.join(' '), primary)}
          </p>
        ) : (
          group.lines.map((line, i) => renderLine(line, `g-${groupIndex}-${i}`))
        ),
      )}
    </>
  )
}

function Body({ content, primary }: { content: string; primary: string }) {
  const blocks = parseMarkdownBlocks(content)
  return (
    <div className="space-y-3">
      {blocks.map((block, index) =>
        block.kind === 'code' ? (
          <CodeBlock key={`block-${index}`} lang={languageLabel(block.language)} value={block.value} />
        ) : (
          <TextSegments key={`block-${index}`} lines={block.lines} primary={primary} />
        ),
      )}
    </div>
  )
}

function CognitiveInspector({
  l2Count,
  l1Active,
  trustScore,
  references,
  latencySeconds,
}: {
  l2Count?: number
  l1Active?: boolean
  trustScore?: number | string
  references?: string[]
  latencySeconds?: number
}) {
  const [open, setOpen] = useState(false)
  const trust = typeof trustScore === 'number' ? trustScore.toFixed(1) : typeof trustScore === 'string' && trustScore ? trustScore : '—'
  const latency = typeof latencySeconds === 'number' && Number.isFinite(latencySeconds) ? `${latencySeconds.toFixed(1)}s` : '—'

  return (
    <div className="mb-3">
      <button
        onClick={() => setOpen((v) => !v)}
        className="group flex items-center gap-2 rounded-md border border-hairline bg-surface/60 px-2.5 py-1 font-mono text-[11px] tracking-[0.08em] backdrop-blur-xl transition-colors hover:border-hairline-strong"
      >
        <span
          className="size-1.5 rounded-full bg-sky-core"
          style={{ boxShadow: '0 0 6px var(--color-sky-core)' }}
        />
        <span className="text-sky-core">L2: {typeof l2Count === 'number' ? l2Count : 0}</span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">Trust: {trust}</span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">Latency: {latency}</span>
        <span className="text-ink-600 transition-transform group-hover:text-ink-400">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="animate-rise mt-1.5 ml-2 space-y-1 border-l border-hairline pl-3">
          <div className="font-mono text-[11px] leading-relaxed">
            <span className="text-emerald-ok">◇ task_context</span>
            <span className="ml-2 text-ink-600">{l1Active === false ? 'L1 inactivo' : 'L1 activo'}</span>
          </div>
          {(references ?? []).map((reference) => (
            <div key={reference} className="font-mono text-[11px] leading-relaxed">
              <span className="text-emerald-ok">◇ referencia</span>
              <span className="ml-2 text-ink-600">{reference}</span>
            </div>
          ))}
          {(references ?? []).length === 0 ? (
            <div className="font-mono text-[11px] leading-relaxed text-ink-600">sin referencias reportadas esta sesión</div>
          ) : null}
        </div>
      )}
    </div>
  )
}

const operatorDisplayLabel = (operator: string) => {
  if (operator === 'mateo') return 'family: Mateo'
  return operator || 'owner'
}

interface MessageStreamItemProps {
  message: StreamMessage
  operatorLabel: string
  /** retardo de entrada para el stagger del primer pintado */
  entranceDelay?: string
}

export default function MessageStreamItem({
  message,
  operatorLabel,
  entranceDelay = '0ms',
}: MessageStreamItemProps) {
  const { theme } = useTheme()
  const isAi = message.role === 'ai'
  const displayOperator = operatorDisplayLabel(operatorLabel)

  return (
    <article
      className="animate-rise border-b border-white/[0.04] py-6 last:border-b-0"
      style={{ animationDelay: entranceDelay }}
    >
      {isAi ? (
        <div>
          <div className="mb-2 flex items-center gap-2 font-mono text-[10.5px] tracking-[0.28em] text-sky-core/80 uppercase">
            <span aria-hidden>◇</span> KIVA
            <span className="h-px w-6 bg-gradient-to-r from-sky-core/40 to-transparent" />
          </div>
          {message.focus ? <FocusSeal focus={message.focus} /> : null}
          {message.footprint ? (
            <CognitiveInspector
              l2Count={message.footprint.l2Count}
              l1Active={message.footprint.l1Active}
              trustScore={message.footprint.trustScore}
              references={message.footprint.references}
              latencySeconds={message.footprint.latencySeconds}
            />
          ) : null}
          <Body content={message.content} primary={theme.primary} />
        </div>
      ) : (
        <div>
          <div className="mb-1.5 font-mono text-[10.5px] tracking-[0.18em] text-ink-600 uppercase">
            ❯ [{displayOperator}]
          </div>
          <div className="text-[14.5px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-400">
            <p className="whitespace-pre-wrap break-words">{message.content}</p>
          </div>
        </div>
      )}
    </article>
  )
}
