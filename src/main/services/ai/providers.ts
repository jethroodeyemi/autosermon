/**
 * Shared plumbing for every AI provider.
 *
 * Providers themselves only care about wire format; everything else lives
 * here: a 60s timeout composed with the caller's cancellation signal, one
 * retry on 429/5xx, provider errors mapped to sentences an operator can act
 * on, and a way to smuggle images through the string-only `AiMessage.content`
 * so vision works without changing the shared domain model.
 */
import { tr } from '../../../shared/i18n'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiModelInfo,
  AiProviderId
} from '@shared/types'
import { cloudSignIn } from '@shared/entitlements'
import type { ServiceContext } from '../../context'
import { anthropicProvider } from './anthropic'
import { cloudProvider } from './cloud'
import { geminiProvider } from './gemini'
import { groqProvider } from './groq'
import { ollamaProvider } from './ollama'
import { openaiProvider } from './openai'

/* ------------------------------------------------------------ registry */

export type ProviderKey = string | null

export interface Provider {
  id: AiProviderId
  name: string
  listModels: (key: ProviderKey, baseUrl?: string) => Promise<AiModelInfo[]>
  complete: (
    req: AiCompletionRequest,
    key: ProviderKey,
    baseUrl: string | undefined,
    signal: AbortSignal
  ) => Promise<AiCompletionResponse>
  embed?: (texts: string[], key: ProviderKey, baseUrl?: string) => Promise<Float32Array[]>
}

export const PROVIDER_IDS: readonly AiProviderId[] = [
  'cloud',
  'openai',
  'anthropic',
  'gemini',
  'groq',
  'ollama'
]

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  cloud: 'AutoSermon Cloud',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  groq: 'Groq',
  ollama: 'Ollama'
}

/**
 * Cloud's entry is only a fallback: `baseUrlFor` always takes Cloud from the
 * signed-in account's gateway (AUTOSERMON_GATEWAY in a dev build or a test),
 * so a saved address can never send the device token anywhere else.
 */
export const DEFAULT_BASE_URLS: Record<AiProviderId, string> = {
  cloud: 'https://autosermon.app/api/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  ollama: 'http://127.0.0.1:11434'
}

/**
 * Shipped defaults. Prefer a vendor's floating alias over a pinned release:
 * a hard-coded version stops working the day it is retired, and the operator
 * meets that failure mid-service rather than at install time.
 */
export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  // A name, not a choice: the gateway picks the model and ignores this.
  cloud: 'autosermon',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-5',
  gemini: 'gemini-flash-latest',
  groq: 'llama-3.3-70b-versatile',
  ollama: 'llama3.1'
}

/**
 * The quickest model each vendor offers, for calls made while somebody is
 * speaking. Measured on 25 Sep 2026 for Gemini: the Flash alias (now 3.8
 * Flash) took 7–13 s to re-rank one paraphrase, Flash-Lite 0.4–0.7 s. A
 * provider missing here uses its default: AutoSermon Cloud picks for itself,
 * and an Ollama model is whatever the operator pulled.
 */
export const FAST_MODELS: Partial<Record<AiProviderId, string>> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5',
  gemini: 'gemini-flash-lite-latest',
  groq: 'llama-3.1-8b-instant'
}

/** Providers that work with no API key at all. */
export const KEYLESS_PROVIDERS: ReadonlySet<AiProviderId> = new Set<AiProviderId>(['ollama'])

export const settingsHint = (): string => tr('Settings → AI providers')

/** A Cloud request from an app that is not signed in. */
export const cloudNotConnected = (): string => cloudSignIn()

/** A Cloud request from a signed-in app whose sign-in could not be renewed: the network. */
export const cloudUnreachable = (): string => tr('Could not reach AutoSermon Cloud. Check the internet connection.')

/** Every AI feature's answer when the church has connected no provider at all. */
export const noProvider = (): string =>
  tr('No AI provider is set up. Sign in for AutoSermon Cloud, or add an API key in Settings → AI providers.')

export const noProviderError = (provider: AiProviderId): AiError => new AiError(provider, noProvider())

/**
 * Resolved lazily: this module and the provider modules import each other, so
 * nothing may touch a provider binding at module-evaluation time.
 */
export const getProvider = (id: AiProviderId): Provider => {
  switch (id) {
    case 'openai':
      return openaiProvider
    case 'anthropic':
      return anthropicProvider
    case 'gemini':
      return geminiProvider
    case 'groq':
      return groqProvider
    case 'ollama':
      return ollamaProvider
    case 'cloud':
    default:
      return cloudProvider
  }
}

export const allProviders = (): Provider[] => PROVIDER_IDS.map(getProvider)

/* --------------------------------------------------------------- errors */

export interface AiErrorOptions {
  status?: number
  cancelled?: boolean
}

export class AiError extends Error {
  readonly provider: AiProviderId
  readonly status: number | null
  readonly cancelled: boolean

  constructor(provider: AiProviderId, message: string, options: AiErrorOptions = {}) {
    super(message)
    this.name = 'AiError'
    this.provider = provider
    this.status = options.status ?? null
    this.cancelled = options.cancelled === true
  }
}

export const isCancelled = (error: unknown): boolean =>
  error instanceof AiError ? error.cancelled : false

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return tr('Unknown error')
}

export const missingKeyError = (provider: AiProviderId): AiError =>
  new AiError(
    provider,
    provider === 'cloud'
      ? cloudNotConnected()
      : tr('{provider} is not connected. Add an API key in {settings}.', { provider: PROVIDER_LABELS[provider], settings: settingsHint() })
  )

/* -------------------------------------------------------- cancellation */

const controllers = new Map<string, AbortController>()

export interface SignalLease {
  signal: AbortSignal
  release: () => void
}

/**
 * Hands back a signal registered under `signalId` so `ai:cancel` can abort it.
 * Reusing an id supersedes whatever was in flight under that id.
 */
export const leaseSignal = (signalId?: string): SignalLease => {
  const controller = new AbortController()
  if (signalId) {
    controllers.get(signalId)?.abort(new Error('superseded'))
    controllers.set(signalId, controller)
  }
  return {
    signal: controller.signal,
    release: (): void => {
      if (signalId && controllers.get(signalId) === controller) controllers.delete(signalId)
    }
  }
}

export const cancelSignal = (signalId: string): boolean => {
  const controller = controllers.get(signalId)
  if (!controller) return false
  controller.abort(new Error('cancelled'))
  controllers.delete(signalId)
  return true
}

export const cancelAllSignals = (): void => {
  for (const controller of controllers.values()) controller.abort(new Error('cancelled'))
  controllers.clear()
}

/* ---------------------------------------------------------------- http */

export const REQUEST_TIMEOUT_MS = 60_000
const RETRY_DELAY_MS = 800

export interface HttpRequest {
  provider: AiProviderId
  url: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const originOf = (url: string): string => {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

const pickMessage = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.length ? pickMessage(value[0]) : ''
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  if (typeof record.message === 'string') return record.message
  if (typeof record.error === 'string') return record.error
  if (record.error && typeof record.error === 'object') return pickMessage(record.error)
  if (typeof record.detail === 'string') return record.detail
  return ''
}

const readErrorDetail = async (res: Response): Promise<string> => {
  const body = await res.text().catch(() => '')
  if (!body) return ''
  try {
    return pickMessage(JSON.parse(body) as unknown) || body.slice(0, 240)
  } catch {
    return body.slice(0, 240)
  }
}

const withDetail = (base: string, detail: string): string =>
  detail ? `${base} (${detail.replace(/\s+/g, ' ').trim().slice(0, 180)})` : base

/**
 * The gateway words every refusal as one sentence that names the fix (credits
 * spent, subscription inactive, too many requests), so its own error is what
 * the operator reads. A body that is not one of those, say a proxy's HTML
 * page, falls through to the generic sentences below.
 */
const gatewaySentence = (detail: string): string | null => {
  const text = detail.trim()
  return text.length <= 200 && /^[A-Z][^<>{}]*[.!?]$/.test(text) ? text : null
}

const mapStatus = (provider: AiProviderId, status: number, detail: string): AiError => {
  const label = PROVIDER_LABELS[provider]
  if (provider === 'cloud') {
    const said = gatewaySentence(detail)
    if (said) return new AiError(provider, said, { status })
    if (status === 401) return new AiError(provider, tr('Sign in again to use AutoSermon Cloud.'), { status })
  }
  if (status === 401 || status === 403) {
    return new AiError(
      provider,
      provider === 'cloud'
        ? cloudNotConnected()
        : tr('{provider} rejected the API key. Check it in {settings}.', { provider: label, settings: settingsHint() }),
      { status }
    )
  }
  if (status === 404) {
    return new AiError(provider, withDetail(tr('{provider} could not find that model or endpoint.', { provider: label }), detail), {
      status
    })
  }
  if (status === 413) {
    return new AiError(provider, tr('The request is too large for {provider}.', { provider: label }), { status })
  }
  if (status === 429) {
    return new AiError(provider, tr('{provider} is rate limiting requests. Try again in a moment.', { provider: label }), { status })
  }
  if (status >= 500) {
    return new AiError(provider, withDetail(tr('{provider} is having trouble right now.', { provider: label }), detail), { status })
  }
  return new AiError(provider, withDetail(tr('{provider} rejected the request.', { provider: label }), detail), { status })
}

const connectError = (provider: AiProviderId, url: string, _cause: unknown): AiError => {
  const origin = originOf(url)
  if (provider === 'ollama') {
    return new AiError(
      provider,
      tr('Ollama is not running at {address}. Start Ollama, or pick another provider in {settings}.', { address: origin, settings: settingsHint() })
    )
  }
  if (provider === 'cloud') return new AiError(provider, cloudUnreachable())
  return new AiError(
    provider,
    tr('Could not reach {provider} at {address}. Check the connection.', { provider: PROVIDER_LABELS[provider], address: origin })
  )
}

/** Raw text fetch with timeout, cancellation and a single retry on 429/5xx. */
export const httpText = async (request: HttpRequest): Promise<string> => {
  const method = request.method ?? (request.body === undefined ? 'GET' : 'POST')
  const timeoutMs = request.timeoutMs ?? REQUEST_TIMEOUT_MS
  let retryable: AiError | null = null

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAY_MS)
    if (request.signal?.aborted) {
      throw new AiError(request.provider, tr('Request cancelled.'), { cancelled: true })
    }

    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout

    let res: Response
    try {
      res = await fetch(request.url, {
        method,
        headers: {
          ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(request.headers ?? {})
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal
      })
    } catch (cause) {
      if (request.signal?.aborted) {
        throw new AiError(request.provider, tr('Request cancelled.'), { cancelled: true })
      }
      if (timeout.aborted) {
        throw new AiError(
          request.provider,
          tr('{provider} did not respond in time.', { provider: PROVIDER_LABELS[request.provider] })
        )
      }
      throw connectError(request.provider, request.url, cause)
    }

    if (res.ok) return await res.text()

    const detail = await readErrorDetail(res)
    const error = mapStatus(request.provider, res.status, detail)
    // Cloud's 429 is its own per-device limit, which a retry only feeds.
    const limited = res.status === 429 && request.provider !== 'cloud'
    if (attempt === 0 && (limited || res.status >= 500)) {
      retryable = error
      continue
    }
    throw error
  }

  throw retryable ?? new AiError(request.provider, tr('{provider} did not respond.', { provider: PROVIDER_LABELS[request.provider] }))
}

export const httpJson = async <T>(request: HttpRequest): Promise<T> => {
  const raw = await httpText(request)
  if (!raw.trim()) return {} as T
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new AiError(
      request.provider,
      tr('{provider} sent a reply that could not be read.', { provider: PROVIDER_LABELS[request.provider] })
    )
  }
}

/* ------------------------------------------------------- content parts */

/** U+0000 can never appear in prose or base64, so it makes a safe sentinel. */
const NUL = String.fromCharCode(0)
const IMAGE_OPEN = NUL + 'img:'
const IMAGE_CLOSE = NUL

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; data: string }

/**
 * `AiMessage.content` is a plain string in the shared model, so images travel
 * inside it behind a control-character sentinel that cannot occur in prose or
 * in base64.
 */
export const imagePart = (mime: string, base64: string): string =>
  `${IMAGE_OPEN}${mime};${base64}${IMAGE_CLOSE}`

export const hasImage = (content: string): boolean => content.includes(IMAGE_OPEN)

export const contentParts = (content: string): ContentPart[] => {
  if (!hasImage(content)) return content ? [{ type: 'text', text: content }] : []
  const parts: ContentPart[] = []
  const pushText = (text: string): void => {
    const trimmed = text.trim()
    if (trimmed) parts.push({ type: 'text', text: trimmed })
  }
  let cursor = 0
  while (cursor < content.length) {
    const start = content.indexOf(IMAGE_OPEN, cursor)
    if (start < 0) {
      pushText(content.slice(cursor))
      break
    }
    pushText(content.slice(cursor, start))
    const end = content.indexOf(IMAGE_CLOSE, start + IMAGE_OPEN.length)
    if (end < 0) {
      pushText(content.slice(start))
      break
    }
    const payload = content.slice(start + IMAGE_OPEN.length, end)
    const sep = payload.indexOf(';')
    if (sep > 0) {
      parts.push({ type: 'image', mime: payload.slice(0, sep), data: payload.slice(sep + 1) })
    }
    cursor = end + IMAGE_CLOSE.length
  }
  return parts
}

/** Message text with any image payload removed. */
export const plainText = (content: string): string =>
  contentParts(content)
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n')

/* ----------------------------------------------------------- json help */

const sliceBalanced = (text: string): string | null => {
  const first = text.search(/[[{]/)
  if (first < 0) return null
  const close = text[first] === '{' ? '}' : ']'
  const last = text.lastIndexOf(close)
  if (last <= first) return null
  return text.slice(first, last + 1)
}

/** Tolerates fenced blocks and stray preamble around a model's JSON reply. */
export const parseJsonLoose = (text: string): unknown => {
  const trimmed = text.trim()
  if (!trimmed) return null
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidates = [fenced?.[1], trimmed, sliceBalanced(trimmed)]
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      continue
    }
  }
  return null
}

export const jsonInstruction = (schema: Record<string, unknown>): string =>
  [
    'Reply with one JSON object and nothing else: no prose, no explanation, no markdown fences.',
    'The object must satisfy this JSON Schema:',
    JSON.stringify(schema)
  ].join('\n')

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export const asString = (value: unknown): string => (typeof value === 'string' ? value : '')

export const asNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value.trim())
    if (value.trim() && Number.isFinite(parsed)) return parsed
  }
  return null
}

/* ------------------------------------------------------- capabilities */

const VISION_HINT =
  /(gpt-4o|gpt-4\.1|gpt-5|gpt-4-turbo|\bo3\b|\bo4\b|omni|vision|llava|llama-?4|scout|maverick|claude-3|claude-sonnet|claude-opus|claude-haiku|gemini|pixtral|minicpm|moondream|gemma-?3|qwen2?\.?5?-?vl)/i
const EMBED_HINT = /(embed|embedding)/i
const NON_CHAT_HINT =
  /(whisper|tts|dall-?e|moderation|audio|realtime|image-|sora|stable-|guard|playai|rerank|codex-mini|davinci|babbage)/i

export const guessVision = (modelId: string): boolean => VISION_HINT.test(modelId)
export const guessEmbedding = (modelId: string): boolean => EMBED_HINT.test(modelId)
export const looksChatCapable = (modelId: string): boolean =>
  !EMBED_HINT.test(modelId) && !NON_CHAT_HINT.test(modelId)

/** Best vision-capable model for a provider, preferring the caller's choice. */
export const pickVisionModel = (models: AiModelInfo[], preferred: string): string | null => {
  const exact = models.find((m) => m.id === preferred)
  if (exact?.vision) return exact.id
  if (!exact && guessVision(preferred)) return preferred
  const candidate = models.find((m) => m.vision && !m.embedding)
  return candidate ? candidate.id : null
}

export const toFloat32 = (values: unknown): Float32Array => {
  const list = asArray(values)
  const out = new Float32Array(list.length)
  for (let i = 0; i < list.length; i++) out[i] = asNumber(list[i]) ?? 0
  return out
}

/* --------------------------------------------------- keys & endpoints */

/**
 * The secrets store is published on `ctx.services` by the settings module.
 * `Services` in context.ts does not declare it, so it is read structurally
 * rather than by casting the whole context.
 */
interface SecretsLike {
  get: (provider: AiProviderId) => string | null | undefined | Promise<string | null | undefined>
}

const ENV_KEYS: Record<AiProviderId, string[]> = {
  cloud: ['AUTOSERMON_CLOUD_KEY'],
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  groq: ['GROQ_API_KEY'],
  ollama: []
}

/**
 * Whether a key for this provider is sitting in the environment.
 *
 * `process.env` is synchronous, so this lets the sync `configured()` check be
 * correct on the very first call. Without it a key supplied by env var reads
 * as "not configured" until some async path happens to look it up, and the
 * first AI action of the session silently falls back to non-AI behaviour.
 */
export const hasEnvKey = (provider: AiProviderId): boolean =>
  ENV_KEYS[provider].some((name) => Boolean(process.env[name]?.trim()))

export const readKey = async (ctx: ServiceContext, provider: AiProviderId): Promise<string | null> => {
  if (KEYLESS_PROVIDERS.has(provider)) return null
  const secrets = (ctx.services as unknown as { secrets?: SecretsLike }).secrets
  if (secrets && typeof secrets.get === 'function') {
    try {
      const value = await secrets.get(provider)
      if (typeof value === 'string' && value.trim()) return value.trim()
    } catch {
      // A locked keychain must not be fatal; fall through to the environment.
    }
  }
  for (const name of ENV_KEYS[provider]) {
    const value = process.env[name]
    if (value && value.trim()) return value.trim()
  }
  return null
}

export const trimBase = (baseUrl: string | undefined, fallback: string): string =>
  (baseUrl && baseUrl.trim() ? baseUrl.trim() : fallback).replace(/\/+$/, '')

export const baseUrlFor = (ctx: ServiceContext, provider: AiProviderId): string => {
  if (provider === 'cloud') {
    const gateway = ctx.services.account?.gateway()
    return gateway ? `${trimBase(gateway, '')}/api/v1` : DEFAULT_BASE_URLS.cloud
  }
  const configured = ctx.settings().ai.providers[provider]?.baseUrl
  return trimBase(configured, DEFAULT_BASE_URLS[provider])
}
