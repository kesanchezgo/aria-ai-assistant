/**
 * Body/response shaping for the OpenAiCompatible chat provider.
 * Two wire shapes are supported:
 *  - "responses"       : { instructions, input[] }           (OpenCode Zen)
 *  - "chat/completions": { messages[] }                       (opencode serve, most proxies)
 * Completions responses are normalized into the responses shape so the
 * renderer keeps a single extraction path.
 */

export interface ChatInputItem {
  role: string
  content: unknown
}

export interface ChatMessageWire {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export function isResponsesEndpoint(endpoint: string): boolean {
  return !/chat\/completions/i.test(endpoint)
}

function itemText(item: ChatInputItem): string {
  if (typeof item.content === 'string') return item.content
  if (Array.isArray(item.content)) {
    return item.content
      .map((part) => {
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

export function toChatMessages(instructions: string | undefined, input: ChatInputItem[]): ChatMessageWire[] {
  const messages: ChatMessageWire[] = []
  if (instructions && instructions.trim().length > 0) {
    messages.push({ role: 'system', content: instructions })
  }
  for (const item of input) {
    if (item.role !== 'user' && item.role !== 'assistant') continue
    // contenido multimodal (con imágenes) pasa intacto; texto se aplana
    const hasImage = Array.isArray(item.content) && item.content.some((p) => typeof p === 'object' && p !== null && 'image_url' in p)
    if (hasImage) {
      messages.push({ role: item.role, content: item.content as string })
    } else {
      messages.push({ role: item.role, content: itemText(item) })
    }
  }
  return messages
}

export interface ChatRequestShapes {
  body: Record<string, unknown>
}

export function buildChatRequestBody(
  model: string,
  endpoint: string,
  instructions: string | undefined,
  input: ChatInputItem[],
): ChatRequestShapes {
  if (isResponsesEndpoint(endpoint)) {
    return { body: { model, instructions: instructions || undefined, input, stream: false } }
  }
  return { body: { model, messages: toChatMessages(instructions, input), stream: false } }
}

export function normalizeChatResponseData(endpoint: string, data: Record<string, unknown>): Record<string, unknown> {
  if (isResponsesEndpoint(endpoint)) return data
  const choices = Array.isArray(data['choices']) ? (data['choices'] as unknown[]) : []
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown; delta?: { content?: unknown } } | undefined
  const rawContent = first?.message?.content ?? first?.text ?? first?.delta?.content ?? ''
  const content = Array.isArray(rawContent)
    ? (rawContent as Array<{ text?: unknown; content?: unknown }>)
        .map((part) => {
          if (typeof part === 'string') return part
          if (part && typeof part === 'object') {
            if (typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text
            if (typeof (part as { content?: unknown }).content === 'string') return (part as { content: string }).content
          }
          return ''
        })
        .filter(Boolean)
        .join('\n')
    : typeof rawContent === 'string'
      ? rawContent
      : ''
  return {
    ...data,
    output_text: content,
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: content }] }],
  }
}
