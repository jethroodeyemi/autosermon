/**
 * The seeded tiers, and the desktop's bundled copy, must not drift.
 *
 * The PlanTier table is the source now, but it starts from lib/plan-seed.ts,
 * and the desktop app ships a bundled table (src/shared/entitlements.ts) it
 * falls back to until it has read the live one, and that 1.0.7 uses for good.
 * If the seed and the bundle disagreed, an app that has not synced would offer
 * one thing while the gateway enforced another.
 *
 * This reads the desktop's entitlements module directly rather than importing
 * it, so no build step couples the two projects.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '../src/lib/cloud'
import { PLAN_SEED, type PlanTierRow } from '../src/lib/plan-seed'
import { FEATURE_IDS } from '../src/lib/plan-rules'
import {
  CONTACT_EMAIL,
  builtInCatalog,
  formatPlanPrice,
  monthlyFigure,
  offersYearly,
  publicPlan,
  windowStart,
  yearlySaving
} from '../src/lib/plans'

const DESKTOP = resolve(process.cwd(), '..', 'src', 'shared', 'entitlements.ts')
const source = readFileSync(DESKTOP, 'utf8')

const DESKTOP_CLOUD = resolve(process.cwd(), '..', 'src', 'shared', 'cloud.ts')
const cloudSource = readFileSync(DESKTOP_CLOUD, 'utf8')

const IDS = ['free', 'standard', 'pro', 'scale'] as const
const seed = (id: string): PlanTierRow => PLAN_SEED.find((t) => t.id === id)!
const PERIOD = { WEEK: 'week', MONTH: 'month', LIFETIME: 'lifetime' } as const

/** One plan's block in the desktop source, from `  <id>: {` on. */
const block = (plan: string): string => source.slice(source.indexOf(`  ${plan}: {`))

/** Pulls one plan's literal limits out of the desktop source. */
function desktopLimits(plan: string): Record<string, string> {
  const text = block(plan)
  // Slice from just past the opening brace: starting at `limits: {` lets the
  // `limits` key itself capture the first field and swallow it.
  const open = text.indexOf('limits: {') + 'limits: {'.length
  const limits = text.slice(open, text.indexOf('}', open))
  const out: Record<string, string> = {}
  for (const m of limits.matchAll(/(\w+):\s*([^,\n]+)/g)) {
    out[m[1]] = m[2].trim().replace(/_/g, '')
  }
  return out
}

/** The desktop writes minutes as an expression (30 * 60); evaluate it. */
const evaluate = (expr: string): number =>
  expr.includes('*') ? expr.split('*').reduce((a, b) => a * Number(b.trim()), 1) : Number(expr)

describe('the seeded tiers agree with the desktop app’s bundled table', () => {
  it('finds the desktop entitlements module', () => {
    expect(source).toContain('export const PLANS')
  })

  it('seeds the four tiers the desktop knows, in its order', () => {
    expect(PLAN_SEED.map((t) => t.id)).toEqual([...IDS])
    expect(source).toMatch(/PLAN_IDS: readonly PlanId\[\] = \['free', 'standard', 'pro', 'scale'\]/)
    expect([...PLAN_SEED].sort((a, b) => a.sortOrder - b.sortOrder).map((t) => t.id)).toEqual([...IDS])
  })

  it.each(IDS)('%s limits match', (id) => {
    const desktop = desktopLimits(id)
    const tier = seed(id)

    expect(desktop.creditPeriod).toBe(`'${PERIOD[tier.creditPeriod]}'`)
    expect(desktop.minutePeriod).toBe(`'${PERIOD[tier.minutePeriod]}'`)
    expect(Number(desktop.aiCredits)).toBe(tier.aiCredits)
    expect(evaluate(desktop.cloudMinutes)).toBe(tier.cloudMinutes)
    expect(Number(desktop.devices)).toBe(tier.devices)
  })

  it.each(IDS)('%s name, blurb and price match', (id) => {
    const text = block(id)
    const tier = seed(id)
    expect(text.match(/name: (?:tr\()?'([^']*)'/)![1]).toBe(tier.name)
    // Read in the app's language of the moment, so a getter.
    expect(text.match(/get blurb\(\) \{ return tr\('([^']*)'\)/)![1]).toBe(tier.blurb)
    // The desktop prices in whole dollars a month; the seed in cents.
    expect(Number(text.match(/price: (\d+)/)![1]) * 100).toBe(tier.priceMonthly)
  })

  it('prices the yearly option as the desktop does: 10% off, rounded to the dollar, times twelve', () => {
    expect(source).toMatch(/yearlyMonthly = \(plan: Plan\): number => Math\.round\(plan\.price \* 0\.9\)/)
    for (const tier of PLAN_SEED) {
      if (tier.quoted || tier.priceMonthly === 0) {
        expect(tier.priceYearly, tier.id).toBeNull()
        continue
      }
      expect(tier.priceYearly, tier.id).toBe(Math.round((tier.priceMonthly / 100) * 0.9) * 12 * 100)
    }
    expect(seed('standard').priceYearly).toBe(15_600)
    expect(seed('pro').priceYearly).toBe(32_400)
  })

  it('quotes exactly the tier the desktop does not sell', () => {
    for (const id of IDS) {
      const available = /available:\s*(true|false)/.exec(block(id))![1] === 'true'
      expect(seed(id).quoted, id).toBe(!available)
    }
    expect(PLAN_SEED.filter((t) => t.quoted).map((t) => t.id)).toEqual(['scale'])
  })

  it('unlocks the same features on both sides', () => {
    const quoted = (text: string): string[] => [...text.matchAll(/'(\w+)'/g)].map((m) => m[1])
    const list = (name: string): string[] => {
      const open = source.indexOf('= [', source.indexOf(`const ${name}`))
      return quoted(source.slice(open, source.indexOf(']', open)))
    }
    const standard = list('STANDARD_FEATURES')
    const pro = [...standard, ...list('PRO_FEATURES')]
    const free = quoted(block('free').match(/features: \[([^\]]*)\]/)![1])

    expect(seed('free').features).toEqual(free)
    expect(seed('standard').features).toEqual(standard)
    expect(seed('pro').features).toEqual(pro)
    expect(seed('scale').features).toEqual(pro)
  })

  it('knows every feature the desktop can gate', () => {
    const open = source.indexOf('export type FeatureId')
    const desktop = [...source.slice(open, source.indexOf('/**', open)).matchAll(/'(\w+)'/g)].map((m) => m[1])
    expect([...FEATURE_IDS].sort()).toEqual(desktop.sort())
  })

  it('nests each tier inside the next', () => {
    for (const f of seed('standard').features) expect(seed('pro').features).toContain(f)
  })

  it('writes to the same address', () => {
    expect(source).toContain(`export const CONTACT_EMAIL = '${CONTACT_EMAIL}'`)
  })
})

describe('the built-in catalogue reads as the site always has', () => {
  const catalog = builtInCatalog()
  const plans = catalog.offered().map(publicPlan)

  it('offers all four, sells three, and recommends Standard', () => {
    expect(catalog.notes).toEqual([])
    expect(catalog.offered().map((p) => p.id)).toEqual([...IDS])
    expect(catalog.sellable().map((p) => p.id)).toEqual(['free', 'standard', 'pro'])
    expect(catalog.all.filter((p) => p.featured).map((p) => p.id)).toEqual(['standard'])
  })

  it('shows today’s figures', () => {
    const standard = plans.find((p) => p.id === 'standard')!
    const pro = plans.find((p) => p.id === 'pro')!
    expect(formatPlanPrice(standard.price.monthly)).toBe('$14')
    expect(formatPlanPrice(pro.price.monthly)).toBe('$30')
    expect(formatPlanPrice(monthlyFigure(standard, 'yearly'))).toBe('$13')
    expect(formatPlanPrice(monthlyFigure(pro, 'yearly'))).toBe('$27')
    expect(formatPlanPrice(standard.price.yearly!)).toBe('$156')
    expect(formatPlanPrice(pro.price.yearly!)).toBe('$324')
    // The Yearly switch has always said −10%, Pro's saving; Standard's rounds to 7%.
    expect(offersYearly(plans)).toBe(true)
    expect(yearlySaving(plans)).toBe(10)
  })

  it('names the next tier up, and the cheapest tier with a feature, as before', () => {
    expect(catalog.nextUp('free')?.id).toBe('standard')
    expect(catalog.nextUp('standard')?.id).toBe('pro')
    // Scale is quoted, not sold, so it is never the way up.
    expect(catalog.nextUp('pro')).toBeNull()
    expect(catalog.lowestWith('webOutput')?.id).toBe('standard')
    expect(catalog.lowestWith('recapSlides')?.id).toBe('pro')
  })

  it('carries every bullet, in order', () => {
    expect(catalog.byId('free')!.bullets).toHaveLength(15)
    expect(catalog.byId('standard')!.bullets).toHaveLength(6)
    expect(catalog.byId('pro')!.bullets).toHaveLength(7)
    expect(catalog.byId('scale')!.bullets).toEqual([
      'Everything in Pro',
      'More than three signed-in devices',
      'Custom allowances',
      'Priority support'
    ])
  })
})

/*
 * Whether each half of AutoSermon Cloud is live is a decision made in the
 * desktop app, one flag per half.
 *
 * The app refuses to offer a half while its flag is false; if the site's copy
 * said otherwise the workspace would show minutes or credits the app will not
 * spend, or hide them once the app does.
 */
describe('AutoSermon Cloud flags agree with the desktop app', () => {
  const desktopFlag = (name: string): RegExpExecArray | null =>
    new RegExp(`export const ${name}(?:\\s*:\\s*boolean)?\\s*=\\s*(true|false)\\b`).exec(cloudSource)

  it.each([
    ['CLOUD_AI_LIVE', CLOUD_AI_LIVE],
    ['CLOUD_TRANSCRIPTION_LIVE', CLOUD_TRANSCRIPTION_LIVE]
  ] as const)('%s is live on both sides or on neither', (name, web) => {
    const desktop = desktopFlag(name)
    expect(desktop, `src/shared/cloud.ts no longer declares ${name} as a literal`).not.toBeNull()
    expect(web).toBe(desktop![1] === 'true')
  })

  it('has no single Cloud flag left for a caller to read by mistake', () => {
    expect(cloudSource).not.toMatch(/export const CLOUD_LIVE\b/)
  })

  it('tags every bullet that names a Cloud allowance, and only those', () => {
    for (const tier of PLAN_SEED) {
      for (const b of tier.bullets) {
        const names = /ai credits/i.test(b.text) ? 'ai' : /cloud transcription/i.test(b.text) ? 'transcription' : undefined
        expect(b.cloud, `${tier.id}: ${b.text}`).toBe(names)
      }
    }
  })

  it('marks each Cloud allowance coming soon exactly while its half is not live', () => {
    const bullets = builtInCatalog().all.flatMap((p) => p.bullets)
    const credits = bullets.filter((b) => /ai credits/i.test(b))
    const minutes = bullets.filter((b) => /cloud transcription/i.test(b))
    expect(credits.length).toBeGreaterThan(0)
    expect(minutes.length).toBeGreaterThan(0)
    for (const b of credits) expect(b.endsWith('(coming soon)'), b).toBe(!CLOUD_AI_LIVE)
    for (const b of minutes) expect(b.endsWith('(coming soon)'), b).toBe(!CLOUD_TRANSCRIPTION_LIVE)
    // The marker is applied on the way out, never stored.
    for (const tier of PLAN_SEED) for (const b of tier.bullets) expect(b.text).not.toMatch(/coming soon/i)
  })
})

describe('allowance windows match the desktop', () => {
  it('starts weekly windows on Monday', () => {
    expect(windowStart('week', new Date('2026-09-02T12:00:00Z')).toISOString()).toBe('2026-08-31T00:00:00.000Z')
  })

  it('starts monthly windows on the first', () => {
    expect(windowStart('month', new Date('2026-09-17T12:00:00Z')).toISOString()).toBe('2026-09-01T00:00:00.000Z')
  })

  it('never rolls a lifetime window over', () => {
    expect(windowStart('lifetime', new Date()).getTime()).toBe(0)
  })
})
