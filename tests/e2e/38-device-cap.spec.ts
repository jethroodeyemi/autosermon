/**
 * The device cap, where an operator can actually see it.
 *
 * Every other allowance has a meter on the Account page; the one that stops a
 * church getting a second machine on air had nothing. `atDeviceLimit()` existed
 * in src/shared/entitlements.ts and `useAtDeviceLimit()` wrapped it, and
 * neither was called from a single screen — so the first an operator heard of
 * the cap was the gateway refusing a sign-in on a Sunday morning, on the
 * machine that was refused, in a message nothing kept.
 *
 * What this file holds the app to:
 *
 *   1. The count and the cap are on the page whether or not anything is wrong,
 *      so "how many devices am I using?" has an answer at any time.
 *   2. The warning appears AT the cap and nowhere below it, on all three
 *      sellable plans. A warning that is always on is furniture.
 *   3. It reports the plan in force, not the one that was paid for: a lapsed
 *      Pro subscription is a one-device account and must say so.
 *   4. It names the only action that frees a seat. The gateway counts devices,
 *      not sessions — `/api/v1/device/revoke`, which the Sign out button on
 *      this page calls, revokes the session and leaves the Device row standing
 *      — so "sign out and sign in over there" does not work, and the note must
 *      not imply it does. The button beside it opens the workspace, which is
 *      where a seat is genuinely released.
 *
 * The first test drives the state the main process itself loaded from disk, so
 * the path from account.json through the IPC snapshot to the rendered warning
 * is exercised end to end. The rest push snapshots into the store the way main
 * does after a sync, which is the only way to be three plans at once.
 */
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke } from './helpers'
import { PLANS, type AccountState, type PlanId } from '../../src/shared/entitlements'

const ROOT = process.cwd()

let app: ElectronApplication
let page: Page
let userData = ''

/**
 * A signed-in account holding `devices` seats.
 *
 * `since` is now rather than the epoch: a rolled-over credit window rewrites
 * `usage` in the main process, and this file is about the one number in there
 * that no window ever resets.
 */
const seated = (plan: PlanId, devices: number, over: Partial<AccountState> = {}): AccountState => ({
  signedIn: true,
  email: 'spec38@church.test',
  plan,
  active: true,
  usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices },
  ...over
})

/**
 * Launches the packaged build against a userData directory that already holds
 * an account, exactly as account.ts persists one.
 *
 * `launch()` in helpers.ts makes its own directory and returns only once the
 * app has booted, which is too late to seed anything main reads at register
 * time. Everything else here matches it.
 */
async function launchWithAccount(account: AccountState): Promise<void> {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-38-'))
  writeFileSync(
    join(userData, 'account.json'),
    JSON.stringify({ version: 1, account, unreported: { credits: 0, minutes: 0 } }, null, 2),
    'utf8'
  )

  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (typeof value === 'string') env[key] = value
  // Either of these turns the Electron binary into plain Node, and the main
  // process then dies before it opens a window.
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  app = await electron.launch({
    args: [join(ROOT, 'out/main/index.js'), '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
    env: {
      ...env,
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      AUTOSERMON_SKIP_ONBOARDING: '1'
    },
    timeout: 60_000
  })

  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('header', { timeout: 30_000 })
}

/** Replaces the renderer's account snapshot, as main does after a sync. */
async function setAccount(account: AccountState): Promise<void> {
  await page.evaluate((a) => {
    const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__
    store.setState({ account: a })
  }, account)
}

/** Opens Settings → Account, which is where the cap is meant to live. */
async function openAccountPage(): Promise<void> {
  await page.evaluate(() => {
    const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } })
      .__STORE__
    store.getState().setSettingsPage('account')
  })
  await expect(page.getByText('Devices signed in')).toBeVisible()
}

const usageCard = (): Locator => page.locator('section').filter({ hasText: 'Devices signed in' }).last()

/** The device meter row: label on the left, "used / cap" on the right. */
const seatMeter = (): Locator => usageCard().locator('[class*="listRow"]').filter({ hasText: 'Devices signed in' })

/** The warning. Only ever rendered when a seat cannot be had. */
const capNote = (): Locator => usageCard().locator('[class*="noteWarn"]')

test.beforeAll(async () => {
  // Free covers one device, so a signed-in Free install is at its cap the
  // moment it works at all. This is the common case, not an edge one. The
  // launch is file-level so no describe depends on another one having run.
  await launchWithAccount(seated('free', 1))
})

test.afterAll(async () => {
  await app?.close().catch(() => undefined)
  if (userData) rmSync(userData, { recursive: true, force: true })
})

/* --------------------------------------------------- the state main holds */

test.describe('the snapshot the main process loaded', () => {
  test('a Free install at one device is told, from the state main actually holds', async () => {
    // Not the store: what the main process loaded off disk and serves over IPC.
    const held = await invoke<AccountState>(page, 'account:state')
    expect(held.signedIn).toBe(true)
    expect(held.usage.devices).toBe(1)

    await openAccountPage()
    await expect(seatMeter()).toContainText('1 / 1')
    await expect(capNote()).toBeVisible()
    await expect(capNote()).toContainText('Free covers one device')
  })

  test('the warning names the workspace, not the Sign out button beside it', async () => {
    await openAccountPage()
    const text = (await capNote().textContent()) ?? ''
    // Signing out here revokes the session; the gateway counts Device rows, so
    // the seat survives it. Telling an operator to sign out would send them
    // round a loop that ends where it started.
    expect(text).toContain('workspace')
    expect(text).toMatch(/signing out here .*keeps the seat/i)
  })

  test('Manage devices opens the workspace, where a seat can be released', async () => {
    await openAccountPage()
    /*
     * Patched in the MAIN process: `window.autosermon` is exposed through
     * contextBridge and frozen, so a page-side stub does nothing, and
     * `shell.openExternal` is the real decision point anyway.
     */
    await app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __OPENED__?: string[] }
      box.__OPENED__ = []
      shell.openExternal = async (url: string): Promise<void> => {
        box.__OPENED__!.push(url)
      }
    })
    await capNote().getByRole('button', { name: 'Manage devices' }).click()
    await page.waitForTimeout(500)
    const opened = await app.evaluate(
      () => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__?.[0] ?? ''
    )
    // The workspace overview is the page that lists devices and can revoke one.
    expect(opened).toMatch(/\/workspace$/)
  })
})

/* ------------------------------------------------------------ the ladder */

interface Rung {
  plan: PlanId
  /** Seats the plan covers. Written out, not read from PLANS: see below. */
  cap: number
  /** A device count that is genuinely under the cap. */
  below: number
  /** What a bigger plan would give, when one is on sale. */
  upgrade: string | null
}

/**
 * The three plans a church can buy, and what each one is sold with.
 *
 * Hard-coded. Deriving `cap` from `PLANS` would make every assertion below
 * agree with the table under test, including a table that had been changed by
 * mistake — the check right underneath is what ties the two together, and it
 * fails loudly if the pricing page ever moves.
 */
const LADDER: Rung[] = [
  { plan: 'free', cap: 1, below: 0, upgrade: 'Standard covers 2.' },
  { plan: 'standard', cap: 2, below: 1, upgrade: 'Pro covers 3.' },
  // Nothing sellable sits above Pro: Scale is quoted, so the note must not
  // dangle it as a fix an operator could click towards.
  { plan: 'pro', cap: 3, below: 2, upgrade: null }
]

test.describe('every plan on sale', () => {
  test('the caps this file asserts are the caps the app sells', () => {
    for (const rung of LADDER) expect(PLANS[rung.plan].limits.devices).toBe(rung.cap)
  })

  for (const { plan, cap, below, upgrade } of LADDER) {
    const name = PLANS[plan].name

    test(`${name}: ${below} of ${cap} devices says nothing about the cap`, async () => {
      await setAccount(seated(plan, below))
      await openAccountPage()
      // The count and the cap are on the page either way — the question is
      // answerable before anything goes wrong.
      await expect(seatMeter()).toContainText(`${below} / ${cap}`)
      await expect(capNote()).toHaveCount(0)
    })

    test(`${name}: ${cap} of ${cap} devices warns before the next machine is refused`, async () => {
      await setAccount(seated(plan, cap))
      await openAccountPage()
      await expect(seatMeter()).toContainText(`${cap} / ${cap}`)
      await expect(capNote()).toBeVisible()

      const text = (await capNote().textContent()) ?? ''
      expect(text).toContain(name)
      expect(text).toContain('will be refused')
      expect(text).toContain('workspace')
      // The operator is one of the devices in that count, which is what stops
      // them hunting for a machine that has gone missing.
      if (cap > 1) expect(text).toContain(`All ${cap} ${name} device seats are in use, this computer included`)

      if (upgrade) expect(text).toContain(upgrade)
      // Pro has nowhere to upgrade to, so it must offer nothing.
      else expect(text).not.toMatch(/covers|Scale/)

      await expect(capNote().getByRole('button', { name: 'Manage devices' })).toBeVisible()
    })
  }
})

/* -------------------------------------------------------- the awkward states */

test.describe('states that are easy to report wrongly', () => {
  test('a downgrade with more devices than seats is reported as it is', async () => {
    // Pro's three machines are still signed in; the subscription is Standard
    // now. They keep working — nothing here interrupts a service — but the
    // count is over the cap and the next sign-in is refused all the same.
    await setAccount(seated('standard', 3))
    await openAccountPage()
    await expect(capNote()).toContainText('3 devices are signed in; Standard covers 2.')
    // The meter is a fraction of the allowance, so an over-full one is full.
    await expect(seatMeter()).toContainText('3 / 2')
  })

  test('a lapsed subscription reports the cap in force, not the one that was paid for', async () => {
    // effectivePlan() drops a lapsed account to Free, and the gateway caps
    // seats on the effective plan too — so one device is the whole allowance.
    await setAccount(seated('pro', 1, { active: false }))
    await openAccountPage()
    await expect(seatMeter()).toContainText('1 / 1')
    const text = (await capNote().textContent()) ?? ''
    expect(text).toContain('Free covers one device')
    expect(text).not.toContain('Pro')
  })

  test('a signed-out install is never told this computer holds a seat', async () => {
    // A stale count left over from a sign-out would otherwise read as a cap
    // warning: signed out, Free's one seat, one device. There is no session
    // here to have taken it.
    await setAccount({
      signedIn: false,
      email: null,
      plan: 'free',
      active: false,
      usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
    })
    await openAccountPage()
    await expect(capNote()).toHaveCount(0)
  })

  test('the warning clears the moment a seat comes free', async () => {
    await setAccount(seated('pro', 3))
    await openAccountPage()
    await expect(capNote()).toBeVisible()

    // A device revoked in the workspace reaches the app as a new snapshot.
    await setAccount(seated('pro', 2))
    await expect(capNote()).toHaveCount(0)
    await expect(seatMeter()).toContainText('2 / 3')
  })
})
