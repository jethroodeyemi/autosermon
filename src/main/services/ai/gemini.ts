/**
 * Google Gemini generateContent API.
 *
 * The key travels in the query string, roles are `user` / `model` only, and
 * function calls/results are parts inside a content turn rather than separate
 * message roles.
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
  missingKeyError,
  plainText,
  trimBase,
  type Provider
} from './providers'

type Part =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { functionCall: { name: string; args: Record<string, unknown> }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown> } }

interface WireContent {
  role: 'user' | 'model'
  parts: Part[]
}

interface WireResponse {
  candidates?: Array<{
    content?: { parts?: unknown[] }
    finishReason?: string
  }>
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
  modelVersion?: string
}

interface WireModelList {
  models?: Array<{
    name?: string
    displayName?: string
    supportedGenerationMethods?: string[]
    inputTokenLimit?: number
  }>
}

/**
 * Gemini validates function parameters against an OpenAPI subset, so anything
 * it does not understand (`additionalProperties`, `$schema`, …) is dropped.
 */
const SCHEMA_KEYS = new Set([
  'type',
  'description',
  'enum',
  'items',
  'properties',
  'required',
  'nullable',
  'format'
])

export const sanitizeSchema = (value: unknown): Record<string, unknown> => {
  const source = asRecord(value)
  if (!source) return { type: 'object' }
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(source)) {
    if (!SCHEMA_KEYS.has(key)) continue
    if (key === 'properties') {
      const props = asRecord(entry)
      if (!props) continue
      const cleaned: Record<string, unknown> = {}
      for (const [name, prop] of Object.entries(props)) cleaned[name] = sanitizeSchema(prop)
      out.properties = cleaned
      continue
    }
    if (key === 'items') {
      out.items = sanitizeSchema(entry)
      continue
    }
    out[key] = entry
  }
  if (!out.type) out.type = out.properties ? 'object' : 'string'
  return out
}

/**
 * A function's parameters as Gemini takes them.
 *
 * Gemini refuses an object with no properties ("should be non-empty for
 * OBJECT type"), which is what a free-form argument is — the assistant's
 * `act` takes its action's arguments that way. Such a field is declared as a
 * string holding JSON instead, which the assistant reads either way. A
 * function with no parameters at all leaves them out.
 */
export const toolParameters = (value: unknown): Record<string, unknown> | undefined => {
  const freeForm = (schema: Record<string, unknown>): Record<string, unknown> => {
    if (schema.type === 'object') {
      const props = asRecord(schema.properties)
      if (!props || Object.keys(props).length === 0) {
        const description = asString(schema.description)
        return { type: 'string', description: `${description ? `${description} ` : ''}Give it as a JSON object written in a string.` }
      }
      return { ...schema, properties: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, freeForm(asRecord(v) ?? {})])) }
    }
    if (schema.type === 'array' && asRecord(schema.items)) return { ...schema, items: freeForm(asRecord(schema.items) ?? {}) }
    return schema
  }
  const clean = sanitizeSchema(value)
  const props = asRecord(clean.properties)
  if (clean.type === 'object' && (!props || Object.keys(props).length === 0)) return undefined
  return freeForm(clean)
}

/** 1.x and 2.x take `thinkingBudget`; everything since speaks Gemini 3's dialect. */
const isGemini3 = (model: string): boolean => !/^(?:models\/)?gemini-(?:1|2)\./i.test(model)

/**
 * Gemini 3 checks that a function call in the history carries the thought
 * signature it was sent with. One that never had one — history from another
 * provider, after the operator switched — carries the value Google documents
 * for exactly that case.
 */
const SKIP_SIGNATURE = 'skip_thought_signature_validator'

const toGeminiContents = (messages: AiMessage[], model = ''): { system: string; contents: WireContent[] } => {
  const systemParts: string[] = []
  const contents: WireContent[] = []

  const push = (role: 'user' | 'model', parts: Part[]): void => {
    if (!parts.length) return
    const last = contents[contents.length - 1]
    if (last && last.role === role) last.parts.push(...parts)
    else contents.push({ role, parts })
  }

  for (const message of messages) {
    if (message.role === 'system') {
      const text = plainText(message.content).trim()
      if (text) systemParts.push(text)
      continue
    }
    if (message.role === 'tool') {
      let payload: Record<string, unknown>
      try {
        payload = asRecord(JSON.parse(message.content || '{}') as unknown) ?? {
          result: message.content
        }
      } catch {
        payload = { result: message.content }
      }
      push('user', [
        { functionResponse: { name: message.name ?? message.toolCallId ?? 'tool', response: payload } }
      ])
      continue
    }
    if (message.role === 'assistant') {
      const parts: Part[] = []
      const text = plainText(message.content).trim()
      if (text) parts.push({ text })
      ;(message.toolCalls ?? []).forEach((call, index) => {
        // Only the first of parallel calls is signed; the rest go back as they came.
        const signature = call.signature ?? (index === 0 && isGemini3(model) ? SKIP_SIGNATURE : undefined)
        parts.push({ functionCall: { name: call.name, args: call.args ?? {} }, ...(signature ? { thoughtSignature: signature } : {}) })
      })
      push('model', parts)
      continue
    }
    push(
      'user',
      contentParts(message.content).map((part) =>
        part.type === 'text'
          ? { text: part.text }
          : { inlineData: { mimeType: part.mime, data: part.data } }
      )
    )
  }

  while (contents.length && contents[0].role === 'model') contents.shift()
  return { system: systemParts.join('\n\n'), contents }
}

let replies = 0

const readReply = (res: WireResponse): { text: string; toolCalls: AiToolCall[] } => {
  const texts: string[] = []
  const toolCalls: AiToolCall[] = []
  // Gemini names no call, so each reply's are told apart from the last one's.
  const reply = (replies++).toString(36)
  asArray(res.candidates?.[0]?.content?.parts).forEach((entry, index) => {
    const part = asRecord(entry)
    if (!part) return
    const call = asRecord(part.functionCall)
    // A thought part is the model's reasoning, not its answer.
    const text = part.thought === true ? '' : asString(part.text)
    if (text && !call) texts.push(text)
    if (call) {
      const name = asString(call.name)
      const signature = asString(part.thoughtSignature)
      if (name) toolCalls.push({ id: `call_${reply}_${index}`, name, args: asRecord(call.args) ?? {}, ...(signature ? { signature } : {}) })
    }
  })
  return { text: texts.join('\n').trim(), toolCalls }
}

/**
 * Deliberation off, in the dialect the model speaks.
 *
 * Measured against the API on 25 Sep 2026: the 2.5 models take
 * `thinkingBudget: 0` and refuse `thinkingLevel` outright ("Thinking level is
 * not supported for this model"), while gemini-3.5-flash-lite refuses
 * `thinkingBudget: 0` with a bare 400 — so sending the 2.5 form everywhere
 * failed every structured call to a 3.x model. The -latest aliases resolve to
 * 3.x now, which is why anything not named 2.x goes the 3.x way.
 */
const thinkingOff = (model: string): Record<string, unknown> =>
  /^(?:models\/)?gemini-(?:1|2)\./i.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: 'minimal' }

/** Models that refused both forms, asked without from then on. */
const noThinkingConfig = new Set<string>()

export const geminiProvider: Provider = {
  id: 'gemini',
  name: 'Gemini',

  listModels: async (key, baseUrl) => {
    if (!key) throw missingKeyError('gemini')
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.gemini)
    const res = await httpJson<WireModelList>({
      provider: 'gemini',
      url: `${base}/models?pageSize=200&key=${encodeURIComponent(key)}`,
      timeoutMs: 20_000
    })
    const models: AiModelInfo[] = []
    for (const entry of asArray(res.models)) {
      const record = asRecord(entry)
      const name = asString(record?.name)
      if (!name) continue
      const id = name.replace(/^models\//, '')
      const methods = asArray(record?.supportedGenerationMethods).map((m) => asString(m))
      const embedding = methods.includes('embedContent') || methods.includes('batchEmbedContents')
      if (!embedding && !methods.includes('generateContent')) continue
      models.push({
        id,
        name: asString(record?.displayName) || id,
        vision: !embedding && /gemini-(1\.5|2|3)/.test(id),
        embedding,
        ...(asNumber(record?.inputTokenLimit)
          ? { contextWindow: asNumber(record?.inputTokenLimit) as number }
          : {})
      })
    }
    return models
  },

  complete: async (req, key, baseUrl, signal): Promise<AiCompletionResponse> => {
    if (!key) throw missingKeyError('gemini')
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.gemini)
    const payload = toGeminiContents(req.messages, req.model)
    if (!payload.contents.length) {
      throw new AiError('gemini', tr('{provider} needs at least one user message.', { provider: 'Gemini' }))
    }

    const generationConfig: Record<string, unknown> = {}
    if (typeof req.temperature === 'number') generationConfig.temperature = req.temperature
    if (req.maxTokens) generationConfig.maxOutputTokens = req.maxTokens
    if (req.json) {
      generationConfig.responseMimeType = 'application/json'
      // Gemini 2.5+ are thinking models, and reasoning tokens are drawn from
      // maxOutputTokens. Left alone, a structured reply is silently truncated
      // mid-object and parses to nothing. Structured extraction does not need
      // deliberation, and turning it off also cuts a second or more of latency
      // off every call — which matters when the operator is live.
      if (!noThinkingConfig.has(req.model)) generationConfig.thinkingConfig = thinkingOff(req.model)
      // Hand the schema over properly rather than only asking in prose.
      if (typeof req.json === 'object') generationConfig.responseSchema = sanitizeSchema(req.json)
    }

    const body: Record<string, unknown> = { contents: payload.contents }
    if (payload.system) body.systemInstruction = { parts: [{ text: payload.system }] }
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig
    if (req.tools?.length) {
      body.tools = [
        {
          functionDeclarations: req.tools.map((tool) => {
            const parameters = toolParameters(tool.parameters)
            return { name: tool.name, description: tool.description, ...(parameters ? { parameters } : {}) }
          })
        }
      ]
    }

    const send = (): Promise<WireResponse> =>
      httpJson<WireResponse>({
        provider: 'gemini',
        url: `${base}/models/${encodeURIComponent(req.model)}:generateContent?key=${encodeURIComponent(key)}`,
        method: 'POST',
        body,
        signal
      })
    let res: WireResponse
    try {
      res = await send()
    } catch (err) {
      // A model that takes neither dialect (Gemma, a Pro with a floor on its
      // thinking) refuses the whole request; it is asked again without, once.
      if (!(err instanceof AiError) || err.status !== 400 || !generationConfig.thinkingConfig) throw err
      delete generationConfig.thinkingConfig
      noThinkingConfig.add(req.model)
      res = await send()
    }

    const blocked = res.promptFeedback?.blockReason
    if (blocked && !res.candidates?.length) {
      throw new AiError('gemini', tr('Gemini blocked that request ({reason}).', { reason: blocked }))
    }

    const reply = readReply(res)
    return {
      text: reply.text,
      toolCalls: reply.toolCalls,
      usage: res.usageMetadata
        ? {
            input: asNumber(res.usageMetadata.promptTokenCount) ?? 0,
            output: asNumber(res.usageMetadata.candidatesTokenCount) ?? 0
          }
        : undefined,
      model: res.modelVersion ?? req.model,
      provider: 'gemini'
    }
  },

  embed: async (texts, key, baseUrl) => {
    if (!texts.length) return []
    if (!key) throw missingKeyError('gemini')
    const base = trimBase(baseUrl, DEFAULT_BASE_URLS.gemini)
    const model = 'models/text-embedding-004'
    const res = await httpJson<{ embeddings?: Array<{ values?: number[] }> }>({
      provider: 'gemini',
      url: `${base}/${model}:batchEmbedContents?key=${encodeURIComponent(key)}`,
      method: 'POST',
      body: {
        requests: texts.map((text) => ({ model, content: { parts: [{ text }] } }))
      }
    })
    const rows = asArray(res.embeddings)
    if (rows.length !== texts.length) {
      throw new AiError('gemini', tr('The embedding response did not cover every input.'))
    }
    return rows.map((row) => {
      const values = asArray(asRecord(row)?.values)
      const out = new Float32Array(values.length)
      for (let i = 0; i < values.length; i++) out[i] = asNumber(values[i]) ?? 0
      return out
    })
  }
}
