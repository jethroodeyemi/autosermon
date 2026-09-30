/**
 * Licensed Bible translations: what may be sold, who owns what, and the
 * checkout, purchase, refund and install rules every route shares.
 *
 * The legal constraint behind all of it: these translations are copyrighted,
 * and selling one before its publisher has signed a licence is infringement
 * however the royalties are settled afterwards. The text can only come from
 * the publisher, under that licence. So a product is on sale only when the
 * owner has switched it on AND every term is recorded — the licence, a price,
 * royalty terms, the copyright notice — AND the publisher's text is uploaded
 * (`saleProblems`). Routes never decide that for themselves.
 *
 * Ownership belongs to the organization, like a subscription. Any member of a
 * church, and any computer signed in to it, may buy for it: the same rule the
 * plan checkout follows (lib/billing.ts has no role check either).
 */
import type Stripe from 'stripe'
import type { BiblePurchaseStatus, BibleProduct, Prisma } from '@prisma/client'
import { customerFor } from './billing'
import { bibleId, licenceOf, purchasable, type Licence } from './bible-rules'
import { prisma } from './db'
import { appUrl, stripe } from './stripe'

export { BIBLE_SEED } from './bible-seed'
export {
  bibleId,
  formatPrice,
  licenceOf,
  purchasable,
  saleProblems,
  type Licence,
  type SaleFields
} from './bible-rules'

/* ------------------------------------------------------------ ownership */

export async function licenceFor(organizationId: string, productId: string): Promise<Licence> {
  const purchases = await prisma.biblePurchase.findMany({
    where: { organizationId, productId },
    select: { status: true }
  })
  return licenceOf(purchases)
}

/* ------------------------------------------------------------ catalogue */

/** What the app and the workspace are told about one translation. No storage detail. */
export interface CatalogueEntry {
  id: string
  name: string
  publisher: string
  language: string
  copyright: string
  /** Minor units; null unless on sale, so a planned price is never published early. */
  price: number | null
  currency: string
  onSale: boolean
  deviceLimit: number | null
  /** Only when asked for an organization. */
  licence?: Licence
  owned?: boolean
}

export function toEntry(p: BibleProduct, licence?: Licence): CatalogueEntry {
  const sale = purchasable(p)
  const entry: CatalogueEntry = {
    id: p.id,
    name: p.name,
    publisher: p.publisher,
    language: p.language,
    copyright: p.copyright,
    price: sale ? p.price : null,
    currency: p.currency,
    onSale: sale,
    deviceLimit: p.deviceLimit
  }
  if (licence) {
    entry.licence = licence
    entry.owned = licence === 'owned'
  }
  return entry
}

/** Every product, with the organization's licence on each when one is given. */
export async function catalogue(organizationId?: string): Promise<CatalogueEntry[]> {
  const products = await prisma.bibleProduct.findMany({ orderBy: { name: 'asc' } })
  if (!organizationId) return products.map((p) => toEntry(p))
  const purchases = await prisma.biblePurchase.findMany({
    where: { organizationId },
    select: { productId: true, status: true }
  })
  return products.map((p) => toEntry(p, licenceOf(purchases.filter((x) => x.productId === p.id))))
}

/* ------------------------------------------------------------- refusals */

export interface BibleRefusal {
  status: number
  code: string
  error: string
}

export const BIBLE_REFUSE = {
  unknown: { status: 404, code: 'not_found', error: 'That translation is not in the store.' },
  notOnSale: { status: 409, code: 'not_on_sale', error: 'That translation is not available yet.' },
  owned: { status: 409, code: 'owned', error: 'Your church already owns that translation.' },
  notOwned: { status: 403, code: 'not_owned', error: 'Your church has not bought that translation.' },
  noText: { status: 503, code: 'unavailable', error: 'That translation cannot be downloaded right now; try again later.' }
} satisfies Record<string, BibleRefusal>

export const deviceLimitReached = (p: Pick<BibleProduct, 'id' | 'deviceLimit'>): BibleRefusal => ({
  status: 403,
  code: 'device_limit',
  error: `Your ${p.id} licence covers ${p.deviceLimit} computer${p.deviceLimit === 1 ? '' : 's'}; sign one out in the workspace to free a place.`
})

/* ------------------------------------------------------------ rate limit */

/**
 * A per-key window in this process's memory, like the AI route's: the site
 * runs as one instance, and a restart only ever lets a caller through early.
 */
export function windowLimiter(perMinute: number): (key: string, now?: number) => number | null {
  const hits = new Map<string, number[]>()
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= perMinute) {
      hits.set(key, recent)
      return Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000))
    }
    recent.push(now)
    hits.set(key, recent)
    if (hits.size > 5000) {
      for (const [k, times] of hits) if (!times.some((t) => now - t < 60_000)) hits.delete(k)
    }
    return null
  }
}

/* ------------------------------------------------------------- checkout */

export interface BibleCheckoutInput {
  organizationId: string
  orgName: string
  email: string
  productId: string
  /** The person who started it, when it was a person and not a device. */
  userId?: string | null
  successPath: string
  cancelPath: string
}

/** Metadata stamped on the session and its payment, so the webhook can attribute both. */
export const BIBLE_KIND = 'bible'

export async function bibleCheckout(
  input: BibleCheckoutInput
): Promise<{ ok: true; url: string } | { ok: false; refusal: BibleRefusal }> {
  const product = await prisma.bibleProduct.findUnique({ where: { id: bibleId(input.productId) } })
  if (!product) return { ok: false, refusal: BIBLE_REFUSE.unknown }
  if (!purchasable(product) || !product.price) return { ok: false, refusal: BIBLE_REFUSE.notOnSale }
  if ((await licenceFor(input.organizationId, product.id)) === 'owned') {
    return { ok: false, refusal: BIBLE_REFUSE.owned }
  }

  const customer = await customerFor(input.organizationId, input.email, input.orgName)
  const metadata: Record<string, string> = {
    autosermon_kind: BIBLE_KIND,
    autosermon_bible: product.id,
    organizationId: input.organizationId,
    ...(input.userId ? { userId: input.userId } : {})
  }

  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    customer,
    client_reference_id: input.organizationId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: product.currency,
          unit_amount: product.price,
          product_data: {
            name: `${product.name} (${product.id})`,
            description: `Licence to use the ${product.id} in AutoSermon, for ${input.orgName}`,
            metadata: { autosermon_kind: BIBLE_KIND, autosermon_bible: product.id }
          }
        }
      }
    ],
    metadata,
    payment_intent_data: { metadata, description: `AutoSermon: ${product.name} (${product.id})` },
    success_url: appUrl(input.successPath),
    cancel_url: appUrl(input.cancelPath)
  })
  if (!session.url) throw new Error('Stripe did not return a checkout url.')
  return { ok: true, url: session.url }
}

/* ------------------------------------------------------------- webhook */

export const isBibleSession = (session: Stripe.Checkout.Session): boolean =>
  session.metadata?.autosermon_kind === BIBLE_KIND

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === 'string' ? value : (value?.id ?? null)

/**
 * The fee and receipt of the charge behind a payment, when Stripe will say.
 *
 * Neither is in the checkout event itself, so this asks. It is best effort by
 * design: the purchase is already recorded when this runs, and a fee that
 * cannot be read is left blank for the royalty report to show as unknown.
 */
async function chargeDetails(
  paymentIntentId: string
): Promise<{ fee: number | null; feeCurrency: string | null; receiptUrl: string | null }> {
  try {
    const intent = await stripe().paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge.balance_transaction']
    })
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null
    const txn = charge && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null
    return {
      fee: txn ? txn.fee : null,
      feeCurrency: txn ? txn.currency : null,
      receiptUrl: charge?.receipt_url ?? null
    }
  } catch (err) {
    console.warn('bibles: could not read the charge fee', err instanceof Error ? err.message : err)
    return { fee: null, feeCurrency: null, receiptUrl: null }
  }
}

export type PurchaseOutcome = 'recorded' | 'duplicate' | 'unpaid' | 'unattributed'

/**
 * Records a completed checkout. Idempotent on the Checkout Session: Stripe
 * delivers at least once, and the same session twice is one purchase.
 *
 * Attribution comes from what this app stamped on the session, never from the
 * customer id alone. A product that has since gone off sale is still recorded:
 * the church paid, and the royalty is owed.
 */
export async function recordBiblePurchase(session: Stripe.Checkout.Session): Promise<PurchaseOutcome> {
  // An asynchronous payment method completes the session before the money
  // arrives; checkout.session.async_payment_succeeded brings it back paid.
  if (session.payment_status !== 'paid') return 'unpaid'

  const organizationId = session.client_reference_id ?? session.metadata?.organizationId ?? null
  const productId = bibleId(session.metadata?.autosermon_bible)
  if (!organizationId || !productId) return 'unattributed'

  const [org, product] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } }),
    prisma.bibleProduct.findUnique({ where: { id: productId }, select: { id: true } })
  ])
  if (!org || !product) return 'unattributed'

  const existing = await prisma.biblePurchase.findUnique({ where: { stripeSessionId: session.id } })
  if (existing) return 'duplicate'

  const paymentIntentId = idOf(session.payment_intent)
  const userId = session.metadata?.userId || null
  const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : null

  let purchaseId: string
  try {
    const created = await prisma.biblePurchase.create({
      data: {
        organizationId,
        productId,
        userId: user?.id ?? null,
        stripeSessionId: session.id,
        stripePaymentIntentId: paymentIntentId,
        amount: session.amount_total ?? 0,
        currency: (session.currency ?? 'usd').toLowerCase(),
        paidAt: new Date((session.created ?? Math.floor(Date.now() / 1000)) * 1000)
      }
    })
    purchaseId = created.id
  } catch (err) {
    // Two deliveries racing: the other one recorded it.
    if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') return 'duplicate'
    throw err
  }

  if (paymentIntentId) {
    const details = await chargeDetails(paymentIntentId)
    if (details.fee !== null || details.receiptUrl) {
      await prisma.biblePurchase.update({
        where: { id: purchaseId },
        data: { stripeFee: details.fee, feeCurrency: details.feeCurrency, receiptUrl: details.receiptUrl }
      })
    }
  }
  return 'recorded'
}

/**
 * A refund on the charge behind a purchase. Absolute, so replaying it changes
 * nothing: the refunded total is copied, and only a charge refunded in full
 * turns the purchase REFUNDED — which is what takes the translation off the
 * church's computers. A partial refund is a price adjustment, not a return.
 *
 * `refundedAt` is when the refunded total last grew, so the royalty report
 * can take a refund off the month it happened in rather than the month of
 * the sale, which has usually been remitted already.
 *
 * A REVOKED purchase stays revoked. A charge that is not a Bible purchase
 * (a subscription's) is not this function's business and returns false.
 */
export async function recordBibleRefund(charge: Stripe.Charge): Promise<boolean> {
  const paymentIntentId = idOf(charge.payment_intent)
  if (!paymentIntentId) return false
  const purchase = await prisma.biblePurchase.findUnique({ where: { stripePaymentIntentId: paymentIntentId } })
  if (!purchase) return false

  const full = charge.refunded || charge.amount_refunded >= purchase.amount
  const status: BiblePurchaseStatus = purchase.status === 'REVOKED' ? 'REVOKED' : full ? 'REFUNDED' : 'PAID'
  const grew = charge.amount_refunded > purchase.amountRefunded
  await prisma.biblePurchase.update({
    where: { id: purchase.id },
    data: {
      amountRefunded: Math.max(purchase.amountRefunded, charge.amount_refunded),
      status,
      refundedAt: grew ? new Date() : purchase.refundedAt
    }
  })
  return true
}

/* ------------------------------------------------------------- installs */

/**
 * Claims (or re-uses) this computer's place on a licence.
 *
 * A computer that has downloaded the translation before keeps its place, so a
 * reinstall never counts twice. A new one is counted against the licence's
 * device limit, over the computers still signed in to the church: signing a
 * computer out in the workspace frees its place, the same as a plan's seats.
 * The count and the insert run under a lock per church and translation, so
 * two computers installing at once cannot both take the last place.
 */
export async function claimInstall(
  organizationId: string,
  product: Pick<BibleProduct, 'id' | 'deviceLimit'>,
  deviceId: string
): Promise<{ ok: true } | { ok: false; refusal: BibleRefusal }> {
  return prisma.$transaction(async (tx) => {
    // The lock function returns void, which Prisma cannot read back; the cast gives it a column.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`bible:${organizationId}:${product.id}`}))::text AS locked`

    const mine = await tx.bibleInstall.findUnique({
      where: { organizationId_productId_deviceId: { organizationId, productId: product.id, deviceId } }
    })
    if (mine) {
      await tx.bibleInstall.update({
        where: { id: mine.id },
        data: { lastAt: new Date(), downloads: { increment: 1 } }
      })
      return { ok: true as const }
    }

    if (product.deviceLimit !== null && product.deviceLimit !== undefined) {
      const taken = await tx.bibleInstall.count({
        where: { organizationId, productId: product.id, device: { revokedAt: null } }
      })
      if (taken >= product.deviceLimit) return { ok: false as const, refusal: deviceLimitReached(product) }
    }

    await tx.bibleInstall.create({ data: { organizationId, productId: product.id, deviceId } })
    return { ok: true as const }
  })
}
