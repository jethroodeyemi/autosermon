/**
 * The site's Cloud AI upstream, for a stand-in gateway that needs a real
 * model behind it (the assistant's live evaluation).
 *
 * Mirrors web/src/app/api/v1/ai/chat/route.ts and web/src/lib/ai.ts — the
 * body rebuilt from the fields Cloud allows, the server's model, the answer
 * capped, reasoning off, the retry without reasoning, and the credits charged
 * — without importing the site, which brings its database with it. Kept in
 * step by hand: a change to buildUpstream there belongs here too.
 *
 * The DigitalOcean key is read from .secrets/do-inference.key and only ever
 * used as this process's request header. It is never printed, returned,
 * logged or written anywhere.
 */
import { existsSync, readFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'

const DO_CHAT_URL = 'https://inference.do-ai.run/v1/chat/completions'
const MODEL = process.env.DO_INFERENCE_MODEL?.trim() || 'glm-5.3-flash'
const MAX_OUTPUT_TOKENS = 8192
const DEFAULT_OUTPUT_TOKENS = 2048
const MAX_MESSAGES = 400
const MAX_TOOLS = 64
const UPSTREAM_TIMEOUT_MS = 55_000
const INPUT_TOKENS_PER_CREDIT = 1000
const OUTPUT_TOKEN_WEIGHT = 4

const KEY_FILE = join(process.cwd(), '.secrets', 'do-inference.key')

/** Whether this machine can reach the real Cloud model. */
export const hasInferenceKey = (): boolean => existsSync(KEY_FILE) && readFileSync(KEY_FILE, 'utf8').trim().length > 0

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const ROLES = new Set(['system', 'user', 'assistant', 'tool'])

const cleanMessage = (raw: unknown): Record<string, unknown> | null => {
  if (!isRecord(raw) || typeof raw.role !== 'string' || !ROLES.has(raw.role)) return null
  const out: Record<string, unknown> = { role: raw.role }
  const content = raw.content
  if (typeof content === 'string' || content === null || content === undefined) out.content = content ?? null
  else if (Array.isArray(content)) {
    const parts: Record<string, unknown>[] = []
    for (const part of content) {
      if (!isRecord(part)) return null
      if (part.type === 'text' && typeof part.text === 'string') parts.push({ type: 'text', text: part.text })
      else if (part.type === 'image_url' && isRecord(part.image_url) && typeof part.image_url.url === 'string') parts.push({ type: 'image_url', image_url: { url: part.image_url.url } })
      else return null
    }
    out.content = parts
  } else return null
  if (raw.role === 'assistant' && Array.isArray(raw.tool_calls)) {
    const calls: Record<string, unknown>[] = []
    for (const call of raw.tool_calls) {
      if (!isRecord(call) || !isRecord(call.function) || typeof call.function.name !== 'string') return null
      calls.push({
        id: typeof call.id === 'string' ? call.id : `call_${calls.length}`,
        type: 'function',
        function: { name: call.function.name, arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}' }
      })
    }
    if (calls.length) out.tool_calls = calls
  }
  if (raw.role === 'tool') {
    if (typeof raw.tool_call_id !== 'string') return null
    out.tool_call_id = raw.tool_call_id
  }
  if (typeof raw.name === 'string' && raw.name) out.name = raw.name
  return out
}

/** The body the site sends DigitalOcean for this app body, or null where the site refuses it. */
export const buildUpstream = (raw: Record<string, unknown>): Record<string, unknown> | null => {
  if (raw.stream === true || !Array.isArray(raw.messages) || raw.messages.length === 0 || raw.messages.length > MAX_MESSAGES) return null
  const messages: Record<string, unknown>[] = []
  for (const m of raw.messages) {
    const clean = cleanMessage(m)
    if (!clean) return null
    messages.push(clean)
  }
  const asked = Number(raw.max_completion_tokens ?? raw.max_tokens)
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), MAX_OUTPUT_TOKENS) : DEFAULT_OUTPUT_TOKENS
  const body: Record<string, unknown> = { model: MODEL, messages, max_completion_tokens: limit, stream: false }
  if (typeof raw.temperature === 'number' && Number.isFinite(raw.temperature)) body.temperature = Math.min(1, Math.max(0, raw.temperature))
  if (Array.isArray(raw.tools) && raw.tools.length) {
    if (raw.tools.length > MAX_TOOLS) return null
    const tools: Record<string, unknown>[] = []
    for (const t of raw.tools) {
      if (!isRecord(t) || !isRecord(t.function) || typeof t.function.name !== 'string') return null
      tools.push({
        type: 'function',
        function: {
          name: t.function.name,
          ...(typeof t.function.description === 'string' ? { description: t.function.description } : {}),
          ...(isRecord(t.function.parameters) ? { parameters: t.function.parameters } : {})
        }
      })
    }
    body.tools = tools
    if (raw.tool_choice === 'auto' || raw.tool_choice === 'none') body.tool_choice = raw.tool_choice
  }
  if (isRecord(raw.response_format) && raw.response_format.type === 'json_object') body.response_format = { type: 'json_object' }
  body.reasoning_effort = 'none'
  return body
}

export interface Usage {
  prompt: number
  completion: number
}

const creditsFor = (u: Usage): number => Math.max(1, Math.ceil((u.prompt + OUTPUT_TOKEN_WEIGHT * u.completion) / INPUT_TOKENS_PER_CREDIT))

/** What an upstream refusal said, for telling one cause from another: its form and a short excerpt, the key scrubbed out. */
export interface Refusal {
  status: number
  type: string
  code: string
  /** json, html, text or empty: a gateway's HTML page is a different cause from the API's own JSON. */
  form: string
  excerpt: string
  /** Whether a later attempt answered it. */
  retried?: boolean
}

const scrub = (text: string, key: string): string => {
  let out = key ? text.split(key).join('[key]') : text
  // Anything else shaped like a bearer token goes too.
  out = out.replace(/(?:bearer\s+)?[A-Za-z0-9_-]{32,}/gi, '[token]')
  return out.replace(/\s+/g, ' ').trim().slice(0, 160)
}

/**
 * One request on a connection of its own (HTTP/1.1, no pool).
 *
 * Not fetch: this Node's fetch speaks HTTP/2 over one pooled session, and a
 * single TLS error on it (BAD_RECORD_MAC, seen twice) left the session dead —
 * every later request failed with ERR_HTTP2_INVALID_SESSION, and two whole
 * evaluation runs went with it.
 */
const send = (payload: string, key: string): Promise<{ status: number; text: string }> =>
  new Promise((resolve, reject) => {
    const req = httpsRequest(
      DO_CHAT_URL,
      {
        method: 'POST',
        agent: false,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
        res.on('error', reject)
      }
    )
    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(Object.assign(new Error('timed out'), { code: 'TIMEOUT' })))
    req.on('error', reject)
    req.end(payload)
  })

const post = async (body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown>; form: string; excerpt: string }> => {
  const key = readFileSync(KEY_FILE, 'utf8').trim()
  try {
    const res = await send(JSON.stringify(body), key)
    const text = res.text
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    const form = !text ? 'empty' : isRecord(json) ? 'json' : /<html|<!doctype/i.test(text) ? 'html' : 'text'
    const message = isRecord(json) ? String((isRecord(json.error) ? json.error.message : json.message) ?? json.id ?? '') : text.replace(/<[^>]+>/g, ' ')
    return { status: res.status, json: isRecord(json) ? json : {}, form, excerpt: res.status === 200 ? '' : scrub(message, key) }
  } catch (err) {
    // What failed, by name and code only: a timeout, a refused connection, a name that did not resolve.
    const e = err as { name?: string; code?: string }
    return { status: 0, json: {}, form: 'none', excerpt: `no answer: ${[e.name, e.code].filter(Boolean).join(' ')}` }
  }
}

/** Upstream answers worth a second try: busy, overloaded, refused in passing, or no answer at all. */
const TRANSIENT = new Set([0, 403, 429, 500, 502, 503, 504, 529])

/**
 * Answers one Cloud chat body as the site does, reporting its usage to
 * `onUsage`. A refusal comes back in the gateway's shape, never with the
 * upstream's own wording.
 *
 * Like the site, a 403 that is not the API's own JSON is sent twice more.
 * `retries` is the evaluation's, not the site's: the site sends any other
 * refusal straight back, and an evaluation measuring the assistant should not grade
 * it on the upstream refusing a call in passing. Every refusal is still
 * reported, marked when a later attempt answered.
 */
export const forwardToCloud =
  (onUsage: (u: Usage) => void, onFailure?: (failure: Refusal) => void, options: { retries?: number } = {}) =>
  async (raw: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown>; credits?: number }> => {
    const body = buildUpstream(raw)
    if (!body) return { status: 400, json: { ok: false, error: 'That request could not be read.', code: 'unreadable' } }
    let res = await post(body)
    if (res.status === 400 && isRecord(res.json.error) && /reasoning/i.test(String(res.json.error.message ?? ''))) {
      const { reasoning_effort: _dropped, ...rest } = body
      res = await post(rest)
    }
    const again = (attempt: number): boolean =>
      res.status !== 200 &&
      ((attempt <= (options.retries ?? 0) && TRANSIENT.has(res.status)) || (attempt <= 2 && res.status === 403 && res.form !== 'json'))
    for (let attempt = 1; again(attempt); attempt++) {
      const err = isRecord(res.json.error) ? res.json.error : res.json
      onFailure?.({ status: res.status, type: String(err.type ?? ''), code: String(err.code ?? ''), form: res.form, excerpt: res.excerpt, retried: true })
      await new Promise((r) => setTimeout(r, 1500 * attempt))
      res = await post(body)
    }
    if (res.status !== 200) {
      const err = isRecord(res.json.error) ? res.json.error : res.json
      onFailure?.({ status: res.status, type: String(err.type ?? ''), code: String(err.code ?? ''), form: res.form, excerpt: res.excerpt })
      const busy = res.status === 429 || res.status === 503
      return { status: busy ? 503 : 502, json: { ok: false, error: busy ? 'AutoSermon Cloud is busy; try again in a moment.' : 'AutoSermon Cloud could not answer.', code: busy ? 'busy' : 'upstream' } }
    }
    const usage = isRecord(res.json.usage) ? res.json.usage : {}
    const u: Usage = { prompt: Number(usage.prompt_tokens) || 0, completion: Number(usage.completion_tokens) || 0 }
    onUsage(u)
    return { status: 200, json: res.json, credits: creditsFor(u) }
  }
