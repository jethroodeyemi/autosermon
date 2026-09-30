/**
 * Plans, mirrored from the desktop app's `src/shared/entitlements.ts`.
 *
 * The two copies MUST agree: the desktop decides what its UI offers, this side
 * decides what actually gets spent. `tests/plans.test.ts` reads the desktop
 * file and fails if they drift, which is cheaper than discovering the
 * disagreement through a support ticket.
 */
import type { Plan as DbPlan } from '@prisma/client'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from './cloud'

/**
 * Bullets naming an AutoSermon Cloud allowance.
 *
 * Each is marked "coming soon" for exactly as long as its half of Cloud is not
 * live, so flipping a flag in lib/cloud.ts updates the pricing page and the
 * workspace together rather than leaving a stale marker behind in either.
 */
const soon = (live: boolean) => (text: string): string => (live ? text : `${text} (coming soon)`)
const aiCredits = soon(CLOUD_AI_LIVE)
const cloudMinutes = soon(CLOUD_TRANSCRIPTION_LIVE)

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

/*
 * AI features are on every plan: credits ration AutoSermon Cloud now, so the
 * four that were Standard-only (search by meaning, the slide builder, the
 * assistant, the schedule importer) are no longer features a tier sells.
 */
const STANDARD_FEATURES = ['cloudTranscription', 'proPresenter', 'webOutput'] as const

const PRO_FEATURES = [...STANDARD_FEATURES, 'aiImagesHd', 'recapSlides', 'advancedExport'] as const

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'Everything that runs on your own computer. No account needed.',
    limits: { devices: 1, aiCredits: 200, creditPeriod: 'week', cloudMinutes: 120, minutePeriod: 'lifetime' },
    features: ['cloudTranscription'],
    available: true,
    bullets: [
      'Live transcription on the computer, offline',
      'Verses on screen as they are read or quoted',
      'Order of service run by Auto, songs followed line by line',
      'Slides, lyrics, media, themes and timers',
      'Every screen the computer has',
      'Recorder: camera and microphone to video, plus audio-only',
      'ProPresenter library and PowerPoint import',
      'Hotkeys, MIDI and a phone remote',
      'AI search, notes, slides, schedule photos and assistant',
      '1 signed-in device',
      cloudMinutes('Cloud transcription, 2 hours'),
      aiCredits('200 AI credits / week with a free account'),
      'Your own AI key uses no credits'
    ]
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    price: 14,
    blurb: 'Adds the browser display and ProPresenter output.',
    limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 1800, minutePeriod: 'month' },
    features: STANDARD_FEATURES,
    available: true,
    bullets: [
      'Everything in Free',
      '2 signed-in devices',
      'Web output: the audience screen in any browser on your network',
      'ProPresenter output: live text files for ProPresenter to show',
      cloudMinutes('Cloud transcription, 30 hours / month'),
      aiCredits('15,000 AI credits / month')
    ]
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 30,
    blurb: 'Adds 4K slide images and the service summary export.',
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 3600, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: true,
    bullets: [
      'Everything in Standard',
      '3 signed-in devices',
      '4K slide image export: 3840×2160 PNGs instead of 1920×1080',
      'Service summary export: outline, quotes, scripture and transcript in one Markdown file',
      'Sermon recap slides (coming soon)',
      cloudMinutes('Cloud transcription, 60 hours / month'),
      aiCredits('40,000 AI credits / month')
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
    blurb: 'For more than three signed-in devices. Priced with you.',
    limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 60 * 60, minutePeriod: 'month' },
    features: PRO_FEATURES,
    available: false,
    bullets: ['Everything in Pro', 'More than three signed-in devices', 'Allowances agreed with you', 'Priority support']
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

