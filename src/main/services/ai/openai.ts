/**
 * OpenAI chat-completions wire format.
 *
 * Groq and AutoSermon Cloud speak the same dialect, so the transport lives
 * here and those providers supply a different base URL, label and paths.
 */
import { tr } from '../../../shared/i18n'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiMessage,
  AiModelInfo,
  AiProviderId,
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
  guessEmbedding,
  guessVision,
  httpJson,
  looksChatCapable,
  missingKeyError,
  toFloat32,
  trimBase,
  type Provider,
  type ProviderKey
} from './providers'

export interface OpenAiCompatible {
  provider: AiProviderId
  baseUrl: string
  key: ProviderKey
  /** Chat endpoint relative to `baseUrl`. */
  chatPath?: string
  /** Model list endpoint, or null when the service has none. */
  modelsPath?: string | null
  embeddingsPath?: string
  embeddingModel?: string
  extraHeaders?: Record<string, string>
}

/* ------------------------------------------------------------ wire types */

interface WireToolCall {
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

type WireContent =
  | string
  | Array<{ type: string; text?: string; image_url?: { url: string } }>

interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: WireContent | null
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  tool_call_id?: string
  name?: string
}

export interface WireChatResponse {
  model?: string
  choices?: Array<{
    message?: { content?: string | null; tool_calls?: WireToolCall[] }
    finish_reason?: string
  }>
  usage?: { prompt_tokens?: number; completion_tokens?: number }
}

interface WireModelList {
  data?: Array<{ id?: string; context_window?: number; owned_by?: string; active?: boolean }>
}

interface WireEmbeddings {
  data?: Array<{ embedding?: number[] }>
}

/* -------------------------------------------------------- conversions */

const headersFor = (o: OpenAiCompatible): Record<string, string> => ({
  ...(o.key ? { authorization: `Bearer ${o.key}` } : {}),
  ...(o.extraHeaders ?? {})
})

/** Images ride along as `image_url` data URIs when a message carries them. */
const wireContent = (content: string): WireContent => {
  const parts = contentParts(content)
  if (parts.every((p) => p.type === 'text')) {
    return parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n')
  }
  return parts.map((part) =>
    part.type === 'text'
      ? { type: 'text', text: part.text }
      : { type: 'image_url', image_url: { url: `data:${part.mime};base64,${part.data}` } }
  )
}

export const toOpenAiMessages = (messages: AiMessage[]): WireMessage[] => {
  const out: WireMessage[] = []
  for (const message of messages) {
    if (message.role === 'tool') {
      out.push({
        role: 'tool',
        content: message.content || '{}',
        tool_call_id: message.toolCallId ?? message.name ?? 'call_0',
        ...(message.name ? { name: message.name } : {})
      })
      continue
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: message.content ? message.content : null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) }
        }))
      })
      continue
    }
    out.push({ role: message.role, content: wireContent(message.content) })
  }
  return out
}

const readToolCalls = (calls: WireToolCall[] | undefined): AiToolCall[] => {
  if (!calls?.length) return []
  const out: AiToolCall[] = []
  calls.forEach((call, index) => {
    const name = call.function?.name
    if (!name) return
    let args: Record<string, unknown> = {}
    const raw = call.function?.arguments
    if (raw && raw.trim()) {
      try {
        args = asRecord(JSON.parse(raw) as unknown) ?? {}
      } catch {
        // A malformed argument blob must not sink the whole turn.
        args = {}
      }
    }
    out.push({ id: call.id ?? `call_${index}`, name, args })
  })
  return out
}

/* ------------------------------------------------------------ requests */

/**
 * OpenAI's reasoning models: o1, o3, o4-mini, gpt-5 and what came after, but
 * not the -chat ones. They refuse `max_tokens` and any temperature of their
 * own choosing with a 400, so picking one in Settings broke every AI feature.
 */
export const isReasoningModel = (model: string): boolean =>
  /(?:^|[/:])(?:o\d|gpt-(?:[5-9]|\d{2,}))(?![\w.-]*-chat)/i.test(model)

/**
 * The least a reasoning model is given to answer in. Its thinking is spent
 * from the same allowance, and a caller's 600 or 4,096 could go on thinking
 * alone and come back empty. Only what is written is paid for.
 */
const REASONING_MAX_TOKENS = 16_000

/** The chat-completions body for a request, shared with AutoSermon Cloud. */
export const openaiBody = (req: AiCompletionRequest): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    model: req.model,
    messages: toOpenAiMessages(req.messages)
  }
  // Only OpenAI's own: Groq and Cloud speak the older dialect, and a server at another address may not know the newer.
  if (req.provider === 'openai' && isReasoningModel(req.model)) {
    if (req.maxTokens) body.max_completion_tokens = Math.max(req.maxTokens, REASONING_MAX_TOKENS)
  } else {
    if (typeof req.temperature === 'number') body.temperature = req.temperature
    if (req.maxTokens) body.max_tokens = req.maxTokens
  }
  if (req.tools?.length) {
    body.tools = req.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters }
    }))
    body.tool_choice = 'auto'
  }
  if (req.json) body.response_format = { type: 'json_object' }
  return body
}

/** Reads a chat-completions answer into the app's shape. */
export const fromOpenAi = (res: WireChatResponse, req: AiCompletionRequest): AiCompletionResponse => {
  const message = res.choices?.[0]?.message
  return {
    text: asString(message?.content ?? '').trim(),
    toolCalls: readToolCalls(message?.tool_calls),
    usage: res.usage
      ? { input: res.usage.prompt_tokens ?? 0, output: res.usage.completion_tokens ?? 0 }
      : undefined,
    model: res.model ?? req.model,
    provider: req.provider
  }
}

export const openaiComplete = async (
  o: OpenAiCompatible,
  req: AiCompletionRequest,
  signal: AbortSignal
): Promise<AiCompletionResponse> => {
  if (!o.key && o.provider !== 'ollama') throw missingKeyError(o.provider)

  const res = await httpJson<WireChatResponse>({
    provider: o.provider,
    url: `${o.baseUrl}${o.chatPath ?? '/chat/completions'}`,
    method: 'POST',
    headers: headersFor(o),
    body: openaiBody(req),
    signal
  })
  return fromOpenAi(res, req)
}

export const openaiListModels = async (o: OpenAiCompatible): Promise<AiModelInfo[]> => {
  if (o.modelsPath === null) return []
  if (!o.key) throw missingKeyError(o.provider)

  const res = await httpJson<WireModelList>({
    provider: o.provider,
    url: `${o.baseUrl}${o.modelsPath ?? '/models'}`,
    headers: headersFor(o),
    timeoutMs: 20_000
  })

  const models: AiModelInfo[] = []
  for (const entry of asArray(res.data)) {
    const record = asRecord(entry)
    const id = asString(record?.id)
    if (!id || record?.active === false) continue
    if (!looksChatCapable(id)) continue
    models.push({
      id,
      name: id,
      vision: guessVision(id),
      embedding: false,
      ...(asNumber(record?.context_window)
        ? { contextWindow: asNumber(record?.context_window) as number }
        : {})
    })
  }
  models.sort((a, b) => a.id.localeCompare(b.id))
  return models
}

export const openaiEmbed = async (
  o: OpenAiCompatible,
  texts: string[]
): Promise<Float32Array[]> => {
  if (!texts.length) return []
  if (!o.key) throw missingKeyError(o.provider)

  const res = await httpJson<WireEmbeddings>({
    provider: o.provider,
    url: `${o.baseUrl}${o.embeddingsPath ?? '/embeddings'}`,
    method: 'POST',
    headers: headersFor(o),
    body: { model: o.embeddingModel ?? 'text-embedding-3-small', input: texts }
  })

  const rows = asArray(res.data)
  if (rows.length !== texts.length) {
    throw new AiError(o.provider, tr('The embedding response did not cover every input.'))
  }
  return rows.map((row) => toFloat32(asRecord(row)?.embedding))
}

/* ------------------------------------------------------------ provider */

const options = (key: ProviderKey, baseUrl?: string): OpenAiCompatible => ({
  provider: 'openai',
  baseUrl: trimBase(baseUrl, DEFAULT_BASE_URLS.openai),
  key,
  embeddingModel: 'text-embedding-3-small'
})

export const openaiProvider: Provider = {
  id: 'openai',
  name: 'OpenAI',
  listModels: async (key, baseUrl) => {
    const models = await openaiListModels(options(key, baseUrl))
    // The list endpoint also returns embedding ids; keep them out of pickers
    // but mark the ones we actually use so callers can find them.
    return models.map((model) =>
      guessEmbedding(model.id) ? { ...model, embedding: true, vision: false } : model
    )
  },
  complete: (req, key, baseUrl, signal) => openaiComplete(options(key, baseUrl), req, signal),
  embed: (texts, key, baseUrl) => openaiEmbed(options(key, baseUrl), texts)
}
