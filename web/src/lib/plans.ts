/**
 * Plans, mirrored from the desktop app's `src/shared/entitlements.ts`.
 *
 * The two copies MUST agree: the desktop decides what its UI offers, this side
 * decides what actually gets spent. `tests/plans.test.ts` reads the desktop
 * file and fails if they drift, which is cheaper than discovering the
 * disagreement through a support ticket.
 */
import type { Plan as DbPlan } from '@prisma/client'

/** Mirrors shared/entitlements.ts; the drift test keeps the two equal. */
export const CONTACT_EMAIL = 'hello@autosermon.app'

export type PlanId = 'free' | 'standard' | 'pro' | 'scale'

export const PLAN_IDS: readonly PlanId[] = ['free', 'standard', 'pro', 'scale']

export type Period = 'week' | 'month' | 'lifetime'

export interface PlanLimits {
  devices: number
  aiCredits: number
  creditPeriod: Period
  /** Cloud transcription allowance in minutes. */
  cloudMinutes: number
  minutePeriod: Period
}

export interface PlanDef {
  id: PlanId
  name: string
  price: number
  blurb: string
  limits: PlanLimits
  features: readonly string[]
  available: boolean
  /** Marketing bullets, in pricing-page order. */
  bullets: readonly string[]
}

const STANDARD_FEATURES = [
  'cloudTranscription',
  'smartBibleSearch',
  'paraphraseFull',
  'aiSlideBuilder',
  'keyPointExtraction',
  'followAlong',
  'smartRecorder',
  'proPresenter',
  'ndi',
  'webOutput',
  'assistant',
  'scheduleImporter'
] as const

const PRO_FEATURES = [...STANDARD_FEATURES, 'aiImagesHd', 'recapSlides', 'advancedExport'] as const

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'For trying AutoSermon on one device.',
    limits: { devices: 1, aiCredits: 200, creditPeriod: 'week', cloudMinutes: 120, minutePeriod: 'lifetime' },
    features: ['cloudTranscription'],
    available: true,
    bullets: [
      '1 device',
      '200 AI credits / week',
      '2 cloud transcription hours lifetime',
      'Offline transcription',
      'Slides, lyrics, media & Bible tools',
      'Auto Bible detection',
      'Basic paraphrase detection',
      'Service timer and schedule',
      'Audience display'
    ]
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    price: 14,
    blurb: 'For small churches and volunteer media teams.',
    limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 1800, minutePeriod: 'month' },
    features: STANDARD_FEATURES,
    available: true,
    bullets: [
      'Everything in Free',
      '2 devices',
      '15,000 AI credits / month',
      '30 cloud transcription hours / month',
      'Smart Bible search',
      'Full paraphrase detection',
      'AI slide builder (SD images)',
      'Key point & quote extraction',
      'Audience follow-along',
      'Smart recorder & live forms',
      'ProPresenter, NDI and web output',
      'Global AI assistant',
      'Schedule importer'
    ]
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 30,
    blurb: 'For active churches using AutoSermon every week.',
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 3600, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: true,
    bullets: [
      'Everything in Standard',
      '3 devices',
      '40,000 AI credits / month',
      '60 cloud transcription hours / month',
      'AI slide builder (HD images)',
      'Automated sermon recap slides',
      'Advanced summary and export'
    ]
  },
  /**
   * Not sold, and deliberately without a price.
   *
   * Anything past Pro is a conversation. `available: false` keeps it out of
   * every place that sells, and its limits match Pro until an agreement says
   * otherwise — so a mis-set plan can never grant more than the tier above it.
   */
  scale: {
    id: 'scale',
    name: 'Scale',
    price: 0,
    blurb: 'For multi-site churches and anything past three devices. Talk to us.',
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 60 * 60, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: false,
    bullets: [
      'Everything in Pro',
      'More than three devices',
      'Allowances set to your usage',
      'Multi-site and campus support',
      'Priority support'
    ]
  }

}

/** Yearly billing is 10% off the monthly rate. */
export const yearlyMonthly = (plan: PlanDef): number => Math.round(plan.price * 0.9)

/** Prisma stores plans upper-cased and has no Ultra yet. */
export const fromDbPlan = (plan: DbPlan): PlanId =>
  plan === 'STANDARD' ? 'standard' : plan === 'PRO' ? 'pro' : 'free'

export const toDbPlan = (plan: PlanId): DbPlan =>
  plan === 'standard' ? 'STANDARD' : plan === 'pro' ? 'PRO' : 'FREE'

export const planOf = (id: string | null | undefined): PlanDef => PLANS[(id as PlanId) ?? 'free'] ?? PLANS.free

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

