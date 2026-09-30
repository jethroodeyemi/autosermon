/**
 * The Bible store's routes, called in-process against the real database.
 *
 * Stripe is mocked in this process, so nothing here reaches it: checkout
 * returns a made-up url, the fee lookup a made-up fee, and webhook events are
 * signed here with a test secret and verified by Stripe's own library, offline.
 * Spaces is mocked too; the text route streams whatever the mock holds.
 *
 * What is under test is what protects the publishers and the churches:
 *   - a purchase is recorded once however often Stripe delivers it, and a
 *     refund takes it back, also idempotently;
 *   - checkout refuses a translation not on sale, and one already owned;
 *   - the text goes only to a computer of a church that owns it, within the
 *     licence's device limit;
 *   - the catalogue never publishes storage detail or a price not yet on sale.
 *
 *   node <scratchpad>/epg/start.mjs      # or docker compose up -d
 *   npx vitest run tests/bible-store.test.ts
 *
 * Skipped whole when the database cannot be reached. Every row it writes is
 * tagged and removed afterwards.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Stripe from 'stripe'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/* ------------------------------------------------------------- the mocks */

const WEBHOOK_SECRET = 'whsec_bible_store_test'
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET

const stripeCalls = vi.hoisted(() => ({
  sessions: [] as Array<Record<string, unknown>>,
  intents: [] as string[]
}))

vi.mock('@/lib/stripe', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/stripe')>()
  // Offline: constructEvent is HMAC arithmetic, and the key is never used to call out.
  const webhooks = new Stripe('sk_test_offline_only').webhooks
  const fake = {
    webhooks,
    customers: { create: async () => ({ id: 'cus_bible_store_test' }) },
    checkout: {
      sessions: {
        create: async (args: Record<string, unknown>) => {
          stripeCalls.sessions.push(args)
          return { id: `cs_test_${stripeCalls.sessions.length}`, url: 'https://checkout.stripe.test/pay/cs_test' }
        }
      }
    },
    paymentIntents: {
      retrieve: async (id: string) => {
        stripeCalls.intents.push(id)
        return {
          id,
          latest_charge: {
            receipt_url: 'https://pay.stripe.test/receipts/1',
            balance_transaction: { fee: 59, currency: 'usd' }
          }
        }
      }
    },
    subscriptions: {
      retrieve: async () => {
        throw new Error('a Bible purchase must not touch subscriptions')
      }
    }
  }
  return { ...real, stripeConfigured: () => true, stripe: () => fake }
})

const object = vi.hoisted(() => ({ body: '' }))
vi.mock('@/lib/spaces', () => ({
  readPrivateObject: async (key: string) =>
    key.startsWith('bibles/') ? new Response(object.body, { headers: { 'content-length': String(Buffer.byteLength(object.body)) } }) : null
}))

const signedInAs = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('@/lib/auth', () => ({ currentUser: async () => signedInAs.user }))

/* ---------------------------------------------------------------- set-up */

const prisma = new PrismaClient()
const up: boolean = await prisma.$queryRaw`SELECT 1`.then(
  () => true,
  () => false
)

const TAG = `bible-store-${Date.now().toString(36)}`
const suffix = Date.now().toString(36).toUpperCase().slice(-7)
/** On sale, one computer per church. */
const ON = `TS${suffix}`
/** Listed, not on sale. */
const OFF = `TO${suffix}`

const TEXT = JSON.stringify({
  translation: { id: ON, name: 'Test Translation', language: 'en' },
  books: [],
  verses: [{ b: 43, c: 3, v: 16, t: 'For God so loved the world, that he gave his only begotten Son' }]
})
const SHA = createHash('sha256').update(TEXT).digest('hex')

interface Church {
  userId: string
  orgId: string
  email: string
  devices: Array<{ id: string; token: string }>
}
const churches: Church[] = []

const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex')

async function church(label: string, devices: number): Promise<Church> {
  const end = new Date(Date.now() + 365 * 86_400_000)
  const email = `${TAG}-${label}@church.test`
  const user = await prisma.user.create({ data: { clerkId: `${TAG}-${label}`, email } })
  const org = await prisma.organization.create({
    data: {
      name: `${label} Church`,
      slug: `${TAG}-${label}`,
      subscription: { create: { plan: 'PRO', status: 'ACTIVE', period: 'MONTHLY', currentPeriodEnd: end } }
    }
  })
  await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } })
  const out: Church = { userId: user.id, orgId: org.id, email, devices: [] }
  for (let i = 0; i < devices; i++) {
    const device = await prisma.device.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        installId: `${TAG}-${label}-${i}`,
        name: `${label} ${i}`,
        platform: 'WINDOWS',
        appVersion: '2.0.16'
      }
    })
    const token = randomBytes(24).toString('base64url')
    await prisma.deviceSession.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        deviceId: device.id,
        hashedToken: sha256(`refresh-${token}`),
        accessHash: sha256(token),
        accessExpiresAt: new Date(Date.now() + 3_600_000),
        expiresAt: end
      }
    })
    out.devices.push({ id: device.id, token })
  }
  churches.push(out)
  return out
}

let buyer: Church
let stranger: Church

beforeAll(async () => {
  if (!up) return
  await prisma.bibleProduct.createMany({
    data: [
      {
        id: ON,
        name: 'Test Translation',
        publisher: 'Test House',
        copyright: 'Test notice. Public-domain text relabelled for tests.',
        price: 1499,
        currency: 'usd',
        royaltyBps: 1500,
        deviceLimit: 1,
        licensedAt: new Date('2026-09-30T00:00:00Z'),
        onSale: true,
        storageKey: `bibles/${ON}/${SHA}.json`,
        textSha256: SHA,
        textBytes: Buffer.byteLength(TEXT),
        verseCount: 1
      },
      // Everything but the licence: listed, and not for sale.
      {
        id: OFF,
        name: 'Unlicensed Translation',
        publisher: 'Some Publisher',
        price: 999,
        royaltyBps: 1000,
        copyright: 'Notice',
        onSale: true,
        storageKey: `bibles/${OFF}/x.json`,
        textSha256: 'x'
      }
    ]
  })
  buyer = await church('buyer', 2)
  stranger = await church('stranger', 1)
  object.body = TEXT
}, 60_000)

afterAll(async () => {
  if (up) {
    const ids = [ON, OFF]
    await prisma.biblePurchase.deleteMany({ where: { productId: { in: ids } } })
    await prisma.bibleInstall.deleteMany({ where: { productId: { in: ids } } })
    await prisma.bibleProduct.deleteMany({ where: { id: { in: ids } } })
    for (const c of churches) {
      await prisma.organization.delete({ where: { id: c.orgId } }).catch(() => undefined)
      await prisma.user.delete({ where: { id: c.userId } }).catch(() => undefined)
    }
  }
  await prisma.$disconnect()
}, 60_000)

beforeEach(() => {
  stripeCalls.sessions.length = 0
  stripeCalls.intents.length = 0
})

/* ------------------------------------------------------------- transport */

const routes = {
  catalogue: () => import('../src/app/api/v1/bibles/route'),
  checkout: () => import('../src/app/api/v1/bibles/checkout/route'),
  workspaceCheckout: () => import('../src/app/api/bibles/checkout/route'),
  text: () => import('../src/app/api/v1/bibles/[id]/text/route'),
  webhook: () => import('../src/app/api/webhooks/stripe/route')
}

const bearer = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {})

async function checkout(id: string, token?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const { POST } = await routes.checkout()
  const res = await POST(
    new Request('http://test/api/v1/bibles/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...bearer(token) },
      body: JSON.stringify({ id })
    })
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

async function text(id: string, token?: string): Promise<Response> {
  const { GET } = await routes.text()
  return GET(new Request(`http://test/api/v1/bibles/${id}/text`, { headers: bearer(token) }), {
    params: Promise.resolve({ id })
  })
}

async function catalogue(token?: string): Promise<Array<Record<string, unknown>>> {
  const { GET } = await routes.catalogue()
  const res = await GET(new Request('http://test/api/v1/bibles', { headers: bearer(token) }))
  const body = (await res.json()) as { translations: Array<Record<string, unknown>> }
  return body.translations
}

/** Posts an event signed as Stripe signs it. */
async function deliver(type: string, object: Record<string, unknown>, id = `evt_${randomBytes(6).toString('hex')}`): Promise<number> {
  const body = JSON.stringify({ id, object: 'event', type, data: { object } })
  const at = Math.floor(Date.now() / 1000)
  const signature = `t=${at},v1=${createHmac('sha256', WEBHOOK_SECRET).update(`${at}.${body}`).digest('hex')}`
  const { POST } = await routes.webhook()
  const res = await POST(
    new Request('http://test/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      body
    })
  )
  return res.status
}

const session = (org: Church, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: `cs_${TAG}_${org.orgId}`,
  object: 'checkout.session',
  mode: 'payment',
  payment_status: 'paid',
  amount_total: 1499,
  currency: 'usd',
  created: Math.floor(Date.now() / 1000),
  client_reference_id: org.orgId,
  payment_intent: `pi_${TAG}_${org.orgId}`,
  subscription: null,
  metadata: { autosermon_kind: 'bible', autosermon_bible: ON, organizationId: org.orgId, userId: org.userId },
  ...over
})

const purchases = (org: Church) => prisma.biblePurchase.findMany({ where: { organizationId: org.orgId, productId: ON } })

/* ================================================================= tests */

describe.skipIf(!up)('the catalogue', () => {
  it('lists every product with public fields only, and prices only what is on sale', async () => {
    const list = await catalogue()
    const on = list.find((t) => t.id === ON)
    const off = list.find((t) => t.id === OFF)
    expect(on).toMatchObject({ onSale: true, price: 1499, currency: 'usd', publisher: 'Test House', deviceLimit: 1 })
    expect(off, 'complete but unlicensed is not on sale').toMatchObject({ onSale: false, price: null })
    for (const t of list) {
      expect(Object.keys(t)).not.toContain('storageKey')
      expect(Object.keys(t)).not.toContain('textSha256')
      expect(t.licence, 'no licence without a device token').toBeUndefined()
    }
  })

  it('with a device token, says what that church holds', async () => {
    const list = await catalogue(stranger.devices[0].token)
    expect(list.find((t) => t.id === ON)).toMatchObject({ licence: 'none', owned: false })
  })
})

describe.skipIf(!up)('checkout', () => {
  it('needs a signed-in computer', async () => {
    expect((await checkout(ON)).status).toBe(401)
  })

  it('refuses a translation that is not on sale, before Stripe is asked anything', async () => {
    const res = await checkout(OFF, buyer.devices[0].token)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('not_on_sale')
    expect(stripeCalls.sessions).toHaveLength(0)
    expect((await checkout('NOPE', buyer.devices[0].token)).status).toBe(404)
  })

  it('opens a one-off payment naming the kind, the translation and the church', async () => {
    const res = await checkout(ON, buyer.devices[0].token)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.url).toBe('https://checkout.stripe.test/pay/cs_test')
    const args = stripeCalls.sessions[0] as {
      mode: string
      client_reference_id: string
      metadata: Record<string, string>
      line_items: Array<{ price_data: { unit_amount: number; currency: string } }>
      payment_intent_data: { metadata: Record<string, string> }
    }
    expect(args.mode).toBe('payment')
    expect(args.client_reference_id).toBe(buyer.orgId)
    expect(args.metadata).toMatchObject({ autosermon_kind: 'bible', autosermon_bible: ON, organizationId: buyer.orgId })
    expect(args.payment_intent_data.metadata.autosermon_bible).toBe(ON)
    expect(args.line_items[0].price_data).toMatchObject({ unit_amount: 1499, currency: 'usd' })
  })

  it('from the workspace, needs a signed-in person and applies the same refusal', async () => {
    const { POST } = await routes.workspaceCheckout()
    const post = (id: string): Promise<Response> =>
      POST(new Request('http://test/api/bibles/checkout', { method: 'POST', body: JSON.stringify({ id }), headers: { 'content-type': 'application/json' } }))
    signedInAs.user = null
    expect((await post(ON)).status).toBe(401)
    signedInAs.user = { id: buyer.userId, email: buyer.email }
    const refused = await post(OFF)
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { code: string }).code).toBe('not_on_sale')
    signedInAs.user = null
  })
})

describe.skipIf(!up)('the webhook', () => {
  it('records a paid checkout once, however often Stripe delivers it', async () => {
    expect(await deliver('checkout.session.completed', session(buyer), 'evt_first')).toBe(200)
    expect(await deliver('checkout.session.completed', session(buyer), 'evt_first')).toBe(200)
    expect(await deliver('checkout.session.async_payment_succeeded', session(buyer))).toBe(200)
    const rows = await purchases(buyer)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'PAID',
      amount: 1499,
      currency: 'usd',
      userId: buyer.userId,
      stripePaymentIntentId: `pi_${TAG}_${buyer.orgId}`,
      stripeFee: 59,
      feeCurrency: 'usd',
      receiptUrl: 'https://pay.stripe.test/receipts/1'
    })
    // The fee was asked for once, for the one purchase recorded.
    expect(stripeCalls.intents).toEqual([`pi_${TAG}_${buyer.orgId}`])
  })

  it('records nothing for a checkout that has not been paid yet', async () => {
    expect(await deliver('checkout.session.completed', session(stranger, { payment_status: 'unpaid' }))).toBe(200)
    expect(await purchases(stranger)).toHaveLength(0)
  })

  it('refuses an event with a bad signature', async () => {
    const { POST } = await routes.webhook()
    const res = await POST(
      new Request('http://test/api/webhooks/stripe', {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=00' },
        body: JSON.stringify({ type: 'checkout.session.completed', data: { object: session(stranger) } })
      })
    )
    expect(res.status).toBe(400)
    expect(await purchases(stranger)).toHaveLength(0)
  })

  it('makes the church an owner, and checkout then refuses to sell it again', async () => {
    const list = await catalogue(buyer.devices[0].token)
    expect(list.find((t) => t.id === ON)).toMatchObject({ licence: 'owned', owned: true })
    const again = await checkout(ON, buyer.devices[0].token)
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('owned')
  })
})

describe.skipIf(!up)('the text', () => {
  it('needs a signed-in computer', async () => {
    expect((await text(ON)).status).toBe(401)
  })

  it('is refused to a church that has not bought it', async () => {
    const res = await text(ON, stranger.devices[0].token)
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe('not_owned')
    expect(await prisma.bibleInstall.count({ where: { organizationId: stranger.orgId } })).toBe(0)
  })

  it('streams to the owner with the recorded hash, and takes a place on the licence', async () => {
    const res = await text(ON, buyer.devices[0].token)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-autosermon-sha256')).toBe(SHA)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.text()
    expect(createHash('sha256').update(body).digest('hex')).toBe(SHA)
    const install = await prisma.bibleInstall.findFirst({ where: { organizationId: buyer.orgId, productId: ON } })
    expect(install?.deviceId).toBe(buyer.devices[0].id)
  })

  it('holds the device limit, and lets a computer that already has a place download again', async () => {
    const second = await text(ON, buyer.devices[1].token)
    expect(second.status).toBe(403)
    expect(((await second.json()) as { code: string; error: string }).code).toBe('device_limit')

    const again = await text(ON, buyer.devices[0].token)
    expect(again.status).toBe(200)
    await again.text()
    const install = await prisma.bibleInstall.findFirst({ where: { organizationId: buyer.orgId, productId: ON } })
    expect(install?.downloads).toBe(2)
  })

  it('frees the place when that computer is signed out in the workspace', async () => {
    await prisma.device.update({ where: { id: buyer.devices[0].id }, data: { revokedAt: new Date() } })
    const second = await text(ON, buyer.devices[1].token)
    expect(second.status).toBe(200)
    await second.text()
  })
})

describe.skipIf(!up)('a refund', () => {
  const charge = (refunded: number, full: boolean): Record<string, unknown> => ({
    id: `ch_${TAG}`,
    object: 'charge',
    amount: 1499,
    amount_refunded: refunded,
    refunded: full,
    payment_intent: `pi_${TAG}_${buyer.orgId}`
  })

  it('keeps a partial refund a sale', async () => {
    expect(await deliver('charge.refunded', charge(500, false))).toBe(200)
    const [row] = await purchases(buyer)
    expect(row).toMatchObject({ status: 'PAID', amountRefunded: 500 })
    expect(row.refundedAt).not.toBeNull()
  })

  it('marks a full refund refunded, idempotently, and takes the licence away', async () => {
    expect(await deliver('charge.refunded', charge(1499, true))).toBe(200)
    const [first] = await purchases(buyer)
    expect(first).toMatchObject({ status: 'REFUNDED', amountRefunded: 1499 })
    expect(await deliver('charge.refunded', charge(1499, true))).toBe(200)
    const [second] = await purchases(buyer)
    expect(second.status).toBe('REFUNDED')
    expect(second.refundedAt?.getTime(), 'a replay does not move the refund date').toBe(first.refundedAt?.getTime())

    const list = await catalogue(buyer.devices[1].token)
    expect(list.find((t) => t.id === ON)).toMatchObject({ licence: 'refunded', owned: false })
    expect((await text(ON, buyer.devices[1].token)).status).toBe(403)
  })

  it('ignores a refund for a charge that is not a Bible purchase', async () => {
    const before = await prisma.biblePurchase.count()
    expect(await deliver('charge.refunded', { ...charge(100, false), payment_intent: 'pi_subscription_elsewhere' })).toBe(200)
    expect(await prisma.biblePurchase.count()).toBe(before)
  })
})
