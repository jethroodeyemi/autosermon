/**
 * AutoSermon Cloud AI: the model, the price of a credit, and every rule the
 * chat route applies before it spends anything.
 *
 * The desktop app sends an OpenAI-shaped chat body to /api/v1/ai/chat with its
 * device token. The route checks the account here, rebuilds the body from the
 * fields it allows (so the client cannot pick a model, stream, or ask for an
 * unbounded answer), forwards it to DigitalOcean's serverless inference with
 * the server's own model access key, and meters the tokens DigitalOcean says
 * it used.
 *
 * Nothing here stores or logs what was asked or answered: the ledger keeps a
 * credit count per request, and the log keeps status codes.
 */
import { prisma } from './db'
import { PLAN_IDS, PLANS, fromDbPlan, windowStart, type PlanDef, type PlanId } from './plans'
import { effectivePlanId, type Session } from './gateway'

/* ----------------------------------------------------------------- model */

/** DigitalOcean serverless inference, OpenAI-compatible Chat Completions. */
export const DO_CHAT_URL = 'https://inference.do-ai.run/v1/chat/completions'

/**
 * The model every request goes to, chosen here and never by the client.
 *
 * GLM-5.3 Flash (Z.ai's model, which DigitalOcean hosts and runs itself) is
 * the cheapest model DigitalOcean serves that does all three things the app
 * asks of a model: tool calling for the assistant, image input for "Load
 * schedule → From image", and JSON output for slides, proofreading and the
 * schedule readers. Cheaper per token were gpt-oss-20b ($0.05 / $0.45) and
 * DeepSeek V4 Flash ($0.14 / $0.28), neither listed with tool calling or image
 * input, and gpt-oss caps an answer at 4,096 tokens where proofreading asks
 * for up to 8,000. Prices from DigitalOcean's pricing page, 29 Sep 2026.
 *
 * DO_INFERENCE_MODEL overrides it per deployment (still server-side), and
 * DO_INFERENCE_VISION_MODEL sends only requests carrying an image elsewhere.
 */
export const DEFAULT_MODEL = 'glm-5.3-flash'

export const chatModel = (): string => process.env.DO_INFERENCE_MODEL?.trim() || DEFAULT_MODEL
export const visionModel = (): string => process.env.DO_INFERENCE_VISION_MODEL?.trim() || chatModel()

/** The server's model access key. Unset means Cloud AI is not configured here. */
export const inferenceKey = (): string | null => process.env.DO_INFERENCE_KEY?.trim() || null

/**
 * Reasoning off unless a deployment asks for it.
 *
 * GLM-5.3 Flash can think before it answers. Nothing the app asks for needs
 * that, the thinking is billed as output tokens, and several of the calls are
 * made while somebody is preaching, where a second of latency is the budget.
 * An empty DO_INFERENCE_REASONING sends no reasoning field at all.
 */
export const reasoningEffort = (): string | null => {
  const raw = process.env.DO_INFERENCE_REASONING
  if (raw === undefined) return 'none'
  return raw.trim() || null
}

/** What the desktop's model list shows for Cloud: one entry, which can see. */
export const CLOUD_MODEL_ID = 'autosermon'

/* --------------------------------------------------------------- credits */

/*
 * What a credit is.
 *
 * GLM-5.3 Flash costs $0.15 per million input tokens and $0.50 per million
 * output tokens. One credit is 1,000 input tokens or 250 output tokens: output
 * counts 4x, a little over the 3.3x price ratio, so the dearest credit is an
 * all-input one:
 *
 *   all input:   1,000 x $0.15 / 1M = $0.000150 a credit
 *   all output:    250 x $0.50 / 1M = $0.000125 a credit
 *
 * An allowance spent to the last credit therefore costs at most:
 *
 *   Free      200 a week (~867 a month)   x $0.00015 = $0.13 a month
 *   Standard  15,000 a month              x $0.00015 = $2.25 of $14 (16%)
 *   Pro       40,000 a month              x $0.00015 = $6.00 of $30 (20%)
 *
 * Images are billed by DigitalOcean as input tokens, so they are metered the
 * same way. Every request costs at least one credit.
 */
export const INPUT_TOKENS_PER_CREDIT = 1000
export const OUTPUT_TOKEN_WEIGHT = 4

export const creditsFor = (usage: { prompt: number; completion: number }): number => {
  const prompt = Number.isFinite(usage.prompt) ? Math.max(0, usage.prompt) : 0
  const completion = Number.isFinite(usage.completion) ? Math.max(0, usage.completion) : 0
  return Math.max(1, Math.ceil((prompt + OUTPUT_TOKEN_WEIGHT * completion) / INPUT_TOKENS_PER_CREDIT))
}

/* ------------------------------------------------------------------ limits */

/** The longest answer any request may ask for. Proofreading asks for up to 8,000. */
export const MAX_OUTPUT_TOKENS = 8192
/** What a request that names no limit gets. */
export const DEFAULT_OUTPUT_TOKENS = 2048
/** A 4 MB photo is about 5.4 MB of base64; the app refuses anything larger. */
export const MAX_BODY_BYTES = 8 * 1024 * 1024
/** More than any conversation the assistant keeps. */
const MAX_MESSAGES = 400
const MAX_TOOLS = 64
/** The desktop gives up at 60 s; answer before it does. */
export const UPSTREAM_TIMEOUT_MS = 55_000

/* ------------------------------------------------------------ rate limit */

/** Requests one device may make in any sixty seconds. */
export const RATE_PER_MINUTE = 30
const WINDOW_MS = 60_000

/*
 * Kept in this process's memory. The site runs as a single instance, so one
 * map sees every request; a restart forgets the window, which only ever lets a
 * device through early. Credits, not this, are what bound the spend.
 */
const hits = new Map<string, number[]>()

export function rateLimit(deviceId: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
  const recent = (hits.get(deviceId) ?? []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= RATE_PER_MINUTE) {
    hits.set(deviceId, recent)
    return { ok: false, retryAfter: Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000)) }
  }
  recent.push(now)
  hits.set(deviceId, recent)
  // Drop devices that have gone quiet, so the map cannot grow without bound.
  if (hits.size > 5000) {
    for (const [id, times] of hits) if (!times.some((t) => now - t < WINDOW_MS)) hits.delete(id)
  }
  return { ok: true }
}

/** For tests. */
export const resetRateLimits = (): void => hits.clear()

/* --------------------------------------------------------------- refusals */

export interface Refusal {
  status: number
  code: string
  error: string
  retryAfter?: number
}

export const REFUSE = {
  signedOut: { status: 401, code: 'signed_out', error: 'Sign in again to use AutoSermon Cloud.' },
  inactive: {
    status: 403,
    code: 'inactive',
    error: 'Your AutoSermon subscription is inactive; update billing in the workspace.'
  },
  unavailable: {
    status: 503,
    code: 'unavailable',
    error: 'AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.'
  },
  unreadable: { status: 400, code: 'bad_request', error: 'The AI request could not be read.' },
  streaming: { status: 400, code: 'bad_request', error: 'AutoSermon Cloud does not stream; send the request without stream.' },
  tooLarge: {
    status: 413,
    code: 'too_large',
    error: 'That request is too large for AutoSermon Cloud; use an image under 4 MB.'
  },
  upstream: {
    status: 502,
    code: 'upstream',
    error: 'AutoSermon Cloud could not get an answer; try again in a moment.'
  },
  busy: { status: 503, code: 'busy', error: 'AutoSermon Cloud is busy; try again in a moment.' },
  timeout: { status: 504, code: 'timeout', error: 'AutoSermon Cloud took too long to answer; try again.' }
} satisfies Record<string, Refusal>

export const rateLimited = (retryAfter: number): Refusal => ({
  status: 429,
  code: 'rate_limited',
  error: 'Too many AI requests from this computer; try again in a minute.',
  retryAfter
})

/** The cheapest plan on sale above this one, for the "upgrade to …" in a refusal. */
const nextPlanUp = (plan: PlanId): PlanDef | null => {
  for (let i = PLAN_IDS.indexOf(plan) + 1; i < PLAN_IDS.length; i++) {
    if (PLANS[PLAN_IDS[i]].available) return PLANS[PLAN_IDS[i]]
  }
  return null
}

/** Same words as the desktop's `creditsSpentMessage`, so either side can say it. */
export const creditsSpent = (plan: PlanId): string => {
  const def = PLANS[plan]
  const up = nextPlanUp(plan)
  const window = `This ${def.limits.creditPeriod}’s AI credits are used up`
  return up
    ? `${window}; upgrade to ${up.name} or add an AI provider key.`
    : `${window}; add an AI provider key to keep going.`
}

/** Plan features a request can name in `x-autosermon-feature`. */
const FEATURE_LABELS: Record<string, string> = {
  recapSlides: 'Sermon recap slides'
}

/* ------------------------------------------------------------- the account */

export interface CloudAccess {
  plan: PlanId
  /** Credits used in the current window, before this request. */
  used: number
  allowance: number
}

/**
 * Whether this device may spend the account's AI credits right now.
 *
 * Three queries: the subscription, the account's signed-in devices, and this
 * window's credit total. The device check is on the EFFECTIVE plan, like the
 * sign-in cap in activateDevice: after a downgrade the machines already signed
 * in keep working locally, but only the oldest ones the plan covers draw on
 * its credits.
 */
export async function cloudAccess(
  session: Session,
  feature: string | null
): Promise<{ ok: true; access: CloudAccess } | { ok: false; refusal: Refusal }> {
  const org = await prisma.organization.findUnique({
    where: { id: session.organizationId },
    include: { subscription: true }
  })
  const billed = fromDbPlan(org?.subscription?.plan ?? 'FREE')
  const { plan, active } = effectivePlanId(billed, org?.subscription?.status ?? 'ACTIVE')
  if (!active) return { ok: false, refusal: REFUSE.inactive }

  const def = PLANS[plan]
  const devices = await prisma.device.findMany({
    where: { organizationId: session.organizationId, revokedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  })
  const rank = devices.findIndex((d) => d.id === session.deviceId)
  if (rank === -1) return { ok: false, refusal: REFUSE.signedOut }
  if (rank >= def.limits.devices) {
    const cap = def.limits.devices
    return {
      ok: false,
      refusal: {
        status: 403,
        code: 'device_limit',
        error: `Your ${def.name} plan covers ${cap} device${cap === 1 ? '' : 's'} for AutoSermon Cloud; sign one out in the workspace or upgrade.`
      }
    }
  }

  // Only a feature some plan sells is checked; anything else is ignored.
  if (feature && (PLANS.pro.features as readonly string[]).includes(feature)) {
    if (!(def.features as readonly string[]).includes(feature)) {
      const needs = PLAN_IDS.map((id) => PLANS[id]).find(
        (p) => p.available && (p.features as readonly string[]).includes(feature)
      )
      const label = FEATURE_LABELS[feature] ?? 'That feature'
      return {
        ok: false,
        refusal: {
          status: 403,
          code: 'upgrade',
          error: `${label} on AutoSermon Cloud need${label.endsWith('s') ? '' : 's'} ${needs?.name ?? 'a higher plan'}; upgrade or add an AI provider key.`
        }
      }
    }
  }

  const period = await prisma.usagePeriod.findFirst({
    where: {
      organizationId: session.organizationId,
      kind: 'AI_CREDIT',
      periodStart: windowStart(def.limits.creditPeriod)
    }
  })
  const used = period?.used ?? 0
  const allowance = def.limits.aiCredits
  if (used >= allowance) {
    return { ok: false, refusal: { status: 402, code: 'credits_spent', error: creditsSpent(plan) } }
  }

  return { ok: true, access: { plan, used, allowance } }
}

/* ----------------------------------------------------------- the request */

const ROLES = new Set(['system', 'user', 'assistant', 'tool'])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Returns the message as sent upstream, or null when it is malformed. */
function cleanMessage(raw: unknown, count: { images: number; chars: number }): Record<string, unknown> | null {
  if (!isRecord(raw) || typeof raw.role !== 'string' || !ROLES.has(raw.role)) return null
  const out: Record<string, unknown> = { role: raw.role }

  const content = raw.content
  if (typeof content === 'string') {
    out.content = content
    count.chars += content.length
  } else if (content === null || content === undefined) {
    out.content = null
  } else if (Array.isArray(content)) {
    const parts: Record<string, unknown>[] = []
    for (const part of content) {
      if (!isRecord(part)) return null
      if (part.type === 'text' && typeof part.text === 'string') {
        parts.push({ type: 'text', text: part.text })
        count.chars += part.text.length
      } else if (part.type === 'image_url' && isRecord(part.image_url) && typeof part.image_url.url === 'string') {
        const url = part.image_url.url
        if (!url.startsWith('data:image/') && !url.startsWith('https://')) return null
        parts.push({ type: 'image_url', image_url: { url } })
        count.images += 1
      } else {
        return null
      }
    }
    out.content = parts
  } else {
    return null
  }

  if (raw.role === 'assistant' && Array.isArray(raw.tool_calls)) {
    const calls: Record<string, unknown>[] = []
    for (const call of raw.tool_calls) {
      if (!isRecord(call) || !isRecord(call.function) || typeof call.function.name !== 'string') return null
      calls.push({
        id: typeof call.id === 'string' ? call.id : `call_${calls.length}`,
        type: 'function',
        function: {
          name: call.function.name,
          arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}'
        }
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

export interface Upstream {
  body: Record<string, unknown>
  images: number
  /** Characters of text sent, for estimating usage if DigitalOcean reports none. */
  chars: number
}

/**
 * Rebuilds the client's chat body from the fields Cloud allows.
 *
 * Built afresh rather than passed through: `model` is ours to choose, `stream`
 * is refused, the answer length is capped, and nothing else a client adds
 * (logit bias, n, provider-specific extras) reaches the paid endpoint.
 */
export function buildUpstream(raw: unknown): { ok: true; upstream: Upstream } | { ok: false; refusal: Refusal } {
  if (!isRecord(raw)) return { ok: false, refusal: REFUSE.unreadable }
  if (raw.stream === true) return { ok: false, refusal: REFUSE.streaming }
  if (!Array.isArray(raw.messages) || raw.messages.length === 0 || raw.messages.length > MAX_MESSAGES) {
    return { ok: false, refusal: REFUSE.unreadable }
  }

  const count = { images: 0, chars: 0 }
  const messages: Record<string, unknown>[] = []
  for (const m of raw.messages) {
    const clean = cleanMessage(m, count)
    if (!clean) return { ok: false, refusal: REFUSE.unreadable }
    messages.push(clean)
  }

  const asked = Number(raw.max_completion_tokens ?? raw.max_tokens)
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), MAX_OUTPUT_TOKENS) : DEFAULT_OUTPUT_TOKENS

  const body: Record<string, unknown> = {
    model: count.images > 0 ? visionModel() : chatModel(),
    messages,
    max_completion_tokens: limit,
    stream: false
  }

  if (typeof raw.temperature === 'number' && Number.isFinite(raw.temperature)) {
    body.temperature = Math.min(1, Math.max(0, raw.temperature))
  }

  if (Array.isArray(raw.tools) && raw.tools.length) {
    if (raw.tools.length > MAX_TOOLS) return { ok: false, refusal: REFUSE.unreadable }
    const tools: Record<string, unknown>[] = []
    for (const t of raw.tools) {
      if (!isRecord(t) || !isRecord(t.function) || typeof t.function.name !== 'string') {
        return { ok: false, refusal: REFUSE.unreadable }
      }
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

  if (isRecord(raw.response_format) && raw.response_format.type === 'json_object') {
    body.response_format = { type: 'json_object' }
  }

  const effort = reasoningEffort()
  if (effort) body.reasoning_effort = effort

  return { ok: true, upstream: { body, images: count.images, chars: count.chars } }
}

/* ------------------------------------------------------------- the answer */

export interface Answer {
  json: Record<string, unknown>
  prompt: number
  completion: number
}

/**
 * Token counts from DigitalOcean's answer.
 *
 * A reply without them is still charged: text at about four characters a
 * token, and a thousand tokens for each image, which is roughly what a photo
 * of a run sheet costs.
 */
export function usageOf(json: Record<string, unknown>, sent: Upstream): { prompt: number; completion: number } {
  const usage = isRecord(json.usage) ? json.usage : null
  const prompt = Number(usage?.prompt_tokens)
  const completion = Number(usage?.completion_tokens)
  if (Number.isFinite(prompt) && Number.isFinite(completion) && prompt >= 0 && completion >= 0) {
    return { prompt, completion }
  }
  const choice = Array.isArray(json.choices) && isRecord(json.choices[0]) ? json.choices[0] : null
  const message = choice && isRecord(choice.message) ? choice.message : null
  const text = typeof message?.content === 'string' ? message.content : ''
  const calls = message?.tool_calls ? JSON.stringify(message.tool_calls).length : 0
  return {
    prompt: Math.ceil(sent.chars / 4) + sent.images * 1000,
    completion: Math.ceil((text.length + calls) / 4)
  }
}

/**
 * Tries after a refusal in passing, and the wait before each (times the try).
 *
 * DigitalOcean answers about one call in ten with a bare 403 "Forbidden" in
 * plain text, and the same call sent again is answered: 21 of 21 in the
 * assistant's evaluation. A real refusal of the key comes as the API's own
 * JSON, and is never sent again.
 */
const PASSING_REFUSAL_RETRIES = 2
const PASSING_REFUSAL_GAP_MS = 400

/**
 * One POST to DigitalOcean. Returns the parsed answer, or the refusal to send.
 *
 * package.json pins Node 22 for this fetch: from Node 26 it speaks HTTP/2 over
 * one pooled session, and a single corrupt TLS record (BAD_RECORD_MAC) leaves
 * that session dead, so every later request fails until the server restarts.
 */
async function post(
  key: string,
  body: Record<string, unknown>
): Promise<
  { ok: true; json: Record<string, unknown> } | { ok: false; status: number; detail: string; refusal: Refusal; passing?: boolean }
> {
  let res: Response
  try {
    res = await fetch(DO_CHAT_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    })
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    return { ok: false, status: 0, detail: timedOut ? 'timeout' : 'network', refusal: timedOut ? REFUSE.timeout : REFUSE.upstream }
  }

  const text = await res.text().catch(() => '')
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }

  if (!res.ok) {
    // The error's own wording can quote the request, so only its shape is
    // kept for the log and the retry decision below.
    const err = isRecord(json) && isRecord(json.error) ? json.error : isRecord(json) ? json : {}
    const message = typeof err.message === 'string' ? err.message : ''
    const detail = [err.type, err.code, /reasoning/i.test(message) ? 'reasoning' : '']
      .filter((v) => typeof v === 'string' && v)
      .join(' ')
    const refusal = res.status === 429 || res.status === 503 ? REFUSE.busy : REFUSE.upstream
    const passing = res.status === 403 && !isRecord(json)
    return { ok: false, status: res.status, detail: passing ? 'forbidden, not from the API' : detail, refusal, passing }
  }
  if (!isRecord(json)) return { ok: false, status: res.status, detail: 'unparsable', refusal: REFUSE.upstream }
  return { ok: true, json }
}

/**
 * Sends the request to DigitalOcean.
 *
 * A 400 that names reasoning is retried once without the reasoning field: a
 * model that cannot turn thinking off would otherwise refuse every request,
 * and thinking on is still an answer. A refusal in passing is sent again.
 */
export async function complete(
  key: string,
  sent: Upstream
): Promise<{ ok: true; answer: Answer } | { ok: false; refusal: Refusal }> {
  let body = sent.body
  let result = await post(key, body)
  if (!result.ok && result.status === 400 && 'reasoning_effort' in body && result.detail.includes('reasoning')) {
    const { reasoning_effort: _dropped, ...rest } = body
    body = rest
    result = await post(key, body)
  }
  for (let attempt = 1; attempt <= PASSING_REFUSAL_RETRIES && !result.ok && result.passing; attempt++) {
    console.warn(`ai: DigitalOcean refused in passing; sending again (${attempt} of ${PASSING_REFUSAL_RETRIES})`)
    await new Promise((resolve) => setTimeout(resolve, PASSING_REFUSAL_GAP_MS * attempt))
    result = await post(key, body)
  }
  if (!result.ok) {
    console.warn(`ai: DigitalOcean answered ${result.status || 'nothing'} (${result.detail || 'no detail'})`)
    return { ok: false, refusal: result.refusal }
  }
  const { prompt, completion } = usageOf(result.json, sent)
  return { ok: true, answer: { json: result.json, prompt, completion } }
}
