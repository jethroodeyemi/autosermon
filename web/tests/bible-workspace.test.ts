/**
 * Workspace → Bible translations, as a signed-in church sees it.
 *
 * Needs a running site whose sign-in is the local development identity (no
 * Clerk secret): the test signs in through /api/dev/sign-in, which a Clerk
 * deployment refuses, and skips itself there. Everything it writes — the
 * provisioned person and church, a purchase, a test product — is removed.
 *
 *   NEXT_DIST_DIR=.next-bible CLERK_SECRET_KEY= NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY= npx next dev -p 3150
 *   TEST_BASE_URL=http://localhost:3150 npx vitest run tests/bible-workspace.test.ts
 */
import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BIBLE_SEED } from '../src/lib/bible-seed'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const prisma = new PrismaClient()
const TAG = `bible-ws-${Date.now().toString(36)}`
const EMAIL = `${TAG}@church.test`
const PRODUCT = `TW${Date.now().toString(36).toUpperCase().slice(-7)}`

const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

/** The dev identity's cookie, or null where the site signs in through Clerk. */
const cookie: string | null = up
  ? await fetch(`${BASE}/api/dev/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL })
    })
      .then((r) => (r.ok ? (r.headers.get('set-cookie') ?? '').split(';')[0] : null))
      .catch(() => null)
  : null

const page = async (path: string, signedIn = true): Promise<{ status: number; html: string; location: string | null }> => {
  const res = await fetch(`${BASE}${path}`, { headers: signedIn && cookie ? { cookie } : {}, redirect: 'manual' })
  return { status: res.status, html: await res.text(), location: res.headers.get('location') }
}

/** Server-rendered text, without tags or React's comment markers. */
const text = (html: string): string =>
  html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')

let orgId = ''

beforeAll(async () => {
  if (!cookie) return
  const user = await prisma.user.findUnique({ where: { email: EMAIL }, include: { memberships: true } })
  orgId = user?.memberships[0]?.organizationId ?? ''
  await prisma.bibleProduct.create({
    data: {
      id: PRODUCT,
      name: 'Workspace Test Translation',
      publisher: 'Test House',
      copyright: 'Workspace test notice.',
      price: 1499,
      royaltyBps: 1000,
      licensedAt: new Date(),
      onSale: true,
      storageKey: `bibles/${PRODUCT}/x.json`,
      textSha256: 'x'
    }
  })
}, 60_000)

afterAll(async () => {
  await prisma.biblePurchase.deleteMany({ where: { productId: PRODUCT } }).catch(() => undefined)
  await prisma.bibleProduct.deleteMany({ where: { id: PRODUCT } }).catch(() => undefined)
  if (orgId) await prisma.organization.delete({ where: { id: orgId } }).catch(() => undefined)
  await prisma.user.deleteMany({ where: { email: EMAIL } }).catch(() => undefined)
  await prisma.$disconnect()
}, 60_000)

describe.skipIf(!up)('signed out', () => {
  it('/workspace/bibles sends the visitor to sign in', async () => {
    const res = await page('/workspace/bibles', false)
    expect(res.status).toBe(307)
    expect(res.location).toMatch(/^\/sign-in\?next=/)
  })
})

describe.skipIf(!cookie)('signed in', () => {
  it('lists every translation with its publisher, and no Buy for one not yet licensed', async () => {
    const res = await page('/workspace/bibles')
    expect(res.status).toBe(200)
    const body = text(res.html)
    expect(body).toContain('Bible translations')
    for (const t of BIBLE_SEED) {
      expect(body, t.name).toContain(t.name)
      expect(body, t.publisher).toContain(t.publisher)
    }
    // Each seeded row says it is not available, and carries no Buy of its own.
    for (const t of BIBLE_SEED) {
      const row = res.html.slice(res.html.indexOf(`data-bible="${t.id}"`))
      const end = row.indexOf('data-bible=', 20)
      const own = end > 0 ? row.slice(0, end) : row
      expect(text(own), t.id).toContain('Not yet available')
      expect(text(own), t.id).not.toMatch(/\bBuy\b/)
    }
    expect(body).toContain('No purchases yet.')
  })

  it('is in the workspace navigation', async () => {
    const res = await page('/workspace')
    expect(res.status).toBe(200)
    expect(res.html).toContain('href="/workspace/bibles"')
  })

  it('shows an owned translation with its notice, and the receipt', async () => {
    await prisma.biblePurchase.create({
      data: {
        organizationId: orgId,
        productId: PRODUCT,
        stripeSessionId: `cs_${TAG}`,
        amount: 1499,
        currency: 'usd',
        receiptUrl: 'https://pay.stripe.test/receipts/ws'
      }
    })
    const res = await page('/workspace/bibles?checkout=done')
    expect(res.status).toBe(200)
    const body = text(res.html)
    expect(body).toContain('Payment received')
    expect(body).toContain('Owned · 0 computers')
    expect(body).toContain('Workspace test notice.')
    expect(body).toContain('$14.99')
    expect(res.html).toContain('href="https://pay.stripe.test/receipts/ws"')
  })
})
