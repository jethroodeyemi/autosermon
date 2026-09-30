/**
 * The web and desktop plan tables must not drift.
 *
 * The desktop decides what its UI offers; this side decides what actually gets
 * spent. If they disagree, an operator is told they have credits the gateway
 * will refuse — or worse, the gateway spends money the UI never warned about.
 *
 * This reads the desktop's entitlements module directly rather than importing
 * it, so no build step couples the two projects.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '../src/lib/cloud'
import { PLAN_IDS, PLANS, windowStart, yearlyMonthly, type PlanId } from '../src/lib/plans'

const DESKTOP = resolve(process.cwd(), '..', 'src', 'shared', 'entitlements.ts')
const source = readFileSync(DESKTOP, 'utf8')

const DESKTOP_CLOUD = resolve(process.cwd(), '..', 'src', 'shared', 'cloud.ts')
const cloudSource = readFileSync(DESKTOP_CLOUD, 'utf8')

/** Pulls one plan's literal limits out of the desktop source. */
function desktopLimits(plan: PlanId): Record<string, string> {
  const block = source.slice(source.indexOf(`  ${plan}: {`))
  // Slice from just past the opening brace: starting at `limits: {` lets the
  // `limits` key itself capture the first field and swallow it.
  const open = block.indexOf('limits: {') + 'limits: {'.length
  const limits = block.slice(open, block.indexOf('}', open))
  const out: Record<string, string> = {}
  for (const m of limits.matchAll(/(\w+):\s*([^,\n]+)/g)) {
    out[m[1]] = m[2].trim().replace(/_/g, '')
  }
  return out
}

describe('plan tables agree with the desktop app', () => {
  it('finds the desktop entitlements module', () => {
    expect(source).toContain('export const PLANS')
  })

  it.each<PlanId>(['free', 'standard', 'pro', 'scale'])('%s limits match', (id) => {
    const desktop = desktopLimits(id)
    const web = PLANS[id].limits

    expect(desktop.creditPeriod).toBe(`'${web.creditPeriod}'`)
    expect(desktop.minutePeriod).toBe(`'${web.minutePeriod}'`)
    expect(Number(desktop.aiCredits)).toBe(web.aiCredits)

    // The desktop writes minutes as an expression (30 * 60); evaluate it.
    const minutes = desktop.cloudMinutes.includes('*')
      ? desktop.cloudMinutes.split('*').reduce((a, b) => a * Number(b.trim()), 1)
      : Number(desktop.cloudMinutes)
    expect(minutes).toBe(web.cloudMinutes)

    const devices = desktop.devices.includes('INFINITY') ? Number.POSITIVE_INFINITY : Number(desktop.devices)
    expect(devices).toBe(web.devices)
  })

  it('prices match the pricing page', () => {
    expect(PLANS.free.price).toBe(0)
    expect(PLANS.standard.price).toBe(14)
    expect(PLANS.pro.price).toBe(30)
    // Scale has no price on purpose: anything past Pro is a conversation.
    expect(PLANS.scale.price).toBe(0)
    expect(yearlyMonthly(PLANS.standard)).toBe(13)
    expect(yearlyMonthly(PLANS.pro)).toBe(27)
  })

  it('keeps Scale unsellable on both sides', () => {
    expect(PLANS.scale.available).toBe(false)
    expect(source).toMatch(/scale:[\s\S]*?available:\s*false/)
  })

  it('nests each tier inside the next', () => {
    for (const f of PLANS.standard.features) expect(PLANS.pro.features).toContain(f)
  })

  it('unlocks the same features on both sides', () => {
    const quoted = (text: string): string[] => [...text.matchAll(/'(\w+)'/g)].map((m) => m[1])
    const list = (name: string): string[] => {
      const open = source.indexOf('= [', source.indexOf(`const ${name}`))
      return quoted(source.slice(open, source.indexOf(']', open)))
    }
    const standard = list('STANDARD_FEATURES')
    const pro = [...standard, ...list('PRO_FEATURES')]
    const free = quoted(source.slice(source.indexOf('  free: {')).match(/features: \[([^\]]*)\]/)![1])

    expect(PLANS.free.features).toEqual(free)
    expect(PLANS.standard.features).toEqual(standard)
    expect(PLANS.pro.features).toEqual(pro)
  })

  it.each<PlanId>(['free', 'standard', 'pro', 'scale'])('%s blurb matches', (id) => {
    const block = source.slice(source.indexOf(`  ${id}: {`))
    expect(block.match(/blurb: '([^']*)'/)![1]).toBe(PLANS[id].blurb)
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

  it('marks each Cloud allowance coming soon exactly while its half is not live', () => {
    const bullets = PLAN_IDS.flatMap((id) => PLANS[id].bullets)
    const credits = bullets.filter((b) => /ai credits/i.test(b))
    const minutes = bullets.filter((b) => /cloud transcription/i.test(b))
    expect(credits.length).toBeGreaterThan(0)
    expect(minutes.length).toBeGreaterThan(0)
    for (const b of credits) expect(b.endsWith('(coming soon)'), b).toBe(!CLOUD_AI_LIVE)
    for (const b of minutes) expect(b.endsWith('(coming soon)'), b).toBe(!CLOUD_TRANSCRIPTION_LIVE)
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
