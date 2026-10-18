/**
 * The live plan table, read from what the gateway sends.
 *
 * /api/v1/plans lists the tiers on offer and /api/v1/me describes the
 * church's own (`planDetail`), both in one wire shape, and account.json keeps
 * a copy of each in that shape too. All of it comes through here, because
 * what arrives decides what the app offers and unlocks, and not everything
 * that answers is the gateway: an older server's 404 page, a captive portal,
 * a row the owner mis-edited, a file edited by hand.
 *
 * Refusing is always safe. A refused list leaves the app on the one it had
 * (the last one read, else the bundled table), and a refused planDetail on
 * the list's or the bundled copy of that tier, so nothing here can drop a
 * paying church to Free. Pure, so the unit tests read it directly.
 */
import { FEATURE_LABELS, type FeatureId, type Period, type Plan, type PlanCatalog } from './entitlements'

/** A tier as the gateway words it (web/src/lib/plans.ts, PublicPlan). Money is in cents. */
export interface WirePlan {
  id: string
  name: string
  blurb: string
  order: number
  active: boolean
  quoted: boolean
  featured: boolean
  price: { currency: string; monthly: number; yearly: number | null }
  limits: { devices: number; aiCredits: number; creditPeriod: Period; cloudMinutes: number; minutePeriod: Period }
  features: string[]
  /** "(coming soon)" already applied by the gateway. */
  bullets: string[]
}

/** The list as account.json keeps it: the /api/v1/plans answer, and when it was read. */
export interface StoredCatalog {
  version: string
  fetchedAt: string
  plans: WirePlan[]
}

/** The gateway's own rules for a tier's id, name and blurb (web/src/lib/plan-rules.ts). */
const TIER_ID = /^[a-z][a-z0-9-]{0,31}$/
const MAX_NAME = 60
const MAX_BLURB = 500
/** More tiers than any pricing page shows. A longer list is read this far and no further. */
const MAX_TIERS = 20
/** The gateway's versions are eight hex digits; this leaves room without taking a page of text. */
const MAX_VERSION = 64

const PERIODS: readonly Period[] = ['week', 'month', 'lifetime']
const FEATURES = Object.keys(FEATURE_LABELS) as FeatureId[]

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A whole number of cents, devices, credits or minutes. */
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

const isPeriod = (v: unknown): v is Period => typeof v === 'string' && (PERIODS as readonly string[]).includes(v)

const isFeature = (v: unknown): v is FeatureId => typeof v === 'string' && (FEATURES as readonly string[]).includes(v)

/**
 * A list of text, however long.
 *
 * The gateway's 300-character limit is not a limit on what it sends: it adds
 * " (coming soon)" after it, to each bullet naming a Cloud allowance not yet
 * live. And the app shows no bullets, so a long one is nothing to refuse a
 * tier over, least of all Free, whose refusal takes the whole list with it.
 */
const isBullets = (v: unknown): v is string[] => Array.isArray(v) && v.every((b) => typeof b === 'string')

/**
 * JSON text, or null for anything else.
 *
 * HTML is refused before it is parsed: it is what an older server's 404, a
 * proxy and a captive portal all answer with.
 */
const jsonOf = (text: string): unknown => {
  if (text.trimStart().startsWith('<')) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * One tier, or null when any field is not what the gateway sends.
 *
 * Feature ids this build does not know are left out rather than refusing the
 * tier: this build cannot gate them, and the tier's others still apply. The
 * badge and the bullets are checked but not kept, because the app shows
 * neither.
 */
export function parsePlan(raw: unknown): Plan | null {
  if (!isRecord(raw)) return null
  const { id, name, blurb, order, active, quoted, featured, price, limits, features, bullets } = raw

  if (typeof id !== 'string' || !TIER_ID.test(id)) return null
  if (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME) return null
  if (typeof blurb !== 'string' || blurb.length > MAX_BLURB) return null
  if (typeof order !== 'number' || !Number.isSafeInteger(order)) return null
  if (typeof active !== 'boolean' || typeof quoted !== 'boolean' || typeof featured !== 'boolean') return null

  if (!isRecord(price) || typeof price.currency !== 'string' || !/^[a-z]{3}$/.test(price.currency)) return null
  if (!isCount(price.monthly) || (price.yearly !== null && !isCount(price.yearly))) return null

  if (!isRecord(limits)) return null
  const { devices, aiCredits, creditPeriod, cloudMinutes, minutePeriod } = limits
  if (!isCount(devices) || !isCount(aiCredits) || !isCount(cloudMinutes)) return null
  if (!isPeriod(creditPeriod) || !isPeriod(minutePeriod)) return null

  if (!Array.isArray(features) || !isBullets(bullets)) return null

  return {
    id,
    name: name.trim(),
    price: price.monthly / 100,
    blurb: blurb.trim(),
    limits: { devices, aiCredits, creditPeriod, cloudMinutes, minutePeriod },
    features: [...new Set(features.filter(isFeature))],
    available: active && !quoted,
    order,
    active,
    quoted,
    cents: { currency: price.currency, monthly: price.monthly, yearly: price.yearly }
  }
}

/**
 * The /api/v1/plans answer, or the copy account.json keeps of it, or null.
 *
 * Takes the body as text or already parsed. Anything but this JSON is refused
 * whole, and so is a list without a Free that can be chosen, since every
 * account falls back to it. Within a list, a tier that does not read is left
 * out, as is one marked switched off (the list only ever holds tiers on
 * offer) and a second tier with an id already read. The tiers come back in
 * the gateway's own order: by `order`, then by id.
 */
export function parsePlanCatalog(raw: unknown, fetchedAt: string): PlanCatalog | null {
  const body = typeof raw === 'string' ? jsonOf(raw) : raw
  if (!isRecord(body) || body.ok === false) return null
  const { version, plans } = body
  if (typeof version !== 'string' || !version || version.length > MAX_VERSION) return null
  if (!Array.isArray(plans)) return null

  const read: Plan[] = []
  for (const entry of plans.slice(0, MAX_TIERS)) {
    const plan = parsePlan(entry)
    if (plan && plan.active && !read.some((p) => p.id === plan.id)) read.push(plan)
  }
  if (!read.find((p) => p.id === 'free')?.available) return null

  read.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return { plans: read, version, fetchedAt }
}

/**
 * A tier back in the gateway's shape, for the copy account.json keeps.
 *
 * `parsePlan` reads it back to the same tier. The badge and the bullets go
 * out empty, since the app never kept them.
 */
export const wirePlan = (plan: Plan): WirePlan => ({
  id: plan.id,
  name: plan.name,
  blurb: plan.blurb,
  order: plan.order,
  active: plan.active,
  quoted: plan.quoted,
  featured: false,
  price: { ...plan.cents },
  limits: { ...plan.limits },
  features: [...plan.features],
  bullets: []
})

/** The list in the shape account.json keeps, which `parsePlanCatalog` reads back. */
export const storedCatalog = (catalog: PlanCatalog): StoredCatalog => ({
  version: catalog.version,
  fetchedAt: catalog.fetchedAt,
  plans: catalog.plans.map(wirePlan)
})
