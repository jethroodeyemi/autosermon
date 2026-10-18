/**
 * The plan tiers from the gateway's database.
 *
 * The owner switches a tier on or off in the database. /api/v1/plans lists
 * the tiers on offer, and /api/v1/me describes a church's own tier even once
 * it is switched off (`planDetail`). These run the app against the stand-in
 * gateway (./cloud-gateway.ts) and check what an operator actually meets:
 *
 *   1. Standard switched off is offered nowhere: not in setup's plan step,
 *      not in Settings → Account, and every upgrade names Pro instead, in the
 *      window's Web output lock and at the main process's display route.
 *      Switched back on, it is back at the next refresh.
 *   2. The list read survives a relaunch with no network.
 *   3. A server from before the plan table answers a 404 page: the bundled
 *      table stays in force, and the app does not keep asking.
 *   4. A church still on Standard after it is switched off keeps every
 *      feature it pays for, and sees its tier as no longer offered.
 *
 * Specs 31, 32 and 38 cover the bundled table itself.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_AI_KEYS, invoke, launch, type Harness } from './helpers'
import { seededPlans, signedInProfile, startCloudGateway, type CloudGateway } from './cloud-gateway'
import type { AccountState } from '../../src/shared/entitlements'
import type { WirePlan } from '../../src/shared/plan-catalog'

const SETUP = '[role="dialog"][aria-label="Set up AutoSermon"]'
const NO_STANDARD = 'spec168-no-standard'

/** The seeded tiers with Standard switched off, as /api/v1/plans then lists them. */
const withoutStandard = (): { version: string; plans: WirePlan[] } => ({
  version: NO_STANDARD,
  plans: seededPlans().filter((p) => p.id !== 'standard')
})

/** Standard as /me describes it, once switched off, to a church still on it. */
const standardOff = (): WirePlan => ({ ...seededPlans().find((p) => p.id === 'standard')!, active: false })

type Store = {
  getState: () => { setSettingsPage: (page: string, tab?: string) => void; setOverlay: (o: unknown) => void }
}

/** Launches signed in against the stand-in, once its first /me has landed. */
async function launchAgainst(gw: CloudGateway): Promise<Harness> {
  const h = await launch({ userData: signedInProfile(gw), env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: gw.url } })
  await expect
    .poll(async () => (await invoke<AccountState>(h.page, 'account:state')).syncedAt, { timeout: 20_000 })
    .toBeTruthy()
  return h
}

const catalogVersion = async (page: Page): Promise<string | null> =>
  (await invoke<AccountState>(page, 'account:state')).catalog?.version ?? null

async function openSettings(page: Page, id: string, tab?: string): Promise<void> {
  await page.evaluate(
    ([p, t]) => (window as unknown as { __STORE__: Store }).__STORE__.getState().setSettingsPage(p, t),
    [id, tab] as const
  )
  await page.waitForTimeout(400)
}

/** Settings → Account's Plans card. */
const plansCard = (page: Page): Locator =>
  // The page is a section too, and holds the card: the innermost match, last in the document, is the card.
  page.locator('section').filter({ has: page.locator('[class*="cardTitle"]', { hasText: /^Plans$/ }) }).last()

/** The devices card's warning, shown once no seat is free. */
const seatNote = (page: Page): Locator =>
  page.locator('section').filter({ hasText: 'Devices signed in' }).last().locator('[class*="noteWarn"]')

/** Settings → Display's Web display switch, found by the line an operator reads. */
const webSwitch = (page: Page): Locator =>
  page.locator('button,div').filter({ hasText: 'Show the audience screen in a browser on your network' }).last()

/** Opens setup at one of its steps; signed in, Plan is step 3 and Output step 5. */
async function openSetupAt(page: Page, step: number): Promise<void> {
  if (!(await page.locator(SETUP).count())) {
    await page.evaluate(() => (window as unknown as { __STORE__: Store }).__STORE__.getState().setOverlay({ onboardingOpen: true }))
    await page.waitForSelector(SETUP)
  }
  await page.locator(`${SETUP} [aria-label^="Step ${step}:"]`).click()
  await page.waitForTimeout(300)
}

async function closeSetup(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.locator(SETUP)).toHaveCount(0)
}

const planCards = (page: Page): Locator => page.locator(`${SETUP} [class*="plans"] > button`)

/**
 * What the local server's /display route answers. The route makes the main
 * process's own plan check, which no renderer state can talk round.
 */
async function displayRoute(page: Page, port: number): Promise<{ status: number; text: string }> {
  await invoke(page, 'settings:patch', { network: { port }, display: { web: { enabled: true } } })
  const status = await invoke<{ running: boolean }>(page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  const res = await fetch(`http://127.0.0.1:${port}/display`)
  return { status: res.status, text: await res.text() }
}

/* ------------------------------------------------- 1. Standard switched off */

test.describe('Standard switched off', () => {
  test.describe.configure({ mode: 'serial' })

  let gw: CloudGateway
  let h: Harness
  /** The relaunch in the last test, which owns the profile from then on. */
  let again: Harness | null = null

  test.beforeAll(async () => {
    gw = await startCloudGateway('free')
    gw.plans = withoutStandard()
    h = await launchAgainst(gw)
    await expect.poll(() => catalogVersion(h.page), { timeout: 20_000 }).toBe(NO_STANDARD)
  })

  test.afterAll(async () => {
    if (again) await again.close()
    else await h?.close()
    await gw?.close()
  })

  test('setup’s plan step offers Free and Pro, and still names Scale beneath them', async () => {
    await openSetupAt(h.page, 3)
    await expect(h.page.locator(`${SETUP} [class*="counter"]`)).toContainText('Plan')
    await expect(planCards(h.page)).toHaveCount(2)
    await expect(planCards(h.page).nth(0)).toContainText('Free')
    await expect(planCards(h.page).nth(0)).toContainText('$0')
    await expect(planCards(h.page).nth(1)).toContainText('Pro')
    await expect(planCards(h.page).nth(1)).toContainText('$30')
    await expect(h.page.locator(SETUP)).not.toContainText('Standard')
    // Scale is still offered, as a conversation: past the most devices on sale.
    await expect(h.page.locator(SETUP)).toContainText('Need more than 3 devices?')
    await expect(h.page.getByRole('button', { name: 'Contact us about Scale' })).toBeVisible()

    // The Output step's web display names the plan that now sells it.
    await openSetupAt(h.page, 5)
    const web = h.page.locator(`${SETUP} [class*="list"] button`).filter({ hasText: 'Web display' })
    await expect(web).toBeDisabled()
    await expect(web).toContainText('Pro')
    await expect(web).not.toContainText('Standard')
    await closeSetup(h.page)
  })

  test('Settings → Account lists Free, Pro and Scale, and names Pro for more seats', async () => {
    await openSettings(h.page, 'account')
    const card = plansCard(h.page)
    await expect(card).toContainText('Free')
    await expect(card).toContainText('$30 / month')
    await expect(card).toContainText('Scale')
    await expect(card).toContainText('by arrangement')
    await expect(card).not.toContainText('Standard')

    // Free's one seat is this computer, so the note offers the next tier with more.
    await expect(seatNote(h.page)).toContainText('Pro covers 3.')
    await expect(seatNote(h.page)).not.toContainText('Standard')
  })

  test('the Web output lock names Pro, in the window and at the display route', async () => {
    await openSettings(h.page, 'display', 'Web display')
    await expect(webSwitch(h.page)).toHaveAttribute('title', 'Web output is included with Pro.')
    await expect(webSwitch(h.page)).toBeDisabled()
    const note = h.page.getByRole('note').filter({ hasText: 'Web output' })
    await expect(note.getByRole('button', { name: 'Upgrade to Pro' })).toBeVisible()

    // The main process holds the same list, and refuses the page with the same words.
    const route = await displayRoute(h.page, 20_168)
    expect(route.status).toBe(403)
    expect(route.text).toContain('Web output is included with Pro.')
  })

  test('switched back on, Standard is back at the next refresh, and gone again after', async () => {
    gw.plans = { version: 'spec168-all', plans: seededPlans() }
    await invoke(h.page, 'account:refresh')
    await openSettings(h.page, 'account')
    await expect(plansCard(h.page)).toContainText('Standard')
    await expect(plansCard(h.page)).toContainText('$14 / month')

    gw.plans = withoutStandard()
    await invoke(h.page, 'account:refresh')
    await expect(plansCard(h.page)).not.toContainText('Standard')
  })

  test('the list survives a relaunch with no network', async () => {
    // Written to disk before the app goes, or the relaunch would prove nothing.
    const kept = (): string | null => {
      try {
        return JSON.parse(readFileSync(join(h.userData, 'account.json'), 'utf8')).plans?.catalog?.version ?? null
      } catch {
        return null
      }
    }
    await expect.poll(kept).toBe(NO_STANDARD)

    // Closed without the harness, which would delete the profile.
    await h.app.close()
    await gw.close()
    again = await launch({ userData: h.userData, env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: 'http://127.0.0.1:9' } })

    const held = await invoke<AccountState>(again.page, 'account:state')
    expect(held.signedIn).toBe(true)
    expect(held.catalog?.version).toBe(NO_STANDARD)

    await openSettings(again.page, 'account')
    await expect(plansCard(again.page)).toContainText('Pro')
    await expect(plansCard(again.page)).not.toContainText('Standard')

    await openSetupAt(again.page, 3)
    await expect(planCards(again.page)).toHaveCount(2)
    await expect(again.page.locator(SETUP)).not.toContainText('Standard')
    await closeSetup(again.page)
  })
})

/* ------------------------------------- 2. a server from before the plan table */

test.describe('a server from before the plan table', () => {
  test.describe.configure({ mode: 'serial' })

  let gw: CloudGateway
  let h: Harness

  test.beforeAll(async () => {
    // No `plans`: /api/v1/plans answers a 404 page and /me names no version.
    gw = await startCloudGateway('free')
    h = await launchAgainst(gw)
    await expect.poll(() => gw.plansRead, { timeout: 20_000 }).toBeGreaterThan(0)
  })

  test.afterAll(async () => {
    await h?.close()
    await gw?.close()
  })

  test('leaves the bundled table in force', async () => {
    expect((await invoke<AccountState>(h.page, 'account:state')).catalog).toBeUndefined()

    await openSettings(h.page, 'account')
    const card = plansCard(h.page)
    for (const text of ['Free', 'Standard', '$14 / month', 'Pro', '$30 / month', 'Scale']) await expect(card).toContainText(text)
    await expect(seatNote(h.page)).toContainText('Standard covers 2.')

    await openSetupAt(h.page, 3)
    await expect(planCards(h.page)).toHaveCount(3)
    await expect(planCards(h.page).nth(1)).toContainText('Standard')
    await expect(h.page.getByRole('button', { name: 'Contact us about Scale' })).toBeVisible()
    await closeSetup(h.page)

    await openSettings(h.page, 'display', 'Web display')
    await expect(webSwitch(h.page)).toHaveAttribute('title', 'Web output is included with Standard.')
  })

  test('asks once more at a refresh, and never again on its own', async () => {
    const before = gw.plansRead
    await h.page.waitForTimeout(3_000)
    expect(gw.plansRead, 'the app kept asking a server that has no plan list').toBe(before)

    await invoke(h.page, 'account:refresh')
    expect(gw.plansRead).toBe(before + 1)
    await h.page.waitForTimeout(2_000)
    expect(gw.plansRead).toBe(before + 1)
    expect((await invoke<AccountState>(h.page, 'account:state')).catalog).toBeUndefined()
  })
})

/* ---------------------------- 3. a church on Standard after it is switched off */

test.describe('a church on Standard after it is switched off', () => {
  test.describe.configure({ mode: 'serial' })

  let gw: CloudGateway
  let h: Harness

  test.beforeAll(async () => {
    gw = await startCloudGateway('standard')
    gw.plans = withoutStandard()
    gw.planDetail = standardOff()
    h = await launchAgainst(gw)
    await expect.poll(() => catalogVersion(h.page), { timeout: 20_000 }).toBe(NO_STANDARD)
  })

  test.afterAll(async () => {
    await h?.close()
    await gw?.close()
  })

  test('the main process holds its tier as the gateway describes it', async () => {
    const held = await invoke<AccountState>(h.page, 'account:state')
    expect(held.plan).toBe('standard')
    expect(held.planDetail).toMatchObject({ id: 'standard', active: false, available: false })
    expect(held.catalog?.plans.map((p) => p.id)).toEqual(['free', 'pro', 'scale'])
  })

  test('keeps the web display it pays for, in the window and at the display route', async () => {
    await openSettings(h.page, 'display', 'Web display')
    await expect(webSwitch(h.page)).toBeEnabled()
    await expect(h.page.getByRole('note').filter({ hasText: 'Web output' })).toHaveCount(0)

    const route = await displayRoute(h.page, 20_169)
    expect(route.status).toBe(200)
    expect(route.text).not.toContain('included with')
  })

  test('Settings → Account shows its tier as current and no longer offered, beside the ones that are', async () => {
    await openSettings(h.page, 'account')
    const card = plansCard(h.page)
    for (const text of ['Free', 'Pro', 'Scale']) await expect(card).toContainText(text)
    const own = card
      .locator('div')
      .filter({ has: h.page.getByText('Standard', { exact: true }) })
      .filter({ hasText: 'no longer offered' })
      .last()
    await expect(own).toContainText('current')
    await expect(card.getByText('no longer offered')).toHaveCount(1)
    // What it is billed, on the row that opens billing.
    await expect(h.page.getByText('$14 / month').first()).toBeVisible()
  })

  test('setup offers only the tiers on sale', async () => {
    await openSetupAt(h.page, 3)
    await expect(planCards(h.page)).toHaveCount(2)
    await expect(planCards(h.page).filter({ hasText: 'Standard' })).toHaveCount(0)
    await closeSetup(h.page)
  })
})
