/**
 * Anthropic Messages API.
 *
 * Differences that matter: the system prompt is a top-level field rather than
 * a message, `max_tokens` is mandatory, tools use `input_schema`, and the
 * reply is a block array of `text` / `tool_use` rather than one string.
 */
import { tr } from '../../../shared/i18n'
import type {
  AiCompletionRequest,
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
/**
 * The least a model that thinks before it answers is given to answer in. Its
 * thinking is spent from the same allowance, and a caller's 600 or 4,096
 * could all go on thinking and come back with no answer at all. Only what is
 * written is paid for, so the higher ceiling costs nothing by itself.
 */
const THINKING_MAX_TOKENS = 16_000

/**
 * Models that refuse a temperature (Opus 4.7 onwards, every 5-series model,
 * Fable and Mythos), as a 400 on the whole request. The default Anthropic
 * model is one of them, so every AI feature failed on it.
 */
const FIXED_SAMPLING = /claude-(?:(?:opus|sonnet|haiku)-(?:4-[7-9]|[5-9])|fable|mythos)/i
/** Models that think before answering unless told otherwise: the 5-series, Fable and Mythos. */
const THINKS = /claude-(?:(?:opus|sonnet|haiku)-[5-9]|fable|mythos)/i

export const acceptsTemperature = (model: string): boolean => !FIXED_SAMPLING.test(model)
export const thinksByDefault = (model: string): boolean => THINKS.test(model)

type CacheControl = { cache_control?: { type: 'ephemeral' } }

type Block = (
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string }
) &
  CacheControl

interface WireMessage {
  role: 'user' | 'assistant'
  content: Block[]
}

type SystemBlock = { type: 'text'; text: string } & CacheControl

interface WireResponse {
  model?: string
  content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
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
  system: SystemBlock[]
  messages: WireMessage[]
}

/**
 * An assistant reply of this request's own turn, as Anthropic sent it.
 *
 * A model that thinks wants its thinking back, unchanged and where it was,
 * on the next round of a tool call; rebuilt from the text and the calls it
 * is not the reply it wrote. Only the fields Anthropic reads are kept, and
 * each call takes the id the app answered it under. Null when the reply
 * cannot be put back as it was, and it is rebuilt instead.
 */
const replayed = (message: AiMessage): Block[] | null => {
  const sent = message.verbatim
  if (sent?.provider !== 'anthropic' || !Array.isArray(sent.content)) return null
  const calls = message.toolCalls ?? []
  const blocks: Block[] = []
  let call = 0
  for (const entry of sent.content) {
    const block = asRecord(entry)
    if (block?.type === 'thinking') {
      blocks.push({ type: 'thinking', thinking: asString(block.thinking), signature: asString(block.signature) })
    } else if (block?.type === 'redacted_thinking') {
      blocks.push({ type: 'redacted_thinking', data: asString(block.data) })
    } else if (block?.type === 'text') {
      if (asString(block.text)) blocks.push({ type: 'text', text: asString(block.text) })
    } else if (block?.type === 'tool_use') {
      const answered = calls[call++]
      if (!answered) return null
      blocks.push({ type: 'tool_use', id: answered.id, name: answered.name, input: answered.args ?? {} })
    }
  }
  return call === calls.length && blocks.length ? blocks : null
}

export const toAnthropicMessages = (messages: AiMessage[]): AnthropicPayload => {
  const system: SystemBlock[] = []
  const out: WireMessage[] = []
  // Thinking goes back for this turn only: the request in progress, from the operator's last words on.
  const turnStart = messages.map((m) => m.role).lastIndexOf('user')

  // Consecutive tool results must land in a single user turn.
  const pushUser = (blocks: Block[]): void => {
    if (!blocks.length) return
    const last = out[out.length - 1]
    if (last && last.role === 'user') last.content.push(...blocks)
    else out.push({ role: 'user', content: blocks })
  }

  for (const [index, message] of messages.entries()) {
    if (message.role === 'system') {
      /*
       * The part every round of a conversation repeats is marked for the
       * cache, so the next round reads it back rather than having it all
       * processed again; what follows it (the app as it is now) is not.
       */
      const cut = Math.max(0, Math.min(message.content.length, message.stablePrefix ?? 0))
      const stable = plainText(message.content.slice(0, cut)).trim()
      const rest = plainText(message.content.slice(cut)).trim()
      if (stable) system.push({ type: 'text', text: stable, cache_control: { type: 'ephemeral' } })
      if (rest) system.push({ type: 'text', text: rest })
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
      // Earlier requests' thinking is dropped from the front, which a model that thinks allows.
      const asSent = index > turnStart ? replayed(message) : null
      const blocks: Block[] = asSent ?? []
      if (!asSent) {
        const text = plainText(message.content).trim()
        if (text) blocks.push({ type: 'text', text })
        for (const call of message.toolCalls ?? []) {
          blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args ?? {} })
        }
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
  return { system, messages: out }
}

/** The top-level system field: plain text, as it always was, unless part of it is marked for the cache. */
const systemField = (blocks: SystemBlock[]): string | SystemBlock[] | null => {
  if (!blocks.length) return null
  return blocks.some((b) => b.cache_control) ? blocks : blocks.map((b) => b.text).join('\n\n')
}

/**
 * A round of a tool-calling conversation is sent again next round with more
 * on the end, so the conversation so far is marked for the cache at its last
 * block. A thinking block cannot carry the mark; nor can an empty request.
 */
const markTail = (messages: WireMessage[]): void => {
  const last = messages[messages.length - 1]?.content.at(-1)
  if (last && last.type !== 'thinking' && last.type !== 'redacted_thinking') last.cache_control = { type: 'ephemeral' }
}

const readReply = (res: WireResponse): { text: string; toolCalls: AiToolCall[]; thought: boolean } => {
  const texts: string[] = []
  const toolCalls: AiToolCall[] = []
  let thought = false
  asArray(res.content).forEach((entry, index) => {
    const block = asRecord(entry)
    if (!block) return
    if (block.type === 'thinking' || block.type === 'redacted_thinking') {
      thought = true
      return
    }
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
  return { text: texts.join('\n').trim(), toolCalls, thought }
}

/** The Messages API body for a request; exported for its tests. */
export const anthropicBody = (req: AiCompletionRequest, payload = toAnthropicMessages(req.messages)): Record<string, unknown> => {
  const thinks = thinksByDefault(req.model)
  const asked = req.maxTokens ?? DEFAULT_MAX_TOKENS
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: thinks ? Math.max(asked, THINKING_MAX_TOKENS) : asked,
    messages: payload.messages
  }
  const system = systemField(payload.system)
  if (system) body.system = system
  if (typeof req.temperature === 'number' && acceptsTemperature(req.model)) body.temperature = req.temperature
  if (req.tools?.length) {
    body.tools = req.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters
    }))
    markTail(payload.messages)
  }
  return body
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
      throw new AiError('anthropic', tr('{provider} needs at least one user message.', { provider: 'Anthropic' }))
    }

    const res = await httpJson<WireResponse>({
      provider: 'anthropic',
      url: `${base}/messages`,
      method: 'POST',
      headers: headersFor(key),
      body: anthropicBody(req, payload),
      signal
    })

    const reply = readReply(res)
    // What was read from or written to the cache is input all the same.
    const input = (u: NonNullable<WireResponse['usage']>): number =>
      (asNumber(u.input_tokens) ?? 0) + (asNumber(u.cache_read_input_tokens) ?? 0) + (asNumber(u.cache_creation_input_tokens) ?? 0)
    return {
      text: reply.text,
      toolCalls: reply.toolCalls,
      usage: res.usage ? { input: input(res.usage), output: asNumber(res.usage.output_tokens) ?? 0 } : undefined,
      model: res.model ?? req.model,
      provider: 'anthropic',
      ...(reply.thought ? { verbatim: { provider: 'anthropic' as const, content: asArray(res.content) } } : {})
    }
  }
}
