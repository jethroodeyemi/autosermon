/**
 * AutoSermon Cloud AI, from the route handler down, with the database and
 * DigitalOcean both stood in.
 *
 * Unlike the gateway suites this needs no dev server and no Postgres: the
 * handler is called directly, `@/lib/db` is an in-memory fake that answers the
 * handful of queries the route makes, and `fetch` is replaced so nothing ever
 * reaches the paid endpoint. What is under test is the part that spends money:
 * who may, how much, on which model, and what gets charged afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/* ------------------------------------------------------- database fake */

interface Org {
  id: string
  subscription: { plan: 'FREE' | 'STANDARD' | 'PRO'; status: string } | null
}
interface DeviceRow {
  id: string
  organizationId: string
  createdAt: Date
  revokedAt: Date | null
}
interface PeriodRow {
  organizationId: string
  kind: string
  periodStart: Date
  used: number
  allowance: number
}

const db = vi.hoisted(() => {
  const state = {
    orgs: new Map<string, Org>(),
    sessions: new Map<string, { userId: string; organizationId: string; deviceId: string }>(),
    devices: [] as DeviceRow[],
    periods: [] as PeriodRow[],
    events: [] as Array<Record<string, unknown>>,
    /** The PlanTier rows, as the owner left them. */
    tiers: [] as Array<Record<string, unknown>>
  }
  const samePeriod = (p: PeriodRow, where: { organizationId: string; kind: string; periodStart: Date }): boolean =>
    p.organizationId === where.organizationId &&
    p.kind === where.kind &&
    p.periodStart.getTime() === where.periodStart.getTime()

  const prisma = {
    deviceSession: {
      findUnique: async ({ where }: { where: { accessHash: string } }) => {
        const s = state.sessions.get(where.accessHash)
        if (!s) return null
        return {
          ...s,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86_400_000),
          accessExpiresAt: new Date(Date.now() + 600_000)
        }
      }
    },
    organization: {
      findUnique: async ({ where }: { where: { id: string } }) => state.orgs.get(where.id) ?? null
    },
    user: {
      findUnique: async () => ({ email: 'media@church.test' })
    },
    device: {
      findMany: async ({ where }: { where: { organizationId: string } }) =>
        state.devices
          .filter((d) => d.organizationId === where.organizationId && !d.revokedAt)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((d) => ({ id: d.id })),
      count: async ({ where }: { where: { organizationId: string } }) =>
        state.devices.filter((d) => d.organizationId === where.organizationId && !d.revokedAt).length
    },
    usagePeriod: {
      findFirst: async ({ where }: { where: { organizationId: string; kind: string; periodStart: Date } }) =>
        state.periods.find((p) => samePeriod(p, where)) ?? null,
      upsert: async (args: {
        where: { organizationId_kind_periodStart: { organizationId: string; kind: string; periodStart: Date } }
        update: { used: { increment: number } }
        create: PeriodRow
      }) => {
        const found = state.periods.find((p) => samePeriod(p, args.where.organizationId_kind_periodStart))
        if (found) found.used += args.update.used.increment
        else state.periods.push({ ...args.create })
      }
    },
    usageEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.events.push(data)
      }
    },
    planTier: {
      findMany: async () => state.tiers.map((t) => ({ ...t }))
    },
    $transaction: async (fn: (tx: unknown) => Promise<void>) => fn(prisma)
  }
  return { state, prisma }
})

vi.mock('@/lib/db', () => ({ prisma: db.prisma }))

import { POST as chat } from '@/app/api/v1/ai/chat/route'
import { GET as models } from '@/app/api/v1/ai/models/route'
import {
  DEFAULT_MODEL,
  DEFAULT_OUTPUT_TOKENS,
  DO_CHAT_URL,
  INPUT_TOKENS_PER_CREDIT,
  MAX_OUTPUT_TOKENS,
  OUTPUT_TOKEN_WEIGHT,
  RATE_PER_MINUTE,
  creditsFor,
  resetRateLimits
} from '@/lib/ai'
import { sha256 } from '@/lib/gateway'
import { invalidatePlanCatalog } from '@/lib/plan-catalog'
import { PLAN_SEED } from '@/lib/plan-seed'
import { windowStart, type Period } from '@/lib/plans'

/* --------------------------------------------------------------- helpers */

const KEY = 'do-test-key-not-real'

/** The seeded tiers' figures, which is what the stand-in table holds unless a test changes it. */
const TIER = Object.fromEntries(
  PLAN_SEED.map((t) => [
    t.id,
    {
      price: t.priceMonthly / 100,
      aiCredits: t.aiCredits,
      creditPeriod: t.creditPeriod.toLowerCase() as Period
    }
  ])
) as Record<'free' | 'standard' | 'pro' | 'scale', { price: number; aiCredits: number; creditPeriod: Period }>

/** Switches a tier off in the stand-in table, the way the owner would by hand. */
const switchOff = (id: string): void => {
  db.state.tiers = db.state.tiers.map((t) => (t.id === id ? { ...t, active: false } : t))
  invalidatePlanCatalog()
}

/** Signs a device in on an organization and returns its bearer token. */
function device(
  orgId: string,
  plan: 'FREE' | 'STANDARD' | 'PRO' = 'STANDARD',
  opts: { status?: string; deviceId?: string; createdAt?: Date } = {}
): string {
  if (!db.state.orgs.has(orgId)) {
    db.state.orgs.set(orgId, { id: orgId, subscription: { plan, status: opts.status ?? 'ACTIVE' } })
  }
  const deviceId = opts.deviceId ?? `${orgId}-device-${db.state.devices.length}`
  db.state.devices.push({ id: deviceId, organizationId: orgId, createdAt: opts.createdAt ?? new Date(), revokedAt: null })
  const token = `token-${deviceId}`
  db.state.sessions.set(sha256(token), { userId: `${orgId}-user`, organizationId: orgId, deviceId })
  return token
}

const creditPeriod = (orgId: string): PeriodRow | undefined => {
  const org = db.state.orgs.get(orgId)!
  const plan = org.subscription?.plan === 'PRO' ? 'pro' : org.subscription?.plan === 'STANDARD' ? 'standard' : 'free'
  const start = windowStart(TIER[plan].creditPeriod)
  return db.state.periods.find((p) => p.organizationId === orgId && p.kind === 'AI_CREDIT' && p.periodStart.getTime() === start.getTime())
}

const spend = (orgId: string, plan: 'free' | 'standard' | 'pro', used: number): void => {
  db.state.periods.push({
    organizationId: orgId,
    kind: 'AI_CREDIT',
    periodStart: windowStart(TIER[plan].creditPeriod),
    used,
    allowance: TIER[plan].aiCredits
  })
}

const request = (token: string | null, body: unknown, headers: Record<string, string> = {}): Request =>
  new Request('http://localhost/api/v1/ai/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  })

const hello = { messages: [{ role: 'user', content: 'Two lines about grace.' }] }

/** What DigitalOcean answers unless a test says otherwise. */
const doAnswer = (usage: { prompt_tokens: number; completion_tokens: number } | null = { prompt_tokens: 1500, completion_tokens: 300 }) => ({
  id: 'chatcmpl-test',
  object: 'chat.completion',
  model: DEFAULT_MODEL,
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Grace upon grace.' } }],
  ...(usage ? { usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens } } : {})
})

let upstream: ReturnType<typeof vi.fn>
/** Bodies DigitalOcean was sent, parsed. */
const sent = (): Array<Record<string, unknown>> =>
  upstream.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>)

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  db.state.orgs.clear()
  db.state.sessions.clear()
  db.state.devices.length = 0
  db.state.periods.length = 0
  db.state.events.length = 0
  db.state.tiers = PLAN_SEED.map((t) => ({ ...t, createdAt: new Date(), updatedAt: new Date() }))
  invalidatePlanCatalog()
  resetRateLimits()
  vi.stubEnv('DO_INFERENCE_KEY', KEY)
  vi.stubEnv('DO_INFERENCE_MODEL', '')
  vi.stubEnv('DO_INFERENCE_VISION_MODEL', '')
  upstream = vi.fn(async () => reply(200, doAnswer()))
  vi.stubGlobal('fetch', upstream)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/* ------------------------------------------------------------------ auth */

describe('who may ask', () => {
  it('refuses a request with no token, and never reaches DigitalOcean', async () => {
    const res = await chat(request(null, hello))
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ ok: false, code: 'signed_out' })
    expect(upstream).not.toHaveBeenCalled()
  })

  it('refuses a token no device holds', async () => {
    device('org-a')
    const res = await chat(request('token-somebody-else', hello))
    expect(res.status).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('answers a signed-in device with the server’s key, not anything the client sent', async () => {
    const token = device('org-a')
    const res = await chat(request(token, hello, { 'x-api-key': 'client-key' }))
    expect(res.status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(1)
    const [url, init] = upstream.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(DO_CHAT_URL)
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
    const body = await res.json()
    expect(body.choices[0].message.content).toBe('Grace upon grace.')
  })

  it('is unavailable, and says so, when the deployment has no model access key', async () => {
    vi.stubEnv('DO_INFERENCE_KEY', '')
    const token = device('org-a')
    const res = await chat(request(token, hello))
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('unavailable')
    expect(upstream).not.toHaveBeenCalled()
  })
})

/* ------------------------------------------------------------ the request */

describe('what is sent upstream', () => {
  it('pins the model server-side whatever the client asks for', async () => {
    const token = device('org-a')
    await chat(request(token, { ...hello, model: 'anthropic-claude-opus-5.5' }))
    expect(sent()[0].model).toBe(DEFAULT_MODEL)
  })

  it('caps the answer length, and gives a request that names none the default', async () => {
    const token = device('org-a')
    await chat(request(token, { ...hello, max_tokens: 1_000_000 }))
    await chat(request(token, { ...hello, max_completion_tokens: 500 }))
    await chat(request(token, hello))
    const [big, small, none] = sent()
    expect(big.max_completion_tokens).toBe(MAX_OUTPUT_TOKENS)
    expect(small.max_completion_tokens).toBe(500)
    expect(none.max_completion_tokens).toBe(DEFAULT_OUTPUT_TOKENS)
    expect(big).not.toHaveProperty('max_tokens')
  })

  it('passes tools, tool turns, images and JSON mode through', async () => {
    const token = device('org-a')
    const png = 'data:image/png;base64,iVBORw0KGgo='
    await chat(
      request(token, {
        messages: [
          { role: 'system', content: 'You run the app.' },
          { role: 'user', content: [{ type: 'text', text: 'Read this.' }, { type: 'image_url', image_url: { url: png } }] },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'show_verse', arguments: '{"ref":"John 3:16"}' } }]
          },
          { role: 'tool', content: '{"ok":true}', tool_call_id: 'call_1', name: 'show_verse' }
        ],
        tools: [{ type: 'function', function: { name: 'show_verse', description: 'Shows a verse', parameters: { type: 'object' } } }],
        tool_choice: 'auto',
        response_format: { type: 'json_object' },
        temperature: 0.2
      })
    )
    const body = sent()[0]
    const messages = body.messages as Array<Record<string, unknown>>
    expect(messages).toHaveLength(4)
    expect((messages[1].content as Array<Record<string, unknown>>)[1]).toEqual({ type: 'image_url', image_url: { url: png } })
    expect(messages[2].tool_calls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'show_verse', arguments: '{"ref":"John 3:16"}' } }
    ])
    expect(messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'call_1' })
    expect(body.tools).toEqual([
      { type: 'function', function: { name: 'show_verse', description: 'Shows a verse', parameters: { type: 'object' } } }
    ])
    expect(body.tool_choice).toBe('auto')
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.temperature).toBe(0.2)
  })

  it('sends an image request to the vision model when a deployment names one', async () => {
    vi.stubEnv('DO_INFERENCE_VISION_MODEL', 'nemotron-nano-12b-v2-vl')
    const token = device('org-a')
    await chat(
      request(token, {
        messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }]
      })
    )
    await chat(request(token, hello))
    expect(sent().map((b) => b.model)).toEqual(['nemotron-nano-12b-v2-vl', DEFAULT_MODEL])
  })

  it('drops everything a client adds beyond the fields Cloud allows', async () => {
    const token = device('org-a')
    await chat(request(token, { ...hello, n: 8, logit_bias: { 50256: 100 }, user: 'x', seed: 4 }))
    const body = sent()[0]
    for (const field of ['n', 'logit_bias', 'user', 'seed']) expect(body).not.toHaveProperty(field)
    expect(body.stream).toBe(false)
    // Thinking is billed as output and slows live calls; it is off by default.
    expect(body.reasoning_effort).toBe('none')
  })

  it('refuses streaming, malformed bodies and oversized ones without spending', async () => {
    const token = device('org-a')
    const cases: Array<[unknown, number]> = [
      [{ ...hello, stream: true }, 400],
      ['not json', 400],
      [{ messages: [] }, 400],
      [{ messages: [{ role: 'wizard', content: 'hi' }] }, 400],
      [{ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'file:///etc/passwd' } }] }] }, 400],
      [{ messages: [{ role: 'user', content: 'x'.repeat(9 * 1024 * 1024) }] }, 413]
    ]
    for (const [body, status] of cases) {
      const res = await chat(request(token, body))
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(status)
    }
    expect(upstream).not.toHaveBeenCalled()
    expect(db.state.events).toHaveLength(0)
  })

  it('retries once without the reasoning field when the model refuses it', async () => {
    const token = device('org-a')
    upstream
      .mockResolvedValueOnce(reply(400, { error: { type: 'invalid_request_error', message: 'reasoning_effort none is not supported' } }))
      .mockResolvedValueOnce(reply(200, doAnswer()))
    const res = await chat(request(token, hello))
    expect(res.status).toBe(200)
    const [first, second] = sent()
    expect(first.reasoning_effort).toBe('none')
    expect(second).not.toHaveProperty('reasoning_effort')
  })

  it('sends again a bare "Forbidden" that is not from the API, and charges the answer once', async () => {
    const token = device('org-a')
    const forbidden = (): Response => new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain' } })
    upstream.mockResolvedValueOnce(forbidden()).mockResolvedValueOnce(forbidden()).mockResolvedValueOnce(reply(200, doAnswer()))
    const res = await chat(request(token, hello))
    expect(res.status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(3)
    const [first, , third] = sent()
    expect(third).toEqual(first)
    expect(db.state.events).toHaveLength(1)
  })

  it('gives up after three refusals in passing, and never sends again a refusal the API wrote', async () => {
    const token = device('org-a')
    upstream.mockImplementation(async () => new Response('Forbidden', { status: 403 }))
    const res = await chat(request(token, hello))
    expect(res.status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(3)

    upstream.mockClear()
    upstream.mockImplementation(async () => reply(403, { error: { type: 'permission_denied', message: 'key not allowed' } }))
    const refused = await chat(request(token, hello))
    expect(refused.status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(db.state.events).toHaveLength(0)
  })
})

/* ------------------------------------------------------------- metering */

describe('what gets charged', () => {
  it('charges input at 1,000 tokens a credit and output at 250', () => {
    expect(INPUT_TOKENS_PER_CREDIT).toBe(1000)
    expect(OUTPUT_TOKEN_WEIGHT).toBe(4)
    expect(creditsFor({ prompt: 1000, completion: 0 })).toBe(1)
    expect(creditsFor({ prompt: 0, completion: 250 })).toBe(1)
    expect(creditsFor({ prompt: 1500, completion: 300 })).toBe(3) // (1500 + 1200) / 1000, rounded up
    expect(creditsFor({ prompt: 5000, completion: 1000 })).toBe(9)
    // Every request costs something, and nonsense costs the floor.
    expect(creditsFor({ prompt: 3, completion: 1 })).toBe(1)
    expect(creditsFor({ prompt: Number.NaN, completion: -5 })).toBe(1)
  })

  it('keeps every plan, spent to the last credit, well under its price', () => {
    // GLM-5.3 Flash on DigitalOcean: $0.15 / 1M input, $0.50 / 1M output.
    const worstPerCredit = Math.max(
      (INPUT_TOKENS_PER_CREDIT * 0.15) / 1e6,
      ((INPUT_TOKENS_PER_CREDIT / OUTPUT_TOKEN_WEIGHT) * 0.5) / 1e6
    )
    expect(worstPerCredit).toBeCloseTo(0.00015, 8)
    expect(TIER.standard.aiCredits * worstPerCredit).toBeCloseTo(2.25, 5)
    expect(TIER.pro.aiCredits * worstPerCredit).toBeCloseTo(6, 5)
    for (const id of ['standard', 'pro'] as const) {
      expect(TIER[id].aiCredits * worstPerCredit).toBeLessThan(TIER[id].price * 0.25)
    }
    // Free is weekly: about 4.33 windows a month.
    expect(((TIER.free.aiCredits * 52) / 12) * worstPerCredit).toBeLessThan(0.15)
  })

  it('records the credits DigitalOcean’s token counts come to, and tells the app its new total', async () => {
    const token = device('org-a', 'STANDARD')
    spend('org-a', 'standard', 100)
    const res = await chat(request(token, hello))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.autosermon).toEqual({ credits: 3, used: 103, allowance: 15_000 })
    expect(creditPeriod('org-a')?.used).toBe(103)
    expect(db.state.events).toHaveLength(1)
    expect(db.state.events[0]).toMatchObject({ kind: 'AI_CREDIT', quantity: 3, source: `do:${DEFAULT_MODEL}` })
  })

  it('stores a count, not the conversation', async () => {
    const token = device('org-a')
    await chat(request(token, { messages: [{ role: 'user', content: 'A confidential prayer request' }] }))
    const stored = JSON.stringify([db.state.events, db.state.periods])
    expect(stored).not.toContain('confidential')
    expect(stored).not.toContain('Grace upon grace')
  })

  it('still charges when DigitalOcean reports no usage, from the text and images sent', async () => {
    const token = device('org-a')
    upstream.mockResolvedValueOnce(reply(200, doAnswer(null)))
    const res = await chat(
      request(token, {
        messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(4000) }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } }] }]
      })
    )
    // 1,000 tokens of text + 1,000 for the image, and a short answer.
    expect((await res.json()).autosermon.credits).toBe(creditsFor({ prompt: 2000, completion: Math.ceil('Grace upon grace.'.length / 4) }))
  })

  it('charges nothing when DigitalOcean fails', async () => {
    const token = device('org-a')
    upstream.mockResolvedValue(reply(500, { error: { message: 'boom' } }))
    const res = await chat(request(token, hello))
    expect(res.status).toBe(502)
    expect((await res.json()).code).toBe('upstream')
    expect(db.state.events).toHaveLength(0)
  })

  it('reads a DigitalOcean rate limit as busy, not as a fault in the request', async () => {
    const token = device('org-a')
    upstream.mockResolvedValue(reply(429, { error: { message: 'slow down' } }))
    const res = await chat(request(token, hello))
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('busy')
  })
})

/* ------------------------------------------------------------- refusals */

describe('who is refused, and why', () => {
  it('refuses a spent allowance before spending anything, and names the way out', async () => {
    const token = device('org-free', 'FREE')
    spend('org-free', 'free', 200)
    const res = await chat(request(token, hello))
    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.code).toBe('credits_spent')
    expect(body.error).toBe('This week’s AI credits are used up; upgrade to Standard or add an AI provider key.')
    expect(upstream).not.toHaveBeenCalled()
  })

  it('offers no upgrade to a spent Pro account, only its own key', async () => {
    const token = device('org-pro', 'PRO')
    spend('org-pro', 'pro', 40_000)
    const body = await (await chat(request(token, hello))).json()
    expect(body.error).toBe('This month’s AI credits are used up; add an AI provider key to keep going.')
  })

  it('lets the last credit be spent', async () => {
    const token = device('org-free', 'FREE')
    spend('org-free', 'free', 199)
    expect((await chat(request(token, hello))).status).toBe(200)
  })

  it('refuses an account whose subscription is not active', async () => {
    const token = device('org-late', 'PRO', { status: 'PAST_DUE' })
    const res = await chat(request(token, hello))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({
      code: 'inactive',
      error: 'Your AutoSermon subscription is inactive; update billing in the workspace.'
    })
    expect(upstream).not.toHaveBeenCalled()
  })

  it('refuses a device past the plan’s cap, and serves the ones it covers', async () => {
    const older = device('org-free', 'FREE', { createdAt: new Date('2026-01-01') })
    const newer = device('org-free', 'FREE', { createdAt: new Date('2026-06-01') })
    const refused = await chat(request(newer, hello))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({
      code: 'device_limit',
      error: 'Your Free plan covers 1 device for AutoSermon Cloud; sign one out in the workspace or upgrade.'
    })
    expect((await chat(request(older, hello))).status).toBe(200)
  })

  it('keeps recap slides on Cloud a Pro feature', async () => {
    const standard = device('org-std', 'STANDARD')
    const pro = device('org-pro', 'PRO')
    const onStandard = await chat(request(standard, hello, { 'x-autosermon-feature': 'recapSlides' }))
    expect(onStandard.status).toBe(403)
    expect(await onStandard.json()).toMatchObject({ code: 'upgrade' })
    expect((await chat(request(pro, hello, { 'x-autosermon-feature': 'recapSlides' }))).status).toBe(200)
    // A feature no plan sells is not a lock.
    expect((await chat(request(standard, hello, { 'x-autosermon-feature': 'whatever' }))).status).toBe(200)
  })

  it(`allows ${RATE_PER_MINUTE} requests a minute from one device, and no more`, async () => {
    const token = device('org-pro', 'PRO')
    const other = device('org-pro', 'PRO')
    for (let i = 0; i < RATE_PER_MINUTE; i++) {
      expect((await chat(request(token, hello))).status, `request ${i + 1}`).toBe(200)
    }
    const limited = await chat(request(token, hello))
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await limited.json()).code).toBe('rate_limited')
    expect(upstream).toHaveBeenCalledTimes(RATE_PER_MINUTE)
    // The limit is per device, not per account.
    expect((await chat(request(other, hello))).status).toBe(200)
  })
})

/* -------------------------------------------------- a tier switched off */

describe('with Standard switched off', () => {
  it('names the next tier still on sale when the credits run out', async () => {
    switchOff('standard')
    const token = device('org-free', 'FREE')
    spend('org-free', 'free', 200)
    const body = await (await chat(request(token, hello))).json()
    expect(body.error).toBe('This week’s AI credits are used up; upgrade to Pro or add an AI provider key.')
  })

  it('goes on serving a church already on Standard, on Standard’s allowance', async () => {
    switchOff('standard')
    const token = device('org-std', 'STANDARD')
    spend('org-std', 'standard', 100)
    const res = await chat(request(token, hello))
    expect(res.status).toBe(200)
    expect((await res.json()).autosermon).toEqual({ credits: 3, used: 103, allowance: 15_000 })
    // Its second seat still counts: a switched-off tier keeps its limits.
    const second = device('org-std', 'STANDARD')
    expect((await chat(request(second, hello))).status).toBe(200)
  })

})

describe('with Pro switched off', () => {
  it('keeps recap slides for a church on Pro, and names no tier to anyone else', async () => {
    switchOff('pro')
    const pro = device('org-pro', 'PRO')
    expect((await chat(request(pro, hello, { 'x-autosermon-feature': 'recapSlides' }))).status).toBe(200)

    const standard = device('org-std', 'STANDARD')
    const res = await chat(request(standard, hello, { 'x-autosermon-feature': 'recapSlides' }))
    expect(res.status).toBe(403)
    // No tier on sale has it any more, so there is no tier to name.
    expect((await res.json()).error).toBe(
      'Sermon recap slides on AutoSermon Cloud need a higher plan; upgrade or add an AI provider key.'
    )
  })

  it('offers a spent Standard account no upgrade, only its own key', async () => {
    switchOff('pro')
    const token = device('org-std', 'STANDARD')
    spend('org-std', 'standard', 15_000)
    const body = await (await chat(request(token, hello))).json()
    expect(body.error).toBe('This month’s AI credits are used up; add an AI provider key to keep going.')
  })
})

describe('with a feature taken off every tier', () => {
  it('locks it for every church, as the desktop app does, rather than opening it to all', async () => {
    db.state.tiers = db.state.tiers.map((t) => ({
      ...t,
      features: (t.features as string[]).filter((f) => f !== 'recapSlides')
    }))
    invalidatePlanCatalog()
    for (const [org, plan] of [['org-free', 'FREE'], ['org-pro', 'PRO']] as const) {
      const res = await chat(request(device(org, plan), hello, { 'x-autosermon-feature': 'recapSlides' }))
      expect(res.status, plan).toBe(403)
      expect(await res.json()).toMatchObject({ code: 'upgrade' })
    }
  })
})

/* --------------------------------------------------------------- models */

describe('the model list', () => {
  it('shows one image-capable model and the credits left to a signed-in device', async () => {
    const token = device('org-a', 'STANDARD')
    spend('org-a', 'standard', 250)
    const res = await models(new Request('http://localhost/api/v1/ai/models', { headers: { authorization: `Bearer ${token}` } }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data).toEqual([expect.objectContaining({ id: 'autosermon', vision: true })])
    expect(body.autosermon).toEqual({ used: 250, allowance: 15_000 })
    expect(upstream).not.toHaveBeenCalled()
  })

  it('refuses a device with no token', async () => {
    const res = await models(new Request('http://localhost/api/v1/ai/models'))
    expect(res.status).toBe(401)
  })
})
