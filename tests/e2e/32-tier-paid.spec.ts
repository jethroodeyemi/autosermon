/**
 * The paid tiers: Standard, Pro and Scale.
 *
 * Free is covered elsewhere. What is easy to get wrong — and expensive when it
 * is — lives above it: a church that pays $30 a month must get every one of
 * the six features it was sold, a church on $14 must get exactly three, and a
 * subscription that lapses must fall back to Free's allowances without
 * pretending the account never existed. (The AI features are sold by no tier:
 * AutoSermon Cloud's credits ration them, and the Cloud AI tests below run
 * them against a stand-in gateway.)
 *
 * Three things this file insists on that no other test does:
 *
 *   1. EVERY FeatureId, on every paid tier, through `gate()` — against a list
 *      written out here rather than derived from the table under test, so a
 *      feature quietly moved between tiers fails here instead of shipping.
 *   2. The same verdicts in the running app. A gate that says "allowed" while
 *      the switch stays dead is worth nothing, so the surfaces are probed for
 *      what they actually do: a control that can be clicked, a setting that
 *      changes, a menu label that stops naming a plan.
 *   3. That the main process re-checks. The renderer's plan is advisory — it
 *      runs on the operator's machine — so these seed the main process's own
 *      entitlement snapshot on disk and drive the paths that spend money.
 *
 * Scale is the odd one: quoted, never sold. It must appear nowhere as a
 * purchase and must never grant more than Pro, which is what stops a plan set
 * by mistake from handing out an unbounded account.
 */
import { _electron as electron, expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import { signedInProfile, startCloudGateway, STAND_IN_ANSWER, type CloudGateway } from './cloud-gateway'
import { CLOUD_TRANSCRIPTION_LIVE } from '../../src/shared/cloud'
import {
  CLOUD_INACTIVE,
  FEATURE_LABELS,
  cloudAiGate,
  PLANS,
  atDeviceLimit,
  effectivePlan,
  emptyUsage,
  gate,
  lowestPlanWith,
  planIncludes,
  remaining,
  sellablePlans,
  type AccountState,
  type FeatureId,
  type PlanId
} from '../../src/shared/entitlements'

/* ------------------------------------------------------------ the ladder */

/**
 * What each tier is sold with, written out by hand.
 *
 * Deriving these from `PLANS` would make the whole file a tautology: it would
 * agree with any table, including a wrong one. These are the pricing page's
 * bullets, transcribed once.
 */
const STANDARD_UNLOCKS: FeatureId[] = ['cloudTranscription', 'proPresenter', 'webOutput']

/** What Pro adds over Standard. */
const PRO_ADDS: FeatureId[] = ['aiImagesHd', 'recapSlides', 'advancedExport']

const EVERY_FEATURE: FeatureId[] = [...STANDARD_UNLOCKS, ...PRO_ADDS]

/** The tiers this file owns. Scale is here because a mis-set plan can reach it. */
const PAID: PlanId[] = ['standard', 'pro', 'scale']

const PAID_LIMITS: Record<'standard' | 'pro' | 'scale', { devices: number; credits: number; minutes: number }> = {
  standard: { devices: 2, credits: 15_000, minutes: 30 * 60 },
  pro: { devices: 3, credits: 40_000, minutes: 60 * 60 },
  // Scale is quoted, not sold: until an agreement says otherwise it is Pro.
  scale: { devices: 3, credits: 40_000, minutes: 60 * 60 }
}

/** A signed-in account on a live subscription, unless told otherwise. */
const account = (over: Partial<AccountState> = {}): AccountState => ({
  signedIn: true,
  email: 'spec32+paid@church.test',
  plan: 'standard',
  active: true,
  // The window must be the current one or `rollWindows` zeroes the usage a
  // test just seeded, and the quota assertions all pass for the wrong reason.
  usage: { ...emptyUsage(), since: new Date().toISOString() },
  ...over
})

const used = (plan: PlanId, over: Partial<AccountState['usage']>, active = true): AccountState =>
  account({ plan, active, usage: { ...emptyUsage(), since: new Date().toISOString(), ...over } })

/* ================================================================== gates */

test.describe('gate(): every feature, every paid tier', () => {
  test('the catalogue is exactly the features this file knows about', () => {
    // FEATURE_LABELS is a Record<FeatureId, string>, so its keys are the whole
    // type. A new feature must be assigned to a tier here deliberately,
    // not inherited by whichever list someone edited last.
    expect(Object.keys(FEATURE_LABELS).sort()).toEqual([...EVERY_FEATURE].sort())
  })

  test('Standard unlocks its three and refuses the three Pro adds', () => {
    const standard = account({ plan: 'standard' })

    for (const feature of STANDARD_UNLOCKS) {
      const g = gate(standard, feature)
      expect(g.allowed, `Standard should include ${feature}`).toBe(true)
      expect(g.reason).toBe('ok')
      // An allowed gate carries no message: anything else gets rendered.
      expect(g.message).toBe('')
    }

    for (const feature of PRO_ADDS) {
      const g = gate(standard, feature)
      expect(g.allowed, `${feature} must not be included with Standard`).toBe(false)
      expect(g.reason).toBe('upgrade')
      expect(g.needs?.id).toBe('pro')
      // The prompt has to name the feature and the plan that sells it, or the
      // operator is told to upgrade without being told to what.
      expect(g.message).toContain(FEATURE_LABELS[feature])
      expect(g.message).toContain('Pro')
    }
  })

  test('Pro unlocks all six', () => {
    const pro = account({ plan: 'pro' })
    for (const feature of EVERY_FEATURE) {
      expect(gate(pro, feature).allowed, `Pro should include ${feature}`).toBe(true)
    }
  })

  test('Scale unlocks what Pro unlocks and nothing beyond it', () => {
    const scale = account({ plan: 'scale' })
    for (const feature of EVERY_FEATURE) {
      expect(gate(scale, feature).allowed, `Scale should include ${feature}`).toBe(true)
    }
    // Same set, not merely a superset: an id in Scale that Pro lacks would be
    // a feature sold to nobody and enforceable by no gate.
    expect([...PLANS.scale.features].sort()).toEqual([...PLANS.pro.features].sort())
  })

  test('nesting holds: anything Standard unlocks, Pro and Scale unlock too', () => {
    const standard = account({ plan: 'standard' })
    const pro = account({ plan: 'pro' })
    const scale = account({ plan: 'scale' })

    for (const feature of EVERY_FEATURE) {
      if (!gate(standard, feature).allowed) continue
      expect(gate(pro, feature).allowed, `Pro must not lose ${feature}`).toBe(true)
      expect(gate(scale, feature).allowed, `Scale must not lose ${feature}`).toBe(true)
    }
    // And the same through the plan table, so a nesting break shows up whether
    // it is read through a gate or through the catalogue.
    for (const feature of PLANS.standard.features) {
      expect(planIncludes('pro', feature), `Pro must include ${feature}`).toBe(true)
    }
  })

  test('no gate anywhere offers Scale as the thing to buy', () => {
    // Scale has no price and no checkout. A prompt naming it is a dead end.
    for (const feature of EVERY_FEATURE) {
      expect(lowestPlanWith(feature)?.id).not.toBe('scale')
      for (const plan of ['free', ...PAID] as PlanId[]) {
        for (const metered of [undefined, 'credits', 'minutes'] as const) {
          const spent = used(plan, { credits: 10 ** 9, minutes: 10 ** 9 })
          expect(gate(spent, feature, metered).needs?.id).not.toBe('scale')
        }
      }
    }
    expect(sellablePlans().map((p) => p.id)).toEqual(['free', 'standard', 'pro'])
  })
})

/* ---------------------------------------------------------- allowances */

test.describe('paid allowances', () => {
  test('the device ladder is 2 / 3 / 3 and is enforced at the boundary', () => {
    for (const plan of PAID) {
      const cap = PAID_LIMITS[plan].devices
      expect(PLANS[plan].limits.devices, `${plan} device cap`).toBe(cap)
      expect(atDeviceLimit(used(plan, { devices: cap - 1 })), `${plan} below cap`).toBe(false)
      expect(atDeviceLimit(used(plan, { devices: cap })), `${plan} at cap`).toBe(true)
      expect(atDeviceLimit(used(plan, { devices: cap + 1 })), `${plan} over cap`).toBe(true)
    }
    // Scale is not a bigger plan. A church that needs more devices gets an
    // agreement, not a plan id set by hand that silently grants everything.
    expect(atDeviceLimit(used('scale', { devices: 4 }))).toBe(true)
  })

  test('credits and minutes refill monthly on every paid tier', () => {
    for (const plan of PAID) {
      expect(PLANS[plan].limits.aiCredits, `${plan} credits`).toBe(PAID_LIMITS[plan].credits)
      expect(PLANS[plan].limits.cloudMinutes, `${plan} minutes`).toBe(PAID_LIMITS[plan].minutes)
      // Free's lifetime transcription allowance is a trial. A paid plan that
      // inherited it would stop working for good part-way through a year.
      expect(PLANS[plan].limits.creditPeriod, `${plan} credit period`).toBe('month')
      expect(PLANS[plan].limits.minutePeriod, `${plan} minute period`).toBe('month')
    }
  })

  test('a metered gate opens up to the cap and shuts on it', () => {
    for (const plan of PAID) {
      const { credits, minutes } = PAID_LIMITS[plan]

      // AI credits are AutoSermon Cloud's, gated by cloudAiGate on every plan.
      const nearlyOut = used(plan, { credits: credits - 1, minutes: minutes - 1 })
      expect(cloudAiGate(nearlyOut).allowed, `${plan} last credit`).toBe(true)
      expect(remaining(nearlyOut, 'credits')).toBe(1)
      expect(gate(nearlyOut, 'cloudTranscription', 'minutes').allowed, `${plan} last minute`).toBe(true)

      const spent = used(plan, { credits, minutes })
      const g = cloudAiGate(spent)
      expect(g.allowed, `${plan} spent credits`).toBe(false)
      // Refused for the right reason: a Pro account out of credits cannot buy
      // its way out of the message, so an upgrade prompt would be a lie.
      expect(g.reason).toBe('quota')
      expect(g.message).toContain('AI credit')
      expect(g.message).toContain('month')
      expect(remaining(spent, 'credits')).toBe(0)

      const m = gate(spent, 'cloudTranscription', 'minutes')
      expect(m.reason, `${plan} spent minutes`).toBe('quota')
      expect(m.message).toContain('cloud transcription minute')
      expect(m.message).toContain(PLANS[plan].name)

      // Quota is about the meter that is drawn from, not the account: work
      // that spends nothing still starts.
      expect(gate(spent, 'proPresenter').allowed).toBe(true)
      expect(gate(spent, 'webOutput').allowed).toBe(true)
    }
  })

  test('a spent Standard is pointed at Pro; a spent Pro is pointed at nothing', () => {
    const standard = used('standard', { credits: PAID_LIMITS.standard.credits })
    expect(cloudAiGate(standard).needs?.id).toBe('pro')

    for (const plan of ['pro', 'scale'] as PlanId[]) {
      const spent = used(plan, { credits: PAID_LIMITS.pro.credits })
      // There is nothing above Pro on sale, so the prompt offers none. This is
      // the assertion that stops "Upgrade to Scale" ever being rendered.
      expect(cloudAiGate(spent).needs, `${plan} has no upgrade`).toBeNull()
    }
  })
})

/* -------------------------------------------------------------- lapsed */

test.describe('a lapsed paid subscription', () => {
  test('drops to Free limits while still reporting the plan being billed', () => {
    for (const plan of PAID) {
      const lapsed = account({ plan, active: false })

      // Both halves matter. The limits in force are Free's...
      expect(effectivePlan(lapsed).id, `${plan} falls back`).toBe('free')
      expect(remaining(lapsed, 'credits')).toBe(PLANS.free.limits.aiCredits)
      expect(remaining(lapsed, 'minutes')).toBe(PLANS.free.limits.cloudMinutes)
      expect(atDeviceLimit(used(plan, { devices: 1 }, false)), `${plan} device cap falls to 1`).toBe(true)

      // ...and the account is still the account: the snapshot keeps the plan
      // the church is billed for, so the app can say what lapsed rather than
      // presenting a paying customer as a stranger on Free.
      expect(lapsed.signedIn).toBe(true)
      expect(lapsed.plan, `${plan} is still the billed plan`).toBe(plan)
      expect(lapsed.email).toBeTruthy()
    }
  })

  test('re-locks every paid feature, naming the plan that would restore it', () => {
    const lapsed = account({ plan: 'pro', active: false })

    for (const feature of EVERY_FEATURE) {
      const g = gate(lapsed, feature)
      if (feature === 'cloudTranscription') {
        // Free keeps cloud transcription, so a lapse does not take it away —
        // it only shrinks the allowance behind it.
        expect(g.allowed).toBe(true)
        continue
      }
      expect(g.allowed, `${feature} must re-lock when the subscription lapses`).toBe(false)
      // Signed in, so the prompt is an upgrade rather than a sign-in.
      expect(g.reason).toBe('upgrade')
      expect(g.needs?.id).toBe(PRO_ADDS.includes(feature) ? 'pro' : 'standard')
    }
  })

  test('measures usage against Free, so a paid-sized month is already over budget', () => {
    // 150 minutes is a quiet month on Pro and more than a lifetime on Free.
    const usage = { minutes: 150 }
    expect(gate(used('pro', usage), 'cloudTranscription', 'minutes').allowed).toBe(true)

    const lapsed = used('pro', usage, false)
    const g = gate(lapsed, 'cloudTranscription', 'minutes')
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe('quota')
    expect(remaining(lapsed, 'minutes')).toBe(0)
  })
})

/* ============================================================ the app */

let h: Harness

test.beforeAll(async () => {
  h = await launch({ env: NO_AI_KEYS })
})

test.afterAll(async () => {
  await h?.close()
})

/**
 * Pushes an entitlement snapshot into the renderer along the path main uses.
 *
 * `handleEvent` is the store's own reducer for `account:changed`, so this is
 * the same journey a real gateway sync takes — not a shortcut past it.
 */
const asPlan = async (plan: PlanId, over: Partial<AccountState> = {}): Promise<void> => {
  const next = account({ plan, ...over })
  await h.page.evaluate((a) => {
    const store = (
      window as unknown as { __STORE__: { getState: () => { handleEvent: (e: unknown) => void } } }
    ).__STORE__
    store.getState().handleEvent({ type: 'account:changed', account: a })
  }, next)
  await h.page.waitForTimeout(140)
}

const openSettings = async (page: string, tab?: string): Promise<void> => {
  await h.page.evaluate(
    (p) => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setSettingsPage: (x: string, t?: string) => void } } }
      ).__STORE__
      store.getState().setSettingsPage(p.page, p.tab)
    },
    { page, tab }
  )
  await h.page.waitForTimeout(260)
}

test.describe('the account page reports each paid tier honestly', () => {
  test.afterAll(async () => {
    await asPlan('free', { signedIn: false, active: false, email: null })
  })

  /**
   * Every number the operator is shown, per tier, read off the real page.
   *
   * Devices and AI credits. There is no cloud transcription meter: cloud
   * transcription is not live.
   */
  const EXPECTED: Record<'standard' | 'pro' | 'scale', { name: string; devices: string; credits: string }> = {
    standard: { name: 'Standard', devices: '0 / 2', credits: '0 / 15,000' },
    pro: { name: 'Pro', devices: '0 / 3', credits: '0 / 40,000' },
    scale: { name: 'Scale', devices: '0 / 3', credits: '0 / 40,000' }
  }

  /** 38 covers the device cap itself. */
  const seatMeter = (): Locator =>
    h.page.locator('[class*="listRow"]').filter({ hasText: 'Devices signed in' })

  const creditMeter = (period: 'week' | 'month'): Locator =>
    h.page.locator('[class*="listRow"]').filter({ hasText: `AI credits this ${period}` })

  for (const plan of PAID) {
    test(`${plan} shows its own allowances, not another tier's`, async () => {
      const want = EXPECTED[plan as 'standard' | 'pro' | 'scale']
      await asPlan(plan)
      await openSettings('account')

      await expect(h.page.getByText('spec32+paid@church.test')).toBeVisible()
      // A cap read from the wrong tier is the whole bug this catches.
      await expect(seatMeter()).toContainText(want.devices)
      await expect(creditMeter('month')).toContainText(want.credits)
      // Nothing on the page promises cloud transcription, which is not live.
      await expect(h.page.getByText(/Cloud transcription/)).toHaveCount(0)
      // A live subscription says nothing about being inactive.
      await expect(h.page.getByText('subscription inactive')).toBeHidden()
    })
  }

  test('a lapsed Pro is metered against Free while the app still knows it is signed in', async () => {
    await asPlan('pro', { active: false })
    await openSettings('account')

    // Free's seat, not Pro's three, and Free's weekly credits.
    await expect(seatMeter()).toContainText('0 / 1')
    await expect(creditMeter('week')).toContainText('0 / 200')
    await expect(h.page.getByText('subscription inactive')).toBeVisible()

    // The account is not lost: the operator is still signed in as themselves.
    await expect(h.page.getByText('spec32+paid@church.test')).toBeVisible()
    expect((await storeState<AccountState>(h.page, 'account')).plan).toBe('pro')
  })

  test('offers no way to buy Scale, and does not push an upgrade at a paid tier', async () => {
    await asPlan('pro')
    await openSettings('account')

    // Scale appears in the comparison so an operator can see the ladder, but
    // it is marked as a conversation and nothing on the page sells it.
    await expect(h.page.getByText('by arrangement')).toBeVisible()
    for (const label of [/buy/i, /choose/i, /^start scale/i, /upgrade to scale/i]) {
      await expect(h.page.getByRole('button', { name: label })).toHaveCount(0)
    }
    // The header's Upgrade prompt is for Free. A paying church is not nagged.
    await expect(h.page.locator('[data-tour="upgrade"]')).toBeHidden()

    await asPlan('scale')
    await expect(h.page.locator('[data-tour="upgrade"]')).toBeHidden()
  })
})

/* ------------------------------------------------- gated surfaces */

/**
 * The gated surfaces, each probed for what it lets the operator DO.
 *
 * `locked` returns true when the feature cannot be started. Presence is not
 * the test: a locked settings row is a disabled button, a locked menu item
 * names the plan in its own label, and a refused segmented control leaves the
 * store's value alone.
 */
interface Surface {
  feature: FeatureId
  name: string
  locked: (page: Page) => Promise<boolean>
}

/*
 * The AI slide builder, the assistant and the schedule importer are not here.
 * They were plan-gated only to ration AutoSermon Cloud; credits do that now,
 * on every plan, and on the church's own provider they cost us nothing. The
 * Cloud AI tests at the end of this file cover them on Cloud.
 */
const SURFACES: Surface[] = [
  {
    feature: 'webOutput',
    name: 'Settings → Display → Web display',
    async locked(page) {
      await openSettings('display', 'Web display')
      // A locked row is still a button, but a disabled one.
      return (await page.getByRole('button', { name: /Show the audience screen in a browser on your network/, disabled: false }).count()) === 0
    }
  },
  {
    feature: 'proPresenter',
    name: 'Settings → Integrations → ProPresenter',
    async locked(page) {
      await openSettings('integrations')
      return (await page.getByRole('button', { name: /Writes what is on screen to text files/, disabled: false }).count()) === 0
    }
  }
]

test.describe('what the paid tiers actually unlock in the app', () => {
  test.afterAll(async () => {
    await asPlan('free', { signedIn: false, active: false, email: null })
  })

  test('Standard unlocks each of its gated surfaces, and Pro keeps every one', async () => {
    const onStandard: Record<string, boolean> = {}
    const onPro: Record<string, boolean> = {}

    for (const surface of SURFACES) {
      await asPlan('standard')
      onStandard[surface.name] = await surface.locked(h.page)
      await asPlan('pro')
      onPro[surface.name] = await surface.locked(h.page)
    }

    for (const surface of SURFACES) {
      expect(onStandard[surface.name], `${surface.name} should be usable on Standard`).toBe(false)
      // The nesting property, asserted against the running UI rather than the
      // table: a feature Standard can start, Pro can start.
      if (!onStandard[surface.name]) {
        expect(onPro[surface.name], `${surface.name} must stay usable on Pro`).toBe(false)
      }
    }
  })

  test('Scale unlocks the same surfaces as Pro', async () => {
    for (const surface of SURFACES) {
      await asPlan('scale')
      expect(await surface.locked(h.page), `${surface.name} on Scale`).toBe(false)
    }
  })

  test('a lapsed Pro loses each one, and each one names the plan that brings it back', async () => {
    for (const surface of SURFACES) {
      await asPlan('pro', { active: false })
      expect(await surface.locked(h.page), `${surface.name} must re-lock when Pro lapses`).toBe(true)
    }

    // The prompt has to be actionable. Standard is the cheapest plan carrying
    // these, so that is what the notes offer.
    await openSettings('display', 'Web display')
    await expect(h.page.getByText(/Web output is included with Standard\./)).toBeVisible()
    await expect(h.page.getByRole('button', { name: 'Upgrade to Standard' })).toBeVisible()
  })

  test('the ProPresenter switch changes a real setting on Standard and cannot be reached when lapsed', async () => {
    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: false } })

    await asPlan('standard')
    await openSettings('integrations')
    await h.page.getByRole('button', { name: /Writes what is on screen to text files/ }).click()
    // The effect, not the affordance: the setting the output actually reads.
    await expect.poll(() => storeState<boolean>(h.page, 'settings.integrations.proPresenter')).toBe(true)

    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: false } })
    await asPlan('pro', { active: false })
    await openSettings('integrations')
    await expect(h.page.getByRole('button', { name: /Writes what is on screen to text files/ })).toBeDisabled()
    await h.page.getByRole('button', { name: /Writes what is on screen to text files/ }).click({ force: true })
    expect(await storeState<boolean>(h.page, 'settings.integrations.proPresenter')).toBe(false)
  })

  test('Online Bible search is not plan-locked, and without a provider says it needs one', async () => {
    /*
     * Online search is not sold by any plan: a lapsed Pro switches it on as
     * readily as Standard. The main process here is signed out, so AutoSermon
     * Cloud is not a provider, and with no key connected the chip beside the
     * switch says so and opens Settings → AI providers.
     */
    await asPlan('pro', { active: false })
    await goTo(h.page, 'bible')
    // The switch is on the Search tab only; the chapter browser does not search.
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.getByRole('tab', { name: 'Online' }).first().click()
    await expect.poll(() => storeState<boolean>(h.page, 'bibleSearchLocal')).toBe(false)

    // The search chip, not the AI notes switch's own chip beside the Detected panel.
    const searchChip = h.page.locator('button[title^="Online search needs an AI provider"]')
    const chip = searchChip.first()
    await expect(chip).toBeVisible()
    await chip.click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('ai')

    await goTo(h.page, 'bible')
    await h.page.getByRole('tab', { name: 'Offline' }).first().click()
    await expect.poll(() => storeState<boolean>(h.page, 'bibleSearchLocal')).toBe(true)
    await expect(searchChip).toHaveCount(0)
  })

  test('spent credits lock nothing while Cloud is not the provider in use', async () => {
    await asPlan('pro', { usage: { ...emptyUsage(), since: new Date().toISOString(), credits: 40_000 } })
    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }
      ).__STORE__
      store.getState().setOverlay({ assistantOpen: true })
    })

    // The store says Pro with every credit spent, but main is signed out, so
    // Cloud is not in use: what the assistant is missing is a provider, not
    // credits or a plan.
    const banner = h.page.getByRole('status').filter({ hasText: /assistant/ })
    await expect(banner).toContainText('The assistant needs an AI provider')
    await expect(banner).not.toContainText('credit')
    await expect(banner.getByRole('button', { name: 'Set up AI provider' })).toBeVisible()
    await expect(h.page.getByRole('button', { name: /Upgrade to Scale/ })).toHaveCount(0)

    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }
      ).__STORE__
      store.getState().setOverlay({ assistantOpen: false })
    })
  })
})

/* --------------------------------------------- the main process re-checks */

test.describe('the renderer cannot grant itself a plan', () => {
  test('main refuses cloud work while its own snapshot says Free, whatever the store says', async () => {
    // Everything in the renderer runs on the operator's machine. This is the
    // property that makes the gates above advisory rather than load-bearing.
    await asPlan('pro')
    expect((await storeState<AccountState>(h.page, 'account')).plan).toBe('pro')

    let message = ''
    await invoke(h.page, 'ai:complete', {
      provider: 'cloud',
      model: '',
      messages: [{ role: 'user', content: 'Two lines about grace.' }]
    }).catch((err: Error) => {
      message = err.message
    })

    // Main is signed out, so it refuses a Cloud completion whatever the store
    // claims, and with no provider connected it says what to add.
    expect(message, 'main must refuse a cloud completion').toContain('No AI provider is set up')
    expect(message).not.toContain('Standard')
    await asPlan('free', { signedIn: false, active: false, email: null })
  })
})

/* ------------------------------------------ main, holding a paid plan */

/**
 * Launches the app with an entitlement snapshot already on disk.
 *
 * The harness's `launch()` makes its own throwaway userData directory and
 * starts immediately, so there is no moment to seed one. This is the same
 * launch with `account.json` written first — which is exactly what the main
 * process persists after a gateway sync, so the app boots believing it is on
 * the plan the test names, without a gateway or a token in sight.
 */
async function launchSeeded(seed: AccountState): Promise<Harness> {
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-32-'))
  writeFileSync(
    join(userData, 'account.json'),
    JSON.stringify({ version: 1, account: seed, unreported: { credits: 0, minutes: 0 } }, null, 2),
    'utf8'
  )

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  const app = await electron.launch({
    args: [
      join(process.cwd(), 'out/main/index.js'),
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${userData}`
    ],
    env: {
      ...env,
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      AUTOSERMON_SKIP_ONBOARDING: '1',
      // No token here, and never the real site if there were one.
      AUTOSERMON_GATEWAY: 'http://127.0.0.1:9'
    },
    timeout: 60_000
  })

  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('header', { timeout: 30_000 })

  return {
    app,
    page,
    userData,
    async close() {
      await app.close().catch(() => undefined)
      rmSync(userData, { recursive: true, force: true })
    }
  }
}

/** What every AI request answers while no provider is connected (ai/providers.ts). */
const NO_PROVIDER = 'No AI provider is set up. Sign in for AutoSermon Cloud, or add an API key in Settings → AI providers.'

/** The error a cloud completion comes back with, or '' when it succeeds. */
const cloudCompletionError = async (page: Page): Promise<string> => {
  let message = ''
  await invoke(page, 'ai:complete', {
    provider: 'cloud',
    model: '',
    messages: [{ role: 'user', content: 'One sentence on Psalm 23.' }]
  }).catch((err: Error) => {
    message = err.message
  })
  return message
}

/** The error `transcribe:start('cloud')` comes back with, or '' when it starts. */
const cloudTranscribeError = async (page: Page): Promise<string> => {
  let message = ''
  await invoke(page, 'transcribe:start', 'cloud').catch((err: Error) => {
    message = err.message
  })
  await invoke(page, 'transcribe:stop').catch(() => undefined)
  return message
}

test.describe('main enforces the plan it actually holds', () => {
  test('an active Pro snapshot with no token fails cloud transcription only for want of a sign-in', async () => {
    test.skip(!CLOUD_TRANSCRIPTION_LIVE, 'AutoSermon Cloud transcription is not live')
    const seeded = await launchSeeded(account({ plan: 'pro' }))
    try {
      const state = await invoke<AccountState>(seeded.page, 'account:state')
      expect(state.plan).toBe('pro')
      expect(state.active).toBe(true)

      const asr = await cloudTranscribeError(seeded.page)
      expect(asr).toContain('Sign in to use AutoSermon Cloud transcription')
    } finally {
      await seeded.close()
    }
  })

  test('a lapsed Pro snapshot is refused like Free, and still reports Pro', async () => {
    const seeded = await launchSeeded(account({ plan: 'pro', active: false }))
    try {
      // The state the app keeps: still Pro, plainly not active. Both halves,
      // because falling back to Free is not the same as forgetting the plan.
      const state = await invoke<AccountState>(seeded.page, 'account:state')
      expect(state.plan).toBe('pro')
      expect(state.active).toBe(false)
      expect(state.signedIn).toBe(true)
      expect(effectivePlan(state).id).toBe('free')

      // And a Cloud completion is refused because the plan is paused, with
      // the way to fix it, rather than dropping to Free's credits.
      const ai = await cloudCompletionError(seeded.page)
      expect(ai).toContain(CLOUD_INACTIVE)
    } finally {
      await seeded.close()
    }
  })

  test('a Standard snapshot with the month spent refuses cloud transcription on quota, not on tier', async () => {
    test.skip(!CLOUD_TRANSCRIPTION_LIVE, 'AutoSermon Cloud transcription is not live')
    const seeded = await launchSeeded(
      used('standard', { credits: PAID_LIMITS.standard.credits, minutes: PAID_LIMITS.standard.minutes })
    )
    try {
      const asr = await cloudTranscribeError(seeded.page)
      expect(asr).toContain('You have used every cloud transcription minute on Standard.')
    } finally {
      await seeded.close()
    }
  })

  test('a spent month that has since rolled over starts the new one at zero', async () => {
    // The allowance is monthly, so a church that burned everything in August
    // must be able to run the first Sunday in September. The window is
    // recomputed from the stamp on disk, not from anything the gateway says,
    // because the gateway may be unreachable on the morning it matters.
    const lastMonth = new Date()
    lastMonth.setUTCDate(1)
    lastMonth.setUTCDate(0)
    const seeded = await launchSeeded(
      account({
        plan: 'standard',
        usage: {
          credits: PAID_LIMITS.standard.credits,
          minutes: PAID_LIMITS.standard.minutes,
          devices: 1,
          since: lastMonth.toISOString()
        }
      })
    )
    try {
      const state = await invoke<AccountState>(seeded.page, 'account:state')
      expect(state.usage.credits, 'last month’s credits must not carry over').toBe(0)
      expect(state.usage.minutes).toBe(0)

      // And the gate opens again: the refusal is gone, and what is left is
      // reaching the gateway, which this profile has no token for.
      const ai = await cloudCompletionError(seeded.page)
      expect(ai).not.toContain('credits are used up')
      expect(ai).toContain('Could not reach AutoSermon Cloud')
    } finally {
      await seeded.close()
    }
  })

  test('a Scale snapshot is capped at Pro rather than granting an open account', async () => {
    const seeded = await launchSeeded(used('scale', { credits: PAID_LIMITS.pro.credits }))
    try {
      const state = await invoke<AccountState>(seeded.page, 'account:state')
      expect(state.plan).toBe('scale')
      // Scale's ceiling is Pro's. A plan id set by hand cannot buy an
      // unmetered account.
      expect(remaining(state, 'credits')).toBe(0)
    } finally {
      await seeded.close()
    }
  })
})

/* ------------------------------------ AutoSermon Cloud AI, stood in */

/**
 * Paid plans on AutoSermon Cloud AI, against a stand-in gateway
 * (./cloud-gateway.ts) — never the real site or DigitalOcean.
 *
 * One app, signed in with a token the stand-in accepts and no AI key of its
 * own. The plan and the credits are changed on the stand-in's snapshot and
 * read back with `account:refresh`, the way a real sync would.
 */
test.describe('AutoSermon Cloud AI on the paid plans', () => {
  let gw: CloudGateway
  let cloudApp: Harness

  const setPlan = async (plan: PlanId, credits = 0): Promise<void> => {
    gw.snapshot.plan = plan
    gw.snapshot.active = true
    gw.snapshot.usage.credits = credits
    await invoke(cloudApp.page, 'account:refresh')
    await expect
      .poll(async () => {
        const a = await invoke<AccountState>(cloudApp.page, 'account:state')
        return `${a.plan}:${a.usage.credits}`
      })
      .toBe(`${plan}:${credits}`)
  }

  const complete = async (feature?: string): Promise<{ text: string; error: string }> => {
    let error = ''
    const res = await invoke<{ text: string }>(cloudApp.page, 'ai:complete', {
      model: '',
      messages: [{ role: 'user', content: 'One sentence on Psalm 23.' }],
      ...(feature ? { feature } : {})
    }).catch((err: Error) => {
      error = err.message
      return { text: '' }
    })
    return { text: res.text, error }
  }

  test.beforeAll(async () => {
    gw = await startCloudGateway('pro')
    cloudApp = await launch({ userData: signedInProfile(gw), env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: gw.url } })
    // A local Ollama must not count as the church's own provider here.
    await invoke(cloudApp.page, 'settings:patch', { ai: { providers: { ollama: { baseUrl: 'http://127.0.0.1:9' } } } })
    await expect
      .poll(async () => (await invoke<AccountState>(cloudApp.page, 'account:state')).syncedAt, { timeout: 20_000 })
      .toBeTruthy()
    await invoke(cloudApp.page, 'ai:providers')
  })

  test.afterAll(async () => {
    await cloudApp?.close()
    await gw?.close()
  })

  test('an active Pro account is answered by AutoSermon Cloud, through the gateway, with the device token', async () => {
    await setPlan('pro')
    const before = gw.chats.length
    const { text, error } = await complete()
    expect(error).toBe('')
    expect(text).toBe(STAND_IN_ANSWER)
    expect(gw.chats.length).toBe(before + 1)
    const chat = gw.chats[gw.chats.length - 1]
    expect(chat.path).toBe('/api/v1/ai/chat')
    expect(chat.auth).toBe(`Bearer ${gw.token}`)
    // The gateway's count is the one the app shows.
    await expect
      .poll(async () => (await invoke<AccountState>(cloudApp.page, 'account:state')).usage.credits)
      .toBe(gw.snapshot.usage.credits)
  })

  test('a Standard account with the month spent is refused on quota before anything is sent', async () => {
    await setPlan('standard', PAID_LIMITS.standard.credits)
    const before = gw.chats.length
    const { error } = await complete()
    expect(error).toContain('This month’s AI credits are used up; upgrade to Pro or add an AI provider key.')
    expect(error).not.toContain('needs an account')
    expect(gw.chats.length).toBe(before)
  })

  test('a spent Pro account is offered no upgrade, only its own key', async () => {
    await setPlan('pro', PAID_LIMITS.pro.credits)
    const { error } = await complete()
    expect(error).toContain('This month’s AI credits are used up; add an AI provider key to keep going.')
    expect(error).not.toMatch(/Scale/)
  })

  test('recap slides on Cloud stay a Pro feature, and the gateway is told which feature it is', async () => {
    await setPlan('standard')
    const before = gw.chats.length
    const refused = await complete('recapSlides')
    expect(refused.error).toContain('Sermon recap slides is included with Pro.')
    expect(gw.chats.length).toBe(before)

    await setPlan('pro')
    const allowed = await complete('recapSlides')
    expect(allowed.error).toBe('')
    expect(gw.chats[gw.chats.length - 1].feature).toBe('recapSlides')
    // A request for no plan feature names none.
    await complete()
    expect(gw.chats[gw.chats.length - 1].feature).toBeNull()
  })

  test('a lapsed subscription pauses Cloud with the way to fix it', async () => {
    gw.snapshot.active = false
    await invoke(cloudApp.page, 'account:refresh')
    await expect.poll(async () => (await invoke<AccountState>(cloudApp.page, 'account:state')).active).toBe(false)
    const before = gw.chats.length
    const { error } = await complete()
    expect(error).toContain(CLOUD_INACTIVE)
    expect(gw.chats.length).toBe(before)
    await setPlan('pro')
  })

  test('the account page shows the credits the gateway counted', async () => {
    await setPlan('standard', 1234)
    await cloudApp.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
        .getState()
        .setSettingsPage('account')
    )
    await expect(
      cloudApp.page.locator('[class*="listRow"]').filter({ hasText: 'AI credits this month' })
    ).toContainText('1,234 / 15,000')
  })
})

/* ------------------------------------------------------ Scale is not sold */

test.describe('Scale is never purchasable', () => {
  const GATEWAY = 'http://localhost:3000'

  /** The pricing page's markup for one plan, or null when the site is down. */
  const planCard = async (id: PlanId): Promise<string | null> => {
    let html: string
    try {
      const res = await fetch(`${GATEWAY}/pricing`, { signal: AbortSignal.timeout(20_000) })
      if (!res.ok) return null
      html = await res.text()
    } catch {
      return null
    }
    const at = html.indexOf(`data-plan="${id}"`)
    if (at < 0) return ''
    const end = html.indexOf('</article>', at)
    return html.slice(at, end < 0 ? at + 4000 : end)
  }

  test('the pricing page offers Scale a conversation, never a checkout', async () => {
    const card = await planCard('scale')
    test.skip(card === null, 'the web dev server is not running on :3000')
    expect(card, 'the pricing page should still list Scale').toBeTruthy()

    // Every sellable tier links to sign-up; Scale must not, or a church can
    // start a subscription for a plan Stripe has no price for.
    expect(card).toContain('Talk to us')
    expect(card).toContain('mailto:hello@autosermon.app')
    expect(card).not.toContain('href="/sign-up"')
    expect(card).not.toContain('Start Scale')

    const standard = await planCard('standard')
    expect(standard, 'Standard is sold, so it does link to sign-up').toContain('href="/sign-up"')
  })

  test('the pricing page does not put a price on a plan that has none', async () => {
    const card = await planCard('scale')
    test.skip(card === null, 'the web dev server is not running on :3000')

    // Scale is quoted. Rendering it the way Free is rendered — "$0 forever" —
    // advertises multi-site support, more than three devices and priority
    // support at no charge.
    expect(card).not.toContain('>forever<')
  })
})
