/**
 * Plans, limits and feature gates.
 *
 * The tiers live in the gateway's database, where the owner switches one off
 * or edits it, and reach the app as the live table: /api/v1/plans lists the
 * tiers on offer and /api/v1/me describes the church's own (account.ts reads
 * both through plan-catalog.ts). The table bundled here stands in until the
 * app has read one, and against a server too old to send it. Every lookup
 * takes the account, so it reads whichever is current.
 *
 * The desktop's verdicts are advisory — they decide what the UI offers and
 * keep an operator from starting something that will be refused. The gateway
 * re-checks every one of these server-side before it spends money, because
 * anything running on the operator's machine can be edited.
 *
 * Rule that outranks everything here: a gate may refuse to START work, but it
 * must never interrupt work already on screen. Sunday morning does not stop
 * because a quota rolled over.
 */

/**
 * The one address the platform writes to and from.
 *
 * A single mailbox, so nothing invents its own: support, partnerships and the
 * Scale enquiry all land in the same place.
 */
import { appLocale, tr } from './i18n'
export const CONTACT_EMAIL = 'hello@autosermon.app'

export type PlanId = 'free' | 'standard' | 'pro' | 'scale'

export const PLAN_IDS: readonly PlanId[] = ['free', 'standard', 'pro', 'scale']

/**
 * Everything a plan can unlock. Keep in step with the pricing page copy.
 *
 * The AI features (search by meaning, the slide builder, the assistant, the
 * schedule importer) are not here. They were Standard-only while they could
 * only run on AutoSermon Cloud, as a way to ration it; credits ration Cloud
 * now, on every plan, and on the church's own provider they never cost us
 * anything. Recap slides stay a Pro feature, and on Cloud the gateway checks
 * that too (`cloudAiGate` below, and the gateway's own copy).
 */
export type FeatureId =
  | 'cloudTranscription'
  | 'aiImagesHd'
  | 'proPresenter'
  | 'webOutput'
  | 'recapSlides'
  | 'advancedExport'

/** How a metered allowance refills. */
export type Period = 'week' | 'month' | 'lifetime'

export interface PlanLimits {
  /** Concurrent desktop sign-ins. */
  devices: number
  aiCredits: number
  creditPeriod: Period
  /** Cloud transcription allowance, in minutes. */
  cloudMinutes: number
  minutePeriod: Period
}

export interface Plan {
  /**
   * A PlanId for every bundled tier. The live table may add a quoted tier
   * with an id of its own, so this is read as any string.
   */
  id: string
  name: string
  /** Monthly price in USD, whole dollars on every tier so far. `cents` has the exact figures. */
  price: number
  blurb: string
  limits: PlanLimits
  features: readonly FeatureId[]
  /**
   * On sale: offered and not quoted. Scale is quoted, not sold, so it never
   * appears where plans are chosen.
   */
  available: boolean
  /** Where the tier sits on the ladder, cheapest first. */
  order: number
  /** False once the owner switches the tier off. Its subscribers keep it; nobody else is offered it. */
  active: boolean
  /** Priced with the church, never through checkout. */
  quoted: boolean
  /** Prices in cents: a month, and the whole year (null when the tier bills monthly only). */
  cents: { currency: string; monthly: number; yearly: number | null }
}

/** A tier as the bundled table writes it; `PLANS` works out the rest. */
type BundledPlan = Omit<Plan, 'order' | 'active' | 'quoted' | 'cents'>

const STANDARD_FEATURES: readonly FeatureId[] = ['cloudTranscription', 'proPresenter', 'webOutput']

const PRO_FEATURES: readonly FeatureId[] = [
  ...STANDARD_FEATURES,
  'aiImagesHd',
  'recapSlides',
  'advancedExport'
]

/**
 * The tiers as they stood when they moved into the gateway's database.
 *
 * The app's table until it has read the live one: on first launch, offline
 * before any read, and against a server too old to send one (1.0.7 knows no
 * other). web/tests/plans.test.ts holds it equal to the gateway's seed, so an
 * app that has not synced offers what the gateway enforces.
 */
const BUNDLED: Record<PlanId, BundledPlan> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    get blurb() { return tr('Everything that runs on your own computer. No account needed.') },
    // Free still gets cloud transcription, but only two hours ever — enough to
    // hear the difference before deciding, not enough to run on.
    limits: { devices: 1, aiCredits: 200, creditPeriod: 'week', cloudMinutes: 120, minutePeriod: 'lifetime' },
    features: ['cloudTranscription'],
    available: true
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    price: 14,
    get blurb() { return tr('Adds the browser display and ProPresenter output.') },
    limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 30 * 60, minutePeriod: 'month' },
    features: STANDARD_FEATURES,
    available: true
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 30,
    get blurb() { return tr('Adds 4K slide images and the service summary export.') },
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 60 * 60, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: true
  },
  /**
   * Not sold, and deliberately without a price.
   *
   * Anything past Pro is a conversation: more devices than a media desk, or a
   * multi-site church. `available: false` keeps it out of every place that
   * sells, and its limits are what Pro gets until an agreement says otherwise
   * — so a mis-set plan can never grant more than the tier above it.
   */
  scale: {
    id: 'scale',
    name: 'Scale',
    price: 0,
    get blurb() { return tr('For more than three signed-in devices. Priced with you.') },
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 60 * 60, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: false
  }
}

/** Human labels for the upgrade prompts, so no screen invents its own wording. */
export const FEATURE_LABELS: Record<FeatureId, string> = {
  get cloudTranscription() { return tr('Cloud transcription') },
  get aiImagesHd() { return tr('4K slide image export') },
  get proPresenter() { return tr('ProPresenter output') },
  get webOutput() { return tr('Web output') },
  get recapSlides() { return tr('Sermon recap slides') },
  get advancedExport() { return tr('Service summary export') }
}

/**
 * Yearly billing is 10% off the monthly rate, matching the pricing page.
 *
 * The bundled tiers' rule. A tier from the live table states its own yearly
 * price, and `monthlyFigure` reads that.
 */
export const yearlyMonthly = (plan: Plan): number => Math.round(plan.price * 0.9)

/** A bundled tier in the live table's terms, placed on the ladder at `order`. */
const placed = (tier: BundledPlan, order: number): Plan => {
  const rest: Omit<Plan, keyof BundledPlan> = {
    order,
    active: true,
    quoted: !tier.available,
    cents: { currency: 'usd', monthly: tier.price * 100, yearly: null }
  }
  // Its properties and not its values: the blurb is read in the app's language of the moment.
  const plan = Object.defineProperties(rest, Object.getOwnPropertyDescriptors(tier)) as Plan
  // A tier on sale bills yearly at twelve months of the yearly rate, which is
  // how the gateway's seed prices it.
  if (plan.available && plan.price > 0) plan.cents.yearly = yearlyMonthly(plan) * 12 * 100
  return plan
}

/** The bundled table, in PLAN_IDS order: every tier switched on, quoted where not for sale. */
export const PLANS = Object.fromEntries(
  PLAN_IDS.map((id, order) => [id, placed(BUNDLED[id], order)])
) as Record<PlanId, Plan>

const BUNDLED_LADDER: readonly Plan[] = PLAN_IDS.map((id) => PLANS[id])

/**
 * "$14", or "$12.50" when there are cents.
 *
 * Whole amounts drop the decimals because that is how the pricing page has
 * always read; a price with cents keeps both places. The site formats its
 * prices the same way (web/src/lib/plan-rules.ts).
 */
export const formatPlanPrice = (cents: number, currency = 'usd'): string => {
  const digits = cents % 100 === 0 ? 0 : 2
  try {
    return new Intl.NumberFormat(appLocale() ?? 'en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(digits)} ${currency.toUpperCase()}`
  }
}

/** What a tier costs a month, in cents, billed monthly or yearly, worked out as the pricing page does. */
export const monthlyFigure = (plan: Plan, period: 'monthly' | 'yearly'): number =>
  period === 'yearly' && plan.cents.yearly !== null ? Math.round(plan.cents.yearly / 12) : plan.cents.monthly

/**
 * What a lookup reads besides the bundled table: the church's own tier
 * (`planDetail`) and the live list (`catalog`), both from the account. Left
 * out, a lookup reads the bundled table alone.
 */
export type PlanSource = Pick<AccountState, 'planDetail' | 'catalog'>

/** The tiers on offer, quoted ones included, cheapest first: the live list once read, else the bundled one. */
export const offeredPlans = (from?: PlanSource): readonly Plan[] => from?.catalog?.plans ?? BUNDLED_LADDER

const isPlanId = (id: string): id is PlanId => (PLAN_IDS as readonly string[]).includes(id)

/**
 * A tier by id: the church's own definition of it, then the live list, then
 * the bundled table, then Free.
 *
 * The bundled table comes before Free so a tier missing from the list, as one
 * switched off is, never drops a paying church to Free: the gateway describes
 * that tier in `planDetail`, and failing that the bundled copy stands. What
 * comes back is the object as stored, never a copy.
 */
export const planOf = (id: string | null | undefined, from?: PlanSource): Plan => {
  const key = id || 'free'
  if (from?.planDetail?.id === key) return from.planDetail
  const listed = from?.catalog?.plans.find((p) => p.id === key) ?? (isPlanId(key) ? PLANS[key] : undefined)
  return listed ?? planOf('free', from)
}

export const planIncludes = (id: string, feature: FeatureId, from?: PlanSource): boolean =>
  planOf(id, from).features.includes(feature)

/** The plans an operator can actually buy today, cheapest first. */
export const sellablePlans = (from?: PlanSource): Plan[] => offeredPlans(from).filter((p) => p.available)

/** The cheapest plan that unlocks a feature — what an upgrade prompt should name. */
export const lowestPlanWith = (feature: FeatureId, from?: PlanSource): Plan | null =>
  sellablePlans(from).find((p) => p.features.includes(feature)) ?? null

/** The cheapest plan on sale above this one. A quoted tier never is: nothing can be bought there. */
export const nextPlanUp = (plan: Plan, from?: PlanSource): Plan | null =>
  sellablePlans(from).find((p) => p.order > plan.order) ?? null

/**
 * What a tier unlocks that the tier below it does not.
 *
 * Derived from the feature sets rather than written out as prose, so a
 * feature moved between tiers reaches every plan list — the workspace, the
 * settings page, first-run setup — without anyone remembering to edit copy.
 * The bottom tier has nothing below it, so it reports its own features.
 */
export const planAdds = (id: string, from?: PlanSource): readonly FeatureId[] => {
  const plan = planOf(id, from)
  // An unsellable tier is still compared against the last one that is, so
  // Scale reads as "adds over Pro" rather than listing everything.
  const below = sellablePlans(from).filter((p) => p.order < plan.order).pop() ?? null
  return plan.features.filter((f) => !below || !below.features.includes(f))
}

/* ------------------------------------------------------------------ usage */

export interface Usage {
  /** AI credits consumed in the current window. */
  credits: number
  /** Cloud transcription minutes consumed in the current window. */
  minutes: number
  /** ISO timestamp the current windows started. */
  since: string
  /** Devices currently signed in against this account, this one included. */
  devices: number
}

export const emptyUsage = (): Usage => ({
  credits: 0,
  minutes: 0,
  since: new Date(0).toISOString(),
  devices: 0
})

/** The tiers on offer, as /api/v1/plans last listed them. */
export interface PlanCatalog {
  /** Switched on, cheapest first, quoted ones included. Free is always there. */
  plans: readonly Plan[]
  /** The gateway's fingerprint of the list. /me names the current one, so a change is noticed. */
  version: string
  /** When this copy was read. */
  fetchedAt: string
}

export interface AccountState {
  signedIn: boolean
  email: string | null
  /** The tier in force. One of PlanId from every gateway so far; `planDetail` describes any other. */
  plan: string
  /** False once a subscription lapses; the account falls back to Free limits. */
  active: boolean
  usage: Usage
  /** Set when the last gateway sync failed, so the UI can say why it is stale. */
  offlineReason?: string
  /** When the entitlement snapshot was last confirmed with the gateway. */
  syncedAt?: string
  /**
   * `plan` as the gateway defines it now, from /me.
   *
   * It wins over every list for that id, because a tier the owner switches
   * off leaves the list but stays the church's, features and limits included.
   */
  planDetail?: Plan
  /**
   * The tiers on offer, once read. Kept through sign-out, so a signed-out
   * app shows the last list it read rather than the bundled one.
   */
  catalog?: PlanCatalog
}

export const signedOutAccount = (): AccountState => ({
  signedIn: false,
  email: null,
  plan: 'free',
  active: false,
  usage: emptyUsage()
})

/**
 * The plan whose limits actually apply. A lapsed subscription keeps the
 * account but drops to Free rather than locking the operator out of their
 * own library.
 *
 * Always a plan stored in the account or the bundled table, never one built
 * here: AppHeader selects it straight from the store, and a new object on
 * every read would render it again forever.
 */
export const effectivePlan = (account: AccountState): Plan =>
  account.signedIn && account.active ? planOf(account.plan, account) : planOf('free', account)

/* ------------------------------------------------------------------ gates */

export type GateReason =
  | 'ok'
  /** Works, but the operator has to have an account first. */
  | 'signin'
  /** Needs a higher plan than the one in force. */
  | 'upgrade'
  /** On the right plan, but the allowance for this window is spent. */
  | 'quota'

export interface GateResult {
  allowed: boolean
  reason: GateReason
  /** Plan the operator would need. Null when a gate is about quota, not tier. */
  needs: Plan | null
  /** One sentence, ready to render. Empty when allowed. */
  message: string
}

/** No credits left, by the window they are counted in. */
const NO_CREDITS: Record<Period, string> = {
  get week() { return tr('No AI credits left this week.') },
  get month() { return tr('No AI credits left this month.') },
  get lifetime() { return tr('No AI credits left this lifetime.') }
}

const ALLOW: GateResult = { allowed: true, reason: 'ok', needs: null, message: '' }

/**
 * Decides whether a feature can be started right now.
 *
 * `metered` names the allowance the action will draw from, so a Pro account
 * that has burned its credits is refused for the right reason — and told the
 * right thing — rather than being shown an upgrade prompt it cannot act on.
 */
export const gate = (
  account: AccountState,
  feature: FeatureId,
  metered?: 'credits' | 'minutes'
): GateResult => {
  const plan = effectivePlan(account)
  const label = FEATURE_LABELS[feature]

  if (!plan.features.includes(feature)) {
    const needs = lowestPlanWith(feature, account)
    if (!account.signedIn) {
      return {
        allowed: false,
        reason: 'signin',
        needs,
        message: needs ? tr('{feature} is included with {plan}.', { feature: label, plan: needs.name }) : tr('{feature} needs an account.', { feature: label })
      }
    }
    return {
      allowed: false,
      reason: 'upgrade',
      needs,
      message: needs ? tr('{feature} is included with {plan}.', { feature: label, plan: needs.name }) : tr('{feature} is not available on {plan}.', { feature: label, plan: plan.name })
    }
  }

  if (metered) {
    const left = remaining(account, metered)
    if (left <= 0) {
      return {
        allowed: false,
        reason: 'quota',
        needs: nextPlanUp(plan, account),
        message:
          metered === 'credits'
            ? NO_CREDITS[plan.limits.creditPeriod]
            : tr('No cloud transcription minutes left.')
      }
    }
  }

  return ALLOW
}

/* ------------------------------------------------------ AutoSermon Cloud AI */

/** Why a signed-out app cannot use Cloud, and the two ways forward. */
export const cloudSignIn = (): string => tr('Sign in for AutoSermon Cloud, or add an AI provider key.')

/** A lapsed subscription is refused Cloud rather than dropped to Free's credits. */
export const cloudInactive = (): string => tr('Your subscription is inactive. Update your billing details.')

/** The refusal once the window's credits are gone. The gateway sends the same words. */
export const creditsSpentMessage = (plan: Plan, from?: PlanSource): string => {
  const up = nextPlanUp(plan, from)
  switch (plan.limits.creditPeriod) {
    case 'week':
      return up
        ? tr('This week’s AI credits are used up; upgrade to {plan} or add an AI provider key.', { plan: up.name })
        : tr('This week’s AI credits are used up; add an AI provider key.')
    case 'month':
      return up
        ? tr('This month’s AI credits are used up; upgrade to {plan} or add an AI provider key.', { plan: up.name })
        : tr('This month’s AI credits are used up; add an AI provider key.')
    case 'lifetime':
      return up
        ? tr('This lifetime’s AI credits are used up; upgrade to {plan} or add an AI provider key.', { plan: up.name })
        : tr('This lifetime’s AI credits are used up; add an AI provider key.')
  }
}

/**
 * Whether an AI request may go to AutoSermon Cloud right now.
 *
 * Cloud AI is on every plan and rationed by credits, not by tier, so this asks
 * three things: is there an account to bill, is it paid up, and are there
 * credits left in this window. `feature` names a plan feature the request
 * serves (only recap slides is one), which must also be on the plan.
 *
 * Advisory like every gate here: the gateway asks the same questions of its
 * own records before it forwards anything.
 */
export const cloudAiGate = (account: AccountState, feature?: FeatureId): GateResult => {
  if (!account.signedIn) return { allowed: false, reason: 'signin', needs: null, message: cloudSignIn() }
  if (!account.active) return { allowed: false, reason: 'upgrade', needs: null, message: cloudInactive() }

  const plan = effectivePlan(account)
  if (feature && !plan.features.includes(feature)) {
    const needs = lowestPlanWith(feature, account)
    return {
      allowed: false,
      reason: 'upgrade',
      needs,
      message: needs
        ? tr('{feature} is included with {plan}.', { feature: FEATURE_LABELS[feature], plan: needs.name })
        : tr('{feature} is not available on {plan}.', { feature: FEATURE_LABELS[feature], plan: plan.name })
    }
  }

  if (remaining(account, 'credits') <= 0) {
    return {
      allowed: false,
      reason: 'quota',
      needs: nextPlanUp(plan, account),
      message: creditsSpentMessage(plan, account)
    }
  }
  return ALLOW
}

/** What is left of a metered allowance. Never negative. */
export const remaining = (account: AccountState, metered: 'credits' | 'minutes'): number => {
  const plan = effectivePlan(account)
  const cap = metered === 'credits' ? plan.limits.aiCredits : plan.limits.cloudMinutes
  const used = metered === 'credits' ? account.usage.credits : account.usage.minutes
  return Math.max(0, cap - used)
}

/** 0–1, for the workspace meters. */
export const usedFraction = (account: AccountState, metered: 'credits' | 'minutes'): number => {
  const plan = effectivePlan(account)
  const cap = metered === 'credits' ? plan.limits.aiCredits : plan.limits.cloudMinutes
  if (!Number.isFinite(cap) || cap <= 0) return 0
  const used = metered === 'credits' ? account.usage.credits : account.usage.minutes
  return Math.min(1, Math.max(0, used / cap))
}

/** True when another device would exceed the plan's concurrent sign-ins. */
export const atDeviceLimit = (account: AccountState): boolean => {
  const plan = effectivePlan(account)
  return account.usage.devices >= plan.limits.devices
}

/* ------------------------------------------------------- window rollover */

/**
 * Start of the allowance window a moment falls in. Weekly windows start
 * Monday; monthly windows start on the 1st; lifetime never rolls over.
 * Both sides compute this the same way so the desktop's local view of
 * "credits left" matches the workspace's.
 */
export const windowStart = (period: Period, at: Date): Date => {
  if (period === 'lifetime') return new Date(0)
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  if (period === 'month') return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1))
  // Monday-based week.
  const dow = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dow)
  return d
}

/** True when `since` predates the current window, so usage should reset. */
export const windowElapsed = (period: Period, since: string, at: Date = new Date()): boolean => {
  if (period === 'lifetime') return false
  const start = windowStart(period, at)
  const stamp = new Date(since)
  return !Number.isFinite(stamp.getTime()) || stamp < start
}
