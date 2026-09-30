/**
 * Plans, limits and feature gates.
 *
 * This is the single source of truth shared by the desktop app and the web
 * workspace. The desktop copy is advisory — it decides what the UI offers and
 * keeps an operator from starting something that will be refused. The gateway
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
  id: PlanId
  name: string
  /** Monthly price in whole USD. Yearly bills at 10% less per month. */
  price: number
  blurb: string
  limits: PlanLimits
  features: readonly FeatureId[]
  /** Scale is quoted, not sold, so it never appears where plans are chosen. */
  available: boolean
}

const STANDARD_FEATURES: readonly FeatureId[] = ['cloudTranscription', 'proPresenter', 'webOutput']

const PRO_FEATURES: readonly FeatureId[] = [
  ...STANDARD_FEATURES,
  'aiImagesHd',
  'recapSlides',
  'advancedExport'
]

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'Everything that runs on your own computer. No account needed.',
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
    blurb: 'Adds the browser display and ProPresenter output.',
    limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 30 * 60, minutePeriod: 'month' },
    features: STANDARD_FEATURES,
    available: true
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 30,
    blurb: 'Adds 4K slide images and the service summary export.',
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
    blurb: 'For more than three signed-in devices. Priced with you.',
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 60 * 60, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: false
  }
}

/** Human labels for the upgrade prompts, so no screen invents its own wording. */
export const FEATURE_LABELS: Record<FeatureId, string> = {
  cloudTranscription: 'Cloud transcription',
  aiImagesHd: '4K slide image export',
  proPresenter: 'ProPresenter output',
  webOutput: 'Web output',
  recapSlides: 'Sermon recap slides',
  advancedExport: 'Service summary export'
}

/** Yearly billing is 10% off the monthly rate, matching the pricing page. */
export const yearlyMonthly = (plan: Plan): number => Math.round(plan.price * 0.9)

export const planOf = (id: string | null | undefined): Plan => PLANS[(id as PlanId) ?? 'free'] ?? PLANS.free

export const planIncludes = (id: PlanId, feature: FeatureId): boolean => PLANS[id].features.includes(feature)

/** The cheapest plan that unlocks a feature — what an upgrade prompt should name. */
export const lowestPlanWith = (feature: FeatureId): Plan | null => {
  for (const id of PLAN_IDS) {
    if (PLANS[id].available && planIncludes(id, feature)) return PLANS[id]
  }
  return null
}

/** The plans an operator can actually buy today, cheapest first. */
export const sellablePlans = (): Plan[] => PLAN_IDS.filter((id) => PLANS[id].available).map((id) => PLANS[id])

/**
 * What a tier unlocks that the tier below it does not.
 *
 * Derived from the feature sets rather than written out as prose, so a
 * feature moved between tiers reaches every plan list — the workspace, the
 * settings page, first-run setup — without anyone remembering to edit copy.
 * The bottom tier has nothing below it, so it reports its own features.
 */
export const planAdds = (id: PlanId): readonly FeatureId[] => {
  // An unsellable tier is still compared against the last one that is, so
  // Ultra reads as "adds over Pro" rather than listing everything.
  const ladder = PLAN_IDS.filter((p) => PLANS[p].available || p === id)
  const below = PLANS[ladder[ladder.indexOf(id) - 1]] ?? null
  return PLANS[id].features.filter((f) => !below || !below.features.includes(f))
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

export interface AccountState {
  signedIn: boolean
  email: string | null
  plan: PlanId
  /** False once a subscription lapses; the account falls back to Free limits. */
  active: boolean
  usage: Usage
  /** Set when the last gateway sync failed, so the UI can say why it is stale. */
  offlineReason?: string
  /** When the entitlement snapshot was last confirmed with the gateway. */
  syncedAt?: string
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
 */
export const effectivePlan = (account: AccountState): Plan =>
  account.signedIn && account.active ? planOf(account.plan) : PLANS.free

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

  if (!planIncludes(plan.id, feature)) {
    const needs = lowestPlanWith(feature)
    if (!account.signedIn) {
      return {
        allowed: false,
        reason: 'signin',
        needs,
        message: `${label} needs an AutoSermon account${needs ? ` on ${needs.name}` : ''}.`
      }
    }
    return {
      allowed: false,
      reason: 'upgrade',
      needs,
      message: needs ? `${label} is included with ${needs.name}.` : `${label} is not available on ${plan.name}.`
    }
  }

  if (metered) {
    const left = remaining(account, metered)
    if (left <= 0) {
      return {
        allowed: false,
        reason: 'quota',
        needs: nextPlanUp(plan),
        message:
          metered === 'credits'
            ? `You have used every AI credit in this ${plan.limits.creditPeriod}.`
            : `You have used every cloud transcription minute on ${plan.name}.`
      }
    }
  }

  return ALLOW
}

/* ------------------------------------------------------ AutoSermon Cloud AI */

/** Why a signed-out app cannot use Cloud, and the two ways forward. */
export const CLOUD_SIGN_IN = 'Sign in for AutoSermon Cloud, or add an AI provider key.'

/** A lapsed subscription is refused Cloud rather than dropped to Free's credits. */
export const CLOUD_INACTIVE = 'Your AutoSermon subscription is inactive; update billing in the workspace.'

/** The refusal once the window's credits are gone. The gateway sends the same words. */
export const creditsSpentMessage = (plan: Plan): string => {
  const up = nextPlanUp(plan)
  const window = `This ${plan.limits.creditPeriod}’s AI credits are used up`
  return up
    ? `${window}; upgrade to ${up.name} or add an AI provider key.`
    : `${window}; add an AI provider key to keep going.`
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
  if (!account.signedIn) return { allowed: false, reason: 'signin', needs: null, message: CLOUD_SIGN_IN }
  if (!account.active) return { allowed: false, reason: 'upgrade', needs: null, message: CLOUD_INACTIVE }

  const plan = effectivePlan(account)
  if (feature && !planIncludes(plan.id, feature)) {
    const needs = lowestPlanWith(feature)
    return {
      allowed: false,
      reason: 'upgrade',
      needs,
      message: needs
        ? `${FEATURE_LABELS[feature]} is included with ${needs.name}.`
        : `${FEATURE_LABELS[feature]} is not available on ${plan.name}.`
    }
  }

  if (remaining(account, 'credits') <= 0) {
    return { allowed: false, reason: 'quota', needs: nextPlanUp(plan), message: creditsSpentMessage(plan) }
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

const nextPlanUp = (plan: Plan): Plan | null => {
  const idx = PLAN_IDS.indexOf(plan.id)
  for (let i = idx + 1; i < PLAN_IDS.length; i++) {
    const candidate = PLANS[PLAN_IDS[i]]
    if (candidate.available) return candidate
  }
  return null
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
