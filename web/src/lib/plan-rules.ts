/**
 * The plan tiers' rules, with nothing attached: no database, no Stripe.
 *
 * The owner edits the PlanTier table by hand, and the migration's CHECK
 * constraints refuse the worst mistakes outright. These say the rest: what
 * makes a row unusable (`planProblems`), what stops a tier being bought
 * (`checkoutProblems`), and how a price reads. lib/plans.ts applies them to
 * every row it reads, so a mistake in the table hides one tier from sale
 * rather than breaking a page or a church's entitlements.
 */
import type { AllowancePeriodName, PlanBullet } from './plan-seed'

/** Everything a tier can unlock. Mirrors the desktop's FeatureId; an id not listed here is ignored. */
export const FEATURE_IDS = [
  'cloudTranscription',
  'aiImagesHd',
  'proPresenter',
  'webOutput',
  'recapSlides',
  'advancedExport'
] as const

export type FeatureId = (typeof FEATURE_IDS)[number]

export const isFeatureId = (value: unknown): value is FeatureId =>
  typeof value === 'string' && (FEATURE_IDS as readonly string[]).includes(value)

/** The tier every account falls back to. Always there, never sold. */
export const FREE_ID = 'free'

/**
 * The tiers a subscription can record.
 *
 * Subscription.plan is still the FREE / STANDARD / PRO enum, so a church that
 * paid for any other tier would be written down as Free by the webhook. Until
 * Subscription carries a tier's id, any other tier can only be quoted; the
 * migration's PlanTier_billable_check says the same.
 */
export const BILLABLE_IDS: readonly string[] = [FREE_ID, 'standard', 'pro']

export const isBillable = (id: string): boolean => BILLABLE_IDS.includes(id)

/** A tier's id: lower-case letters, digits and hyphens, as the migration's CHECK has it. */
export const TIER_ID = /^[a-z][a-z0-9-]{0,31}$/

const PERIODS: readonly AllowancePeriodName[] = ['WEEK', 'MONTH', 'LIFETIME']

export const isAllowancePeriod = (value: unknown): value is AllowancePeriodName =>
  typeof value === 'string' && (PERIODS as readonly string[]).includes(value)

/** How often a subscription bills. The site advertises both. */
export type BillingPeriod = 'monthly' | 'yearly'

/** Longest name, blurb and bullet a page will show. Longer is a typo, not copy. */
const MAX_NAME = 60
const MAX_BLURB = 500
const MAX_BULLET = 300
const MAX_BULLETS = 40

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A whole number of cents, devices, credits or minutes. */
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

const isKey = (v: unknown): boolean => v === null || (typeof v === 'string' && v.trim() !== '')

/**
 * What makes a PlanTier row unusable; empty when nothing does.
 *
 * A row with problems is never offered. Its subscribers are not dropped to
 * Free for it: lib/plans.ts keeps them on the last good definition of the
 * tier. Unknown feature ids and malformed bullets are not problems: they are
 * left out of the tier, and noted, so a typo in one bullet does not take a
 * tier off sale.
 */
export function planProblems(row: unknown): string[] {
  if (!isRecord(row)) return ['not a row']
  const out: string[] = []
  const r = row

  if (typeof r.id !== 'string' || !TIER_ID.test(r.id)) out.push('an id that is not lower-case letters, digits and hyphens')
  if (typeof r.name !== 'string' || !r.name.trim()) out.push('no name')
  else if (r.name.length > MAX_NAME) out.push(`a name over ${MAX_NAME} characters`)
  if (typeof r.blurb !== 'string') out.push('no blurb')
  else if (r.blurb.length > MAX_BLURB) out.push(`a blurb over ${MAX_BLURB} characters`)
  if (typeof r.sortOrder !== 'number' || !Number.isSafeInteger(r.sortOrder)) out.push('no sort order')
  for (const flag of ['active', 'quoted', 'featured'] as const) {
    if (typeof r[flag] !== 'boolean') out.push(`no ${flag} flag`)
  }

  if (!isCount(r.priceMonthly)) out.push('no monthly price')
  if (r.priceYearly !== null && !isCount(r.priceYearly)) out.push('a yearly price that is not a whole number of cents')
  if (typeof r.currency !== 'string' || !/^[a-z]{3}$/.test(r.currency)) out.push('no currency')
  if (!isKey(r.stripeLookupMonthly)) out.push('an empty monthly lookup key')
  if (!isKey(r.stripeLookupYearly)) out.push('an empty yearly lookup key')

  for (const limit of ['devices', 'aiCredits', 'cloudMinutes'] as const) {
    if (!isCount(r[limit])) out.push(`no ${limit} limit`)
  }
  if (!isAllowancePeriod(r.creditPeriod)) out.push('no credit period')
  if (!isAllowancePeriod(r.minutePeriod)) out.push('no minute period')
  if (!Array.isArray(r.features) || r.features.some((f) => typeof f !== 'string')) out.push('no feature list')
  if (!Array.isArray(r.bullets)) out.push('no bullet list')

  const monthlyKey = typeof r.stripeLookupMonthly === 'string' ? r.stripeLookupMonthly : null
  const yearlyKey = typeof r.stripeLookupYearly === 'string' ? r.stripeLookupYearly : null
  const priceMonthly = isCount(r.priceMonthly) ? r.priceMonthly : 0
  const priceYearly = isCount(r.priceYearly) ? r.priceYearly : null

  if (r.id === FREE_ID) {
    // Every account falls back to this tier, so it can never be switched off or sold.
    if (r.active !== true) out.push('the free tier switched off')
    if (r.quoted === true) out.push('the free tier quoted')
    if (priceMonthly !== 0 || priceYearly !== null) out.push('a price on the free tier')
    if (monthlyKey || yearlyKey) out.push('lookup keys on the free tier')
  } else if (r.quoted === true) {
    if (monthlyKey || yearlyKey) out.push('lookup keys on a quoted tier')
  } else {
    // Sold through Checkout: a tier a subscription can record, a figure to show, and a Stripe price to charge it.
    if (typeof r.id === 'string' && !isBillable(r.id)) {
      out.push('an id a subscription cannot record yet, so it can only be quoted (set quoted to true)')
    }
    if (priceMonthly <= 0) out.push('no monthly price')
    if (!monthlyKey) out.push('no monthly lookup key')
    if ((yearlyKey !== null) !== (priceYearly !== null)) out.push('a yearly price without a yearly lookup key, or the reverse')
    if (priceYearly !== null && priceYearly <= 0) out.push('a yearly price of nothing')
  }

  return [...new Set(out)]
}

/** The bullets a row's JSON holds: `{ text, cloud? }` objects, or plain strings. */
export function bulletsOf(raw: unknown): { bullets: PlanBullet[]; dropped: number } {
  if (!Array.isArray(raw)) return { bullets: [], dropped: 0 }
  const bullets: PlanBullet[] = []
  let dropped = 0
  for (const entry of raw.slice(0, MAX_BULLETS)) {
    const text = typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.text === 'string' ? entry.text : ''
    if (!text.trim() || text.length > MAX_BULLET) {
      dropped += 1
      continue
    }
    const cloud = isRecord(entry) && (entry.cloud === 'ai' || entry.cloud === 'transcription') ? entry.cloud : undefined
    bullets.push(cloud ? { text: text.trim(), cloud } : { text: text.trim() })
  }
  return { bullets, dropped: dropped + Math.max(0, raw.length - MAX_BULLETS) }
}

/** The fields of a catalogued tier that decide whether it can be bought. */
export interface CheckoutFields {
  id: string
  active: boolean
  quoted: boolean
  /** Set when the tier's row could not be read and an earlier definition stands in. */
  standIn?: boolean
  price: { monthly: number; yearly: number | null }
  lookup: { monthly: string | null; yearly: string | null }
}

/**
 * Why a tier cannot be bought now, most important first; empty when it can.
 *
 *   not-for-sale  Free, a quoted tier, one with no price to charge, or one a
 *                 subscription cannot record
 *   not-offered   switched off by the owner; its subscribers keep it
 *   unavailable   its row cannot be read, so the price shown cannot be trusted
 *   no-yearly     yearly was asked for and the tier bills monthly only
 */
export type CheckoutProblem = 'not-for-sale' | 'not-offered' | 'unavailable' | 'no-yearly'

export function checkoutProblems(tier: CheckoutFields, period: BillingPeriod): CheckoutProblem[] {
  const out: CheckoutProblem[] = []
  // planProblems already keeps an unrecordable tier off sale; this is the last check before money moves.
  if (tier.id === FREE_ID || !isBillable(tier.id) || tier.quoted || tier.price.monthly <= 0 || !tier.lookup.monthly) {
    out.push('not-for-sale')
  }
  if (!tier.active) out.push('not-offered')
  if (tier.standIn) out.push('unavailable')
  if (period === 'yearly' && (tier.price.yearly === null || !tier.lookup.yearly)) out.push('no-yearly')
  return out
}

/**
 * "$14", or "$12.50" when there are cents.
 *
 * Whole amounts drop the decimals because that is how the pricing page has
 * always read; a price with cents keeps both places.
 */
export function formatPlanPrice(minor: number, currency = 'usd'): string {
  const digits = minor % 100 === 0 ? 0 : 2
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(minor / 100)
  } catch {
    return `${(minor / 100).toFixed(digits)} ${currency.toUpperCase()}`
  }
}
