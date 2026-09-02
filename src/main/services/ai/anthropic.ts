/**
 * Anthropic Messages API.
 *
 * Differences that matter: the system prompt is a top-level field rather than
 * a message, `max_tokens` is mandatory, tools use `input_schema`, and the
 * reply is a block array of `text` / `tool_use` rather than one string.
 */
import type {
  AiCompletionResponse,
  AiMessage,
  AiModelInfo,
  AiToolCall
} from '@shared/types'
import {
  AiError,
  DEFAULT_BASE_URLS,
  asArray,
  asNumber,
  asRecord,
  asString,
  contentParts,
  httpJson,
  missingKeyError,
  plainText,
  trimBase,
  type Provider,
  type ProviderKey
} from './providers'

const ANTHROPIC_VERSION = '2023-06-01'
const DEFAULT_MAX_TOKENS = 4096

type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string }

interface WireMessage {
  role: 'user' | 'assistant'
  content: Block[]
}

interface WireResponse {
  model?: string
  content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>
  usage?: { input_tokens?: number; output_tokens?: number }
  stop_reason?: string
}

interface WireModelList {
  data?: Array<{ id?: string; display_name?: string }>
}

const headersFor = (key: string): Record<string, string> => ({
  'x-api-key': key,
  'anthropic-version': ANTHROPIC_VERSION
})

/** Anthropic images accept a narrow set of media types. */
const mediaType = (mime: string): string =>
  /^image\/(jpeg|png|gif|webp)$/.test(mime) ? mime : 'image/png'

export interface AnthropicPayload {
  system: string
  messages: WireMessage[]
}

export const toAnthropicMessages = (messages: AiMessage[]): AnthropicPayload => {
  const systemParts: string[] = []
  const out: WireMessage[] = []

  // Consecutive tool results must land in a single user turn.
  const pushUser = (blocks: Block[]): void => {
    if (!blocks.length) return
    const last = out[out.length - 1]
    if (last && last.role === 'user') last.content.push(...blocks)
    else out.push({ role: 'user', content: blocks })
  }

  for (const message of messages) {
    if (message.role === 'system') {
      const text = plainText(message.content).trim()
      if (text) systemParts.push(text)
      continue
    }
    if (message.role === 'tool') {
      pushUser([
        {
          type: 'tool_result',
          tool_use_id: message.toolCallId ?? message.name ?? 'call_0',
          content: message.content || '{}'
        }
      ])
      continue
    }
    if (message.role === 'assistant') {
      const blocks: Block[] = []
      const text = plainText(message.content).trim()
      if (text) blocks.push({ type: 'text', text })
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args ?? {} })
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks })
      continue
    }
    pushUser(
      contentParts(message.content).map((part) =>
        part.type === 'text'
          ? { type: 'text', text: part.text }
          : {
              type: 'image',
              source: { type: 'base64', media_type: mediaType(part.mime), data: part.data }
            }
      )
    )
  }

  // The conversation must open on a user turn.
  while (out.length && out[0].role === 'assistant') out.shift()
  return { system: systemParts.join('\n\n'), messages: out }
}

const readReply = (res: WireResponse): { text: string; toolCalls: AiToolCall[] } => {
  const texts: string[] = []
  const toolCalls: AiToolCall[] = []
  asArray(res.content).forEach((entry, index) => {
    const block = asRecord(entry)
    if (!block) return
    if (block.type === 'text') {
      const text = asString(block.text)
      if (text) texts.push(text)
      return
    }
    if (block.type === 'tool_use') {
      const name = asString(block.name)
      if (!name) return
      toolCalls.push({
        id: asString(block.id) || `call_${index}`,
        name,
        args: asRecord(block.input) ?? {}
      })
    }
  })
  return { text: texts.join('\n').trim(), toolCalls }
}

export const anthropicProvider: Provider = {
  id: 'anthropic',
  name: 'Anthropic',

  listModels: async (key, baseUrl) => {
    if (!key) throw missingKeyError('anthropic')
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.anthropic)
    const res = await httpJson<WireModelList>({
      provider: 'anthropic',
      url: `${base}/models?limit=100`,
      headers: headersFor(key),
      timeoutMs: 20_000
    })
    const models: AiModelInfo[] = []
    for (const entry of asArray(res.data)) {
      const record = asRecord(entry)
      const id = asString(record?.id)
      if (!id) continue
      models.push({
        id,
        name: asString(record?.display_name) || id,
        // Every Claude model from 3 onwards reads images.
        vision: /claude-(3|4|5|sonnet|opus|haiku)/i.test(id),
        embedding: false,
        contextWindow: 200_000
      })
    }
    return models
  },

  complete: async (req, key, baseUrl, signal): Promise<AiCompletionResponse> => {
    if (!key) throw missingKeyError('anthropic')
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.anthropic)
    const payload = toAnthropicMessages(req.messages)
    if (!payload.messages.length) {
      throw new AiError('anthropic', 'Anthropic needs at least one user message.')
    }

    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: payload.messages
    }
    if (payload.system) body.system = payload.system
    if (typeof req.temperature === 'number') body.temperature = req.temperature
    if (req.tools?.length) {
      body.tools = req.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters
      }))
    }

    const res = await httpJson<WireResponse>({
      provider: 'anthropic',
      url: `${base}/messages`,
      method: 'POST',
      headers: headersFor(key),
      body,
      signal
    })

    const reply = readReply(res)
    return {
      text: reply.text,
      toolCalls: reply.toolCalls,
      usage: res.usage
        ? { input: asNumber(res.usage.input_tokens) ?? 0, output: asNumber(res.usage.output_tokens) ?? 0 }
        : undefined,
      model: res.model ?? req.model,
      provider: 'anthropic'
    }
  }
}
