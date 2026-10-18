/**
 * The plan tiers as they stood when they moved into the database.
 *
 * The PlanTier table is the source now: the owner switches a tier off, or
 * edits its name, price, limits, features or bullets, by hand. This copy seeds
 * it (prisma/migrations/20261018120100_plan_tier_guards and prisma/seed.ts, which
 * never overwrite a row) and stands in for any row the site cannot read, so
 * a database that is down or mis-edited never drops a paying church to Free.
 * tests/plans.test.ts holds it equal to the desktop's bundled table
 * (src/shared/entitlements.ts) and to the migration's rows.
 *
 * No imports, so the seed script and the owner's scripts can read it alone.
 */

/** How a metered allowance refills; the database's AllowancePeriod enum. */
export type AllowancePeriodName = 'WEEK' | 'MONTH' | 'LIFETIME'

/** One marketing bullet. `cloud` marks the ones naming a Cloud allowance, so they can say "coming soon". */
export interface PlanBullet {
  text: string
  cloud?: 'ai' | 'transcription'
}

/** A PlanTier row, without the timestamps. Money is in cents. */
export interface PlanTierRow {
  id: string
  name: string
  blurb: string
  sortOrder: number
  active: boolean
  quoted: boolean
  featured: boolean
  priceMonthly: number
  /** The whole year, or null when the tier has no yearly option. */
  priceYearly: number | null
  currency: string
  stripeLookupMonthly: string | null
  stripeLookupYearly: string | null
  devices: number
  aiCredits: number
  creditPeriod: AllowancePeriodName
  cloudMinutes: number
  minutePeriod: AllowancePeriodName
  features: string[]
  bullets: PlanBullet[]
}

const STANDARD_FEATURES = ['cloudTranscription', 'proPresenter', 'webOutput']

const PRO_FEATURES = [...STANDARD_FEATURES, 'aiImagesHd', 'recapSlides', 'advancedExport']

export const PLAN_SEED: readonly PlanTierRow[] = [
  {
    id: 'free',
    name: 'Free',
    blurb: 'Everything that runs on your own computer. No account needed.',
    sortOrder: 0,
    active: true,
    quoted: false,
    featured: false,
    priceMonthly: 0,
    priceYearly: null,
    currency: 'usd',
    stripeLookupMonthly: null,
    stripeLookupYearly: null,
    devices: 1,
    aiCredits: 200,
    creditPeriod: 'WEEK',
    cloudMinutes: 120,
    minutePeriod: 'LIFETIME',
    features: ['cloudTranscription'],
    bullets: [
      { text: 'Live transcription, offline' },
      { text: 'Verses on screen as they are read' },
      { text: 'Songs followed line by line' },
      { text: 'Order of service run automatically' },
      { text: 'Slides, lyrics, media and timers on every screen' },
      { text: 'Stage screens, looks, props and messages' },
      { text: 'Live streaming, ATEM control and automatic camera switching' },
      { text: 'Video and audio recording' },
      { text: 'ProPresenter and PowerPoint import' },
      { text: 'Hotkeys, MIDI, a phone remote and an HTTP API' },
      { text: 'AI search, notes, slides, schedule photos and assistant' },
      { text: '1 signed-in device' },
      { text: 'Cloud transcription, 2 hours', cloud: 'transcription' },
      { text: '200 AI credits / week with a free account', cloud: 'ai' },
      { text: 'Your own AI key uses no credits' }
    ]
  },
  {
    id: 'standard',
    name: 'Standard',
    blurb: 'Adds the browser display and ProPresenter output.',
    sortOrder: 1,
    active: true,
    quoted: false,
    featured: true,
    priceMonthly: 1400,
    // Twelve months at 10% off, rounded to the dollar: 13 x 12.
    priceYearly: 15600,
    currency: 'usd',
    stripeLookupMonthly: 'autosermon_standard_monthly',
    stripeLookupYearly: 'autosermon_standard_yearly',
    devices: 2,
    aiCredits: 15_000,
    creditPeriod: 'MONTH',
    cloudMinutes: 1800,
    minutePeriod: 'MONTH',
    features: STANDARD_FEATURES,
    bullets: [
      { text: 'Everything in Free' },
      { text: '2 signed-in devices' },
      { text: 'Web output for browsers, OBS and vMix' },
      { text: 'ProPresenter output: what is on screen, shown in ProPresenter' },
      { text: 'Cloud transcription, 30 hours / month', cloud: 'transcription' },
      { text: '15,000 AI credits / month', cloud: 'ai' }
    ]
  },
  {
    id: 'pro',
    name: 'Pro',
    blurb: 'Adds 4K slide images and the service summary export.',
    sortOrder: 2,
    active: true,
    quoted: false,
    featured: false,
    priceMonthly: 3000,
    // 27 x 12.
    priceYearly: 32400,
    currency: 'usd',
    stripeLookupMonthly: 'autosermon_pro_monthly',
    stripeLookupYearly: 'autosermon_pro_yearly',
    devices: 3,
    aiCredits: 40_000,
    creditPeriod: 'MONTH',
    cloudMinutes: 3600,
    minutePeriod: 'MONTH',
    features: PRO_FEATURES,
    bullets: [
      { text: 'Everything in Standard' },
      { text: '3 signed-in devices' },
      { text: '4K slide image export' },
      { text: 'Service summary export: outline, quotes, scripture and transcript' },
      { text: 'Sermon recap slides on AutoSermon Cloud' },
      { text: 'Cloud transcription, 60 hours / month', cloud: 'transcription' },
      { text: '40,000 AI credits / month', cloud: 'ai' }
    ]
  },
  /*
   * Quoted, never sold through Checkout. Its limits are Pro's until an
   * agreement says otherwise, so a church set to it by mistake can never get
   * more than the tier below.
   */
  {
    id: 'scale',
    name: 'Scale',
    blurb: 'For more than three signed-in devices. Priced with you.',
    sortOrder: 3,
    active: true,
    quoted: true,
    featured: false,
    priceMonthly: 0,
    priceYearly: null,
    currency: 'usd',
    stripeLookupMonthly: null,
    stripeLookupYearly: null,
    devices: 3,
    aiCredits: 40_000,
    creditPeriod: 'MONTH',
    cloudMinutes: 3600,
    minutePeriod: 'MONTH',
    features: PRO_FEATURES,
    bullets: [
      { text: 'Everything in Pro' },
      { text: 'More than three signed-in devices' },
      { text: 'Custom allowances' },
      { text: 'Priority support' }
    ]
  }
]
