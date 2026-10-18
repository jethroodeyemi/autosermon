/**
 * Plans: the shapes the pages, the routes and the desktop app share, and how
 * rows of the PlanTier table become them.
 *
 * The tiers live in the database, where the owner switches one off or edits
 * its name, price, limits, features and bullets (prisma/schema.prisma,
 * PlanTier). The pricing page, the workspace, the gateway's limits and the
 * desktop app (/api/v1/plans and /me) all read that one table.
 *
 * Pure on purpose: the pricing table and the workspace chooser are client
 * components that receive plans as props, so nothing here may reach for the
 * database. lib/plan-catalog.ts reads the rows, server side, and hands them to
 * `catalogFrom`.
 */
import type { Plan as DbPlan } from '@prisma/client'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from './cloud'
import { PLAN_SEED, type AllowancePeriodName, type PlanTierRow } from './plan-seed'
import {
  FREE_ID,
  bulletsOf,
  checkoutProblems,
  isFeatureId,
  planProblems,
  type BillingPeriod,
  type CheckoutProblem,
  type FeatureId
} from './plan-rules'

export { CONTACT_EMAIL } from './contact'
export { formatPlanPrice, type BillingPeriod, type FeatureId } from './plan-rules'

/** A tier's id: its slug in the PlanTier table, never renamed. */
export type PlanId = string

export type Period = 'week' | 'month' | 'lifetime'

export interface PlanLimits {
  devices: number
  aiCredits: number
  creditPeriod: Period
  /** Cloud transcription allowance in minutes. */
  cloudMinutes: number
  minutePeriod: Period
}

/**
 * A tier as anything outside the server sees it: the pricing table, the
 * workspace chooser, and the desktop app through /api/v1/plans and /me.
 *
 * Money is in cents: `monthly` for a month, `yearly` for the whole year, and
 * null when the tier bills monthly only.
 */
export interface PublicPlan {
  id: PlanId
  name: string
  blurb: string
  /** The ladder, cheapest first. */
  order: number
  /** False once the owner switches the tier off. Its subscribers keep it. */
  active: boolean
  /** Priced in conversation ("Talk to us"), never through Checkout. */
  quoted: boolean
  /** Carries the Recommended badge. */
  featured: boolean
  price: { currency: string; monthly: number; yearly: number | null }
  limits: PlanLimits
  features: FeatureId[]
  /** In pricing-page order, each Cloud allowance marked "coming soon" while its half is not live. */
  bullets: string[]
}

/** A tier as the server holds it: what is public, and how Stripe knows it. */
export interface PlanDef extends PublicPlan {
  /** Stripe lookup keys, not price ids. */
  lookup: { monthly: string | null; yearly: string | null }
  /**
   * Set when the tier's row could not be read and an earlier definition of it
   * stands in. Its subscribers keep that definition; it is never offered.
   */
  standIn?: boolean
}

/**
 * Bullets naming an AutoSermon Cloud allowance.
 *
 * Each is marked "coming soon" for exactly as long as its half of Cloud is not
 * live, so flipping a flag in lib/cloud.ts updates the pricing page, the
 * workspace and the desktop app's plan lists together. The table stores the
 * bullet without the marker, tagged with the half it names.
 */
const soon = (live: boolean) => (text: string): string => (live ? text : `${text} (coming soon)`)
const COMING_SOON = { ai: soon(CLOUD_AI_LIVE), transcription: soon(CLOUD_TRANSCRIPTION_LIVE) }

const PERIOD: Record<AllowancePeriodName, Period> = { WEEK: 'week', MONTH: 'month', LIFETIME: 'lifetime' }

type CheckedRow = Omit<PlanTierRow, 'bullets'> & { bullets: unknown }

/** A tier from a row `planProblems` has passed. What it had to leave out goes in `notes`. */
function defOf(row: CheckedRow, notes: string[]): PlanDef {
  const features: FeatureId[] = []
  for (const f of row.features) {
    if (!isFeatureId(f)) notes.push(`tier "${row.id}": unknown feature "${f}" ignored`)
    else if (!features.includes(f)) features.push(f)
  }
  const { bullets, dropped } = bulletsOf(row.bullets)
  if (dropped) notes.push(`tier "${row.id}": ${dropped} bullet${dropped === 1 ? '' : 's'} with no text, or too long, left out`)

  return {
    id: row.id,
    name: row.name.trim(),
    blurb: row.blurb.trim(),
    order: row.sortOrder,
    active: row.active,
    quoted: row.quoted,
    featured: row.featured,
    price: { currency: row.currency, monthly: row.priceMonthly, yearly: row.priceYearly },
    limits: {
      devices: row.devices,
      aiCredits: row.aiCredits,
      creditPeriod: PERIOD[row.creditPeriod],
      cloudMinutes: row.cloudMinutes,
      minutePeriod: PERIOD[row.minutePeriod]
    },
    features,
    bullets: bullets.map((b) => (b.cloud ? COMING_SOON[b.cloud](b.text) : b.text)),
    lookup: { monthly: row.stripeLookupMonthly, yearly: row.stripeLookupYearly }
  }
}

/** The built-in tiers, which stand in for any the database cannot supply. */
const SEED: ReadonlyMap<PlanId, PlanDef> = new Map(PLAN_SEED.map((row) => [row.id, defOf(row, [])]))

/** What the desktop app and the client components are given: no Stripe detail. */
export function publicPlan(plan: PlanDef): PublicPlan {
  return {
    id: plan.id,
    name: plan.name,
    blurb: plan.blurb,
    order: plan.order,
    // A stand-in is only kept for its subscribers, so nothing should offer it.
    active: plan.active && !plan.standIn,
    quoted: plan.quoted,
    featured: plan.featured,
    price: { ...plan.price },
    limits: { ...plan.limits },
    features: [...plan.features],
    bullets: [...plan.bullets]
  }
}

/** A short, stable fingerprint. FNV-1a: this module is bundled for the browser too, so no crypto. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export type Checkoutable =
  | { ok: true; plan: PlanDef }
  | { ok: false; plan: PlanDef | null; problem: CheckoutProblem }

export interface PlanCatalog {
  /** Every tier, cheapest first: switched-off tiers and stand-ins included, refused rows with nothing to stand in left out. */
  all: readonly PlanDef[]
  /** Changes whenever the tiers /api/v1/plans serves change. */
  version: string
  /** What was wrong with the rows read, for the server log. */
  notes: readonly string[]
  /** Always present: the tier every account falls back to. */
  free: PlanDef
  /** Any tier, switched off or not. The only lookup entitlements use. */
  byId(id: PlanId): PlanDef | undefined
  /** The tier a Stripe lookup key belongs to, switched off or not. */
  byLookupKey(key: string): PlanDef | undefined
  /** Switched on and readable, cheapest first: what the pricing page lists. */
  offered(): readonly PlanDef[]
  /** Offered and not quoted, Free included: what a church can choose. */
  sellable(): readonly PlanDef[]
  checkoutable(id: string, period: BillingPeriod): Checkoutable
  /** The cheapest tier on sale above this one, for an "upgrade to …". */
  nextUp(id: PlanId): PlanDef | null
  /** The cheapest tier on sale that unlocks a feature. */
  lowestWith(feature: string): PlanDef | null
}

/**
 * The catalogue the rows describe.
 *
 * Never throws and never comes back without Free. A row the rules refuse is
 * not offered; a tier deleted outright, or whose row is refused, keeps its
 * subscribers on its last good definition (`previous`, from the last read,
 * else the built-in one), because Stripe goes on billing them for it either
 * way and dropping a paying church to Free over a typo is the worst outcome.
 */
export function catalogFrom(rows: readonly unknown[], options: { previous?: PlanCatalog | null } = {}): PlanCatalog {
  const notes: string[] = []
  const tiers = new Map<PlanId, PlanDef>()
  const earlier = (id: PlanId): PlanDef | undefined => options.previous?.byId(id) ?? SEED.get(id)
  const standIn = (plan: PlanDef): PlanDef => ({ ...plan, standIn: true })

  for (const row of rows) {
    // A row that passes the rules has a string id; any other is only named in the log.
    const id = String((row as { id?: unknown } | null)?.id ?? '(no id)')
    const problems = planProblems(row)
    if (problems.length === 0) {
      tiers.set(id, defOf(row as CheckedRow, notes))
      continue
    }
    const kept = earlier(id)
    notes.push(`tier "${id}" is not offered: ${problems.join('; ')}${kept ? '. Its subscribers keep the last good definition' : ''}`)
    if (kept) tiers.set(id, standIn(kept))
  }

  // Only the built-in tiers can be named by a subscription, so only they are carried over.
  for (const id of SEED.keys()) {
    if (tiers.has(id)) continue
    notes.push(`tier "${id}" is missing. Its subscribers keep the last good definition`)
    tiers.set(id, standIn(earlier(id)!))
  }

  // Free stands in for every account that is not paid up, so it is always offered.
  const fallback = tiers.get(FREE_ID)!
  if (fallback.standIn) {
    const { standIn: _held, ...free } = fallback
    tiers.set(FREE_ID, { ...free, active: true })
  }

  const all = [...tiers.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  const offered = all.filter((p) => p.active && !p.standIn)
  const sellable = offered.filter((p) => !p.quoted)
  const lookup = new Map<string, PlanDef>()
  for (const p of [...all.filter((t) => !t.standIn), ...all.filter((t) => t.standIn)]) {
    for (const key of [p.lookup.monthly, p.lookup.yearly]) if (key && !lookup.has(key)) lookup.set(key, p)
  }

  return {
    all,
    version: fingerprint(JSON.stringify(offered.map(publicPlan))),
    notes,
    free: tiers.get(FREE_ID)!,
    byId: (id) => tiers.get(id),
    byLookupKey: (key) => lookup.get(key),
    offered: () => offered,
    sellable: () => sellable,
    checkoutable(id, period) {
      const plan = tiers.get(id)
      if (!plan) return { ok: false, plan: null, problem: 'not-for-sale' }
      const [problem] = checkoutProblems(plan, period)
      return problem ? { ok: false, plan, problem } : { ok: true, plan }
    },
    nextUp(id) {
      const from = tiers.get(id)
      return from ? (sellable.find((p) => p.order > from.order) ?? null) : null
    },
    lowestWith: (feature) => sellable.find((p) => (p.features as readonly string[]).includes(feature)) ?? null
  }
}

/** The catalogue the built-in tiers make, for a site whose database cannot be read. */
export const builtInCatalog = (): PlanCatalog => catalogFrom(PLAN_SEED)

/* ------------------------------------------------------------- display */

/** What a tier costs a month, in cents, in the period being shown. */
export const monthlyFigure = (plan: PublicPlan, period: BillingPeriod): number =>
  period === 'yearly' && plan.price.yearly !== null ? Math.round(plan.price.yearly / 12) : plan.price.monthly

/** Whether any tier on sale can be paid yearly, which is when the Yearly switch is shown. */
export const offersYearly = (plans: readonly PublicPlan[]): boolean =>
  plans.some((p) => !p.quoted && p.price.monthly > 0 && p.price.yearly !== null)

/**
 * The largest yearly saving among tiers on sale, in whole percent: the label
 * on the Yearly switch. Rounding each tier's yearly price to the dollar makes
 * the savings differ (Standard's comes to 7%, Pro's to 10%), and the switch
 * has always named the larger one.
 */
export function yearlySaving(plans: readonly PublicPlan[]): number {
  let best = 0
  for (const p of plans) {
    if (p.quoted || p.price.monthly <= 0 || p.price.yearly === null) continue
    best = Math.max(best, Math.round((1 - p.price.yearly / (p.price.monthly * 12)) * 100))
  }
  return best
}

/* ------------------------------------------------------- subscriptions */

/**
 * Subscription.plan is still the FREE / STANDARD / PRO enum, so those three
 * are the tiers a subscription can name (BILLABLE_IDS in lib/plan-rules.ts).
 * A tier with any other id can be offered only as quoted; selling one needs
 * Subscription to carry the id.
 */
export const fromDbPlan = (plan: DbPlan): PlanId =>
  plan === 'STANDARD' ? 'standard' : plan === 'PRO' ? 'pro' : FREE_ID

export const toDbPlan = (id: PlanId): DbPlan | null =>
  id === FREE_ID ? 'FREE' : id === 'standard' ? 'STANDARD' : id === 'pro' ? 'PRO' : null

/** Whether a subscription's status entitles it to the tier it pays for. */
export const entitled = (status: string): boolean => status === 'ACTIVE' || status === 'TRIALING'

export interface PlanInForce {
  /** The tier being paid for, switched off or not. */
  billed: PlanDef
  /** The tier whose limits apply: the billed one, or Free while payment is not healthy. */
  plan: PlanDef
  active: boolean
}

/**
 * Which tier a subscription pays for, and which one's limits apply.
 *
 * The billed tier is looked up whether or not it is still offered: switching
 * a tier off must never drop the churches already paying for it.
 */
export function planInForce(
  catalog: PlanCatalog,
  sub: { plan: DbPlan; status: string } | null | undefined
): PlanInForce {
  const billed = catalog.byId(fromDbPlan(sub?.plan ?? 'FREE')) ?? catalog.free
  const active = entitled(sub?.status ?? 'ACTIVE')
  return { billed, plan: active ? billed : catalog.free, active }
}

/* ------------------------------------------------------------- windows */

/**
 * Start of the allowance window a moment falls in. Weekly windows start
 * Monday, monthly on the 1st, lifetime never rolls over. Must match the
 * desktop's `windowStart` exactly or the two will disagree about what is left.
 */
export const windowStart = (period: Period, at: Date = new Date()): Date => {
  if (period === 'lifetime') return new Date(0)
  if (period === 'month') return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1))
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  const dow = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dow)
  return d
}

/**
 * Far future, but a date the database can actually store.
 *
 * `new Date(8.64e15)` is JavaScript's maximum and lands in the year 275760,
 * which Postgres refuses — recording usage on a lifetime allowance (every Free
 * account's transcription minutes) failed with it.
 */
const FOREVER = new Date(Date.UTC(9999, 11, 31))

export const windowEnd = (period: Period, at: Date = new Date()): Date => {
  if (period === 'lifetime') return FOREVER
  const start = windowStart(period, at)
  const end = new Date(start)
  if (period === 'month') end.setUTCMonth(end.getUTCMonth() + 1)
  else end.setUTCDate(end.getUTCDate() + 7)
  return end
}

/**
 * How far ahead a Free subscription's period runs.
 *
 * Free never renews, but the column is non-null and the usage rollups key off
 * it, so it needs a real horizon. Shared by provisioning and by the Stripe
 * webhook, which drops a church back to Free when a subscription ends.
 */
export const freePeriodEnd = (): Date => {
  const d = new Date()
  d.setUTCFullYear(d.getUTCFullYear() + 10)
  return d
}
