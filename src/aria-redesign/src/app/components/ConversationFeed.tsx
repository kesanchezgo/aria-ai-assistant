import { AnimatePresence, motion } from 'motion/react'
import type { RefObject } from 'react'
import CognitiveCore, { type CognitiveCoreState } from './CognitiveCore'
import MessageStreamItem, { type StreamMessage } from './MessageStreamItem'
import { useTheme } from '../ThemeContext'

interface ConversationFeedProps {
  messages: StreamMessage[]
  thinking?: boolean
  listening?: boolean
  speaking?: boolean
  amplitude?: number
  operatorLabel?: string
  copiedId: number | null
  speakingMessageId: number | null
  onCopy: (id: number, content: string) => void
  onSpeak: (id: number, content: string) => void
  onStopSpeak: () => void
  endRef?: RefObject<HTMLDivElement | null>
}

const stateForFeed = ({ thinking, listening, speaking }: Pick<ConversationFeedProps, 'thinking' | 'listening' | 'speaking'>): CognitiveCoreState => {
  if (listening) return 'listening'
  if (speaking) return 'speaking'
  if (thinking) return 'thinking'
  return 'idle'
}

export default function ConversationFeed({
  messages,
  thinking = false,
  listening = false,
  speaking = false,
  amplitude = 0,
  operatorLabel = 'owner',
  copiedId,
  speakingMessageId,
  onCopy,
  onSpeak,
  onStopSpeak,
  endRef,
}: ConversationFeedProps) {
  const { theme } = useTheme()
  const coreState = stateForFeed({ thinking, listening, speaking })

  return (
    <div className="aria-soft-scrollbar relative z-10 h-full overflow-y-auto">
      <div className="mx-auto min-h-full w-full max-w-3xl px-5 pb-6 pt-2 sm:px-8">
        <AnimatePresence mode="popLayout" initial={false}>
          {messages.length === 0 ? (
            <motion.div
              key="empty-feed"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="flex min-h-[60vh] flex-col items-center justify-center text-center"
            >
              <CognitiveCore state={coreState} amplitude={amplitude} size={92} accent={theme.primary} />
              <p className="mt-5 mono text-[10px] tracking-[0.22em]" style={{ color: theme.textGhost }}>
                CORE {thinking ? 'PROCESSING' : listening ? 'LISTENING' : 'READY'}
              </p>
              <p className="mt-2 max-w-xs text-[12px] leading-5" style={{ color: theme.textVGhost }}>
                La consola está lista. Escribe una directriz o inicia la escucha para abrir el stream cognitivo.
              </p>
            </motion.div>
          ) : (
            <div>
              {messages.map((message) => (
                <MessageStreamItem
                  key={message.id}
                  message={message}
                  operatorLabel={operatorLabel}
                  copied={copiedId === message.id}
                  speaking={speakingMessageId === message.id}
                  onCopy={onCopy}
                  onSpeak={onSpeak}
                  onStopSpeak={onStopSpeak}
                />
              ))}
              <AnimatePresence initial={false}>
                {thinking ? (
                  <motion.div
                    key="thinking-indicator"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="flex items-center gap-3 border-b py-5"
                    style={{ borderColor: 'rgba(255,255,255,0.04)', color: theme.textGhost }}
                  >
                    <CognitiveCore state="thinking" size={28} accent={theme.primary} />
                    <span className="mono text-[10px] tracking-[0.16em]">ASSEMBLING CONTEXT · PROCESSING</span>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          )}
        </AnimatePresence>
        <div ref={endRef} />
      </div>
    </div>
  )
}
