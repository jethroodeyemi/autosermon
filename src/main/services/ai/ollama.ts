/**
 * Ollama — a local model server, so there is no API key and the interesting
 * failure mode is "not running" rather than "rejected".
 *
 * Chat is `/api/chat` with `stream:false`; recent models accept the same tool
 * schema shape as OpenAI. Embeddings come from `/api/embed` (older builds only
 * have the single-prompt `/api/embeddings`).
 */
import { tr } from '../../../shared/i18n'
import type { AiCompletionResponse, AiMessage, AiModelInfo, AiToolCall } from '@shared/types'
import {
  AiError,
  DEFAULT_BASE_URLS,
  asArray,
  asNumber,
  asRecord,
  asString,
  contentParts,
  httpJson,
  plainText,
  trimBase,
  type Provider
} from './providers'

export const OLLAMA_EMBED_MODEL = 'nomic-embed-text'

interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  images?: string[]
  tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }>
  tool_name?: string
}

interface WireResponse {
  model?: string
  message?: {
    content?: string
    tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>
  }
  prompt_eval_count?: number
  eval_count?: number
  error?: string
}

interface WireTags {
  models?: Array<{
    name?: string
    model?: string
    size?: number
    details?: { family?: string; families?: string[]; parameter_size?: string }
  }>
}

const toOllamaMessages = (messages: AiMessage[]): WireMessage[] =>
  messages.map((message) => {
    if (message.role === 'assistant' && message.toolCalls?.length) {
      return {
        role: 'assistant',
        content: plainText(message.content),
        tool_calls: message.toolCalls.map((call) => ({
          function: { name: call.name, arguments: call.args ?? {} }
        }))
      }
    }
    const parts = contentParts(message.content)
    const images = parts
      .filter((part): part is { type: 'image'; mime: string; data: string } => part.type === 'image')
      .map((part) => part.data)
    const text = parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
    return {
      role: message.role,
      content: text,
      ...(images.length ? { images } : {}),
      // Recent Ollama matches a result to its function by name; older builds ignore the field.
      ...(message.role === 'tool' && message.name ? { tool_name: message.name } : {})
    }
  })

const readToolCalls = (res: WireResponse): AiToolCall[] => {
  const calls: AiToolCall[] = []
  asArray(res.message?.tool_calls).forEach((entry, index) => {
    const fn = asRecord(asRecord(entry)?.function)
    const name = asString(fn?.name)
    if (!name) return
    let args = asRecord(fn?.arguments) ?? {}
    // Some builds stringify the arguments even though the schema says object.
    if (typeof fn?.arguments === 'string') {
      try {
        args = asRecord(JSON.parse(fn.arguments) as unknown) ?? {}
      } catch {
        args = {}
      }
    }
    calls.push({ id: `call_${index}`, name, args })
  })
  return calls
}

const listTags = async (base: string, timeoutMs = 20_000): Promise<WireTags> =>
  httpJson<WireTags>({ provider: 'ollama', url: `${base}/api/tags`, timeoutMs })

/** Cheap reachability probe used to decide whether Ollama counts as configured. */
export const pingOllama = async (baseUrl?: string): Promise<boolean> => {
  const base = trimBase(baseUrl, DEFAULT_BASE_URLS.ollama)
  try {
    await listTags(base, 1500)
    return true
  } catch {
    return false
  }
}

export const ollamaProvider: Provider = {
  id: 'ollama',
  name: 'Ollama',

  listModels: async (_key, baseUrl): Promise<AiModelInfo[]> => {
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.ollama)
    const res = await listTags(base)
    const models: AiModelInfo[] = []
    for (const entry of asArray(res.models)) {
      const record = asRecord(entry)
      const id = asString(record?.name) || asString(record?.model)
      if (!id) continue
      const details = asRecord(record?.details)
      const families = asArray(details?.families).map((f) => asString(f)).join(' ')
      const family = `${asString(details?.family)} ${families}`
      models.push({
        id,
        name: id,
        vision: /clip|mllama|vision|llava|minicpm|moondream|gemma3/i.test(`${id} ${family}`),
        embedding: /embed/i.test(id)
      })
    }
    return models
  },

  complete: async (req, _key, baseUrl, signal): Promise<AiCompletionResponse> => {
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.ollama)
    const options: Record<string, unknown> = {}
    if (typeof req.temperature === 'number') options.temperature = req.temperature
    if (req.maxTokens) options.num_predict = req.maxTokens

    const body: Record<string, unknown> = {
      model: req.model,
      messages: toOllamaMessages(req.messages),
      stream: false
    }
    if (Object.keys(options).length) body.options = options
    if (req.json) body.format = 'json'
    if (req.tools?.length) {
      body.tools = req.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters }
      }))
    }

    const res = await httpJson<WireResponse>({
      provider: 'ollama',
      url: `${base}/api/chat`,
      method: 'POST',
      body,
      signal
    })

    if (res.error) throw new AiError('ollama', tr('Ollama could not run that model: {reason}', { reason: res.error }))

    return {
      text: asString(res.message?.content).trim(),
      toolCalls: readToolCalls(res),
      usage: {
        input: asNumber(res.prompt_eval_count) ?? 0,
        output: asNumber(res.eval_count) ?? 0
      },
      model: res.model ?? req.model,
      provider: 'ollama'
    }
  },

  embed: async (texts, _key, baseUrl): Promise<Float32Array[]> => {
    if (!texts.length) return []
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.ollama)

    const tags = await listTags(base)
    const installed = asArray(tags.models)
      .map((entry) => asString(asRecord(entry)?.name))
      .filter(Boolean)
    const model =
      installed.find((name) => name.startsWith(OLLAMA_EMBED_MODEL)) ??
      installed.find((name) => /embed/i.test(name))
    if (!model) {
      throw new AiError(
        'ollama',
        tr('Ollama has no embedding model installed. Run "ollama pull {model}" and try again.', { model: OLLAMA_EMBED_MODEL })
      )
    }

    try {
      const res = await httpJson<{ embeddings?: number[][] }>({
        provider: 'ollama',
        url: `${base}/api/embed`,
        method: 'POST',
        body: { model, input: texts }
      })
      const rows = asArray(res.embeddings)
      if (rows.length === texts.length) {
        return rows.map((row) => {
          const values = asArray(row)
          const out = new Float32Array(values.length)
          for (let i = 0; i < values.length; i++) out[i] = asNumber(values[i]) ?? 0
          return out
        })
      }
    } catch (error) {
      // Builds older than 0.3.x only expose the single-prompt endpoint.
      if (!(error instanceof AiError) || error.status !== 404) throw error
    }

    const out: Float32Array[] = []
    for (const text of texts) {
      const res = await httpJson<{ embedding?: number[] }>({
        provider: 'ollama',
        url: `${base}/api/embeddings`,
        method: 'POST',
        body: { model, prompt: text }
      })
      const values = asArray(res.embedding)
      const vector = new Float32Array(values.length)
      for (let i = 0; i < values.length; i++) vector[i] = asNumber(values[i]) ?? 0
      out.push(vector)
    }
    return out
  }
}
