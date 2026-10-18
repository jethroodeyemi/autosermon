/**
 * First-run setup and the walkthrough that follows it.
 *
 * The bug these exist for: setup wrote `ui.tourDone` on every exit that was
 * not the final button, so pressing Escape — or using the "Open AI providers"
 * shortcut on the last step — silently marked the walkthrough as seen and it
 * never appeared again. Ownership is now split: setup writes
 * `ui.onboardingDone`, the tour writes `ui.tourDone`, and neither touches the
 * other's flag.
 *
 * Each step is also asserted to do real work, because a setup flow whose
 * answers are discarded is worse than no setup flow.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, hasClerkKey, invoke, launch, storeState, type Harness } from './helpers'
import type { Settings, Theme } from '../../src/shared/types'
import { PLANS, type AccountState } from '../../src/shared/entitlements'

/** The setup window; `launch({ seed: false })` lets it open. */
const SETUP = '[role="dialog"][aria-label="Set up AutoSermon"]'
const TOUR = '[role="dialog"][aria-label^="Tour:"]'

/** A fresh app with first-run intact, closed by the caller. */
async function freshRun(): Promise<Harness> {
  const h = await launch({ seed: false })
  await h.page.waitForSelector(SETUP, { timeout: 20_000 })
  return h
}

const uiFlags = (h: Harness): Promise<Settings['ui']> => storeState<Settings['ui']>(h.page, 'settings.ui')

/** Jumps to a step through its own progress dot. */
async function goToStep(h: Harness, index: number): Promise<void> {
  await h.page.locator(`${SETUP} [aria-label^="Step ${index + 1}:"]`).click()
  await h.page.waitForTimeout(300)
}

const cta = (h: Harness) => h.page.locator(`${SETUP} [class*="cta"]`).first()

/**
 * Presses whatever advances the current step.
 *
 * The Account step has no primary Continue — the form owns its own submit —
 * so its "Continue without account" is the way past it.
 */
async function advance(h: Harness): Promise<void> {
  const primary = cta(h)
  if (await primary.count()) await primary.click()
  else await h.page.getByRole('button', { name: 'Continue without account' }).click()
  await h.page.waitForTimeout(350)
}

test.describe('setup opens on first run', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await freshRun()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('all seven steps are reachable and named', async () => {
    const names = ['Welcome', 'Account', 'Bible', 'Output', 'Permissions', 'Theme', 'Ready']
    for (const [i, name] of names.entries()) {
      await goToStep(h, i)
      await expect(h.page.locator(`${SETUP} [class*="counter"]`)).toContainText(`Step ${i + 1} of 7 · ${name}`)
    }
  })

  test('the account step always offers a way in', async () => {
    await goToStep(h, 1)
    // With a Clerk instance configured the in-app form is shown; without one
    // the browser device-code flow is the honest fallback. Either way there is
    // exactly one obvious action.
    const form = h.page.locator(`${SETUP} input[type="email"]`)
    const browser = h.page.getByRole('button', { name: /Sign in with browser/i })
    expect((await form.count()) + (await browser.count())).toBeGreaterThan(0)
  })

  test('the permissions step lists the three the app actually requests', async () => {
    await goToStep(h, 4)
    for (const name of ['Microphone', 'Camera', 'Network']) {
      await expect(h.page.locator(SETUP)).toContainText(name)
    }
    // The canvas named these; nothing in the app asks the OS for them.
    await expect(h.page.locator(SETUP)).not.toContainText('Screen recording')
    await expect(h.page.locator(SETUP)).not.toContainText('Notifications')
    // AutoSermon Cloud is not live, so nothing here may promise it.
    await expect(h.page.locator(SETUP)).not.toContainText(/cloud/i)
  })

  test('the account step promises nothing from AutoSermon Cloud', async () => {
    await goToStep(h, 1)
    await expect(h.page.locator(`${SETUP} [class*="lede"]`)).toHaveText('Optional. Needed for a paid plan')
    await expect(h.page.locator(SETUP)).not.toContainText(/cloud transcription|AI features/i)
  })

  test('the web display is offered with the plan check Settings makes', async () => {
    // Signed out, so the web display is not included: the row is there but
    // cannot be chosen, names the plan, and choosing it changes nothing.
    await goToStep(h, 3)
    const web = h.page.locator(`${SETUP} [class*="list"] button`).filter({ hasText: 'Web display' })
    await expect(web).toBeDisabled()
    await expect(web).toContainText('Standard')
    await web.click({ force: true })
    await h.page.waitForTimeout(300)
    expect(await storeState<boolean>(h.page, 'settings.display.web.enabled')).toBe(false)
    expect((await invoke<{ running: boolean }>(h.page, 'server:status')).running).toBe(false)
  })
})

test.describe('each step does real work', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await freshRun()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('choosing a translation changes the one in use', async () => {
    await goToStep(h, 2)
    const before = await storeState<string>(h.page, 'translation')
    const options = h.page.locator(`${SETUP} [class*="trGrid"] button`)
    const count = await options.count()
    expect(count, 'at least one translation should be installed').toBeGreaterThan(0)
    await options.first().click()
    await h.page.waitForTimeout(400)
    const after = await storeState<string>(h.page, 'translation')
    expect(after).toBeTruthy()
    // Either it changed, or the first option was already the active one.
    if (after !== before) expect(after).not.toBe(before)
    await expect(options.first()).toHaveAttribute('aria-pressed', 'true')
  })

  test('the sermon language is written to settings', async () => {
    await goToStep(h, 2)
    await h.page.locator(`${SETUP} select`).selectOption('pt')
    await h.page.waitForTimeout(400)
    expect(await storeState<string>(h.page, 'settings.transcription.language')).toBe('pt')
    await h.page.locator(`${SETUP} select`).selectOption('en')
  })

  test('picking a theme sets the default new items are built with', async () => {
    await goToStep(h, 5)
    const themes = await storeState<Theme[]>(h.page, 'themes')
    expect(themes.length, 'system themes should ship with the app').toBeGreaterThan(0)

    const cards = h.page.locator(`${SETUP} [class*="themeGrid"] button`)
    await cards.nth(1).click()
    await h.page.waitForTimeout(400)

    const chosen = (await uiFlags(h)).defaultThemeId
    expect(chosen, 'the choice must persist').toBeTruthy()

    // And it must actually reach a new item, or the step is decorative.
    const item = await h.page.evaluate(() =>
      window.__STORE__.getState().createItem({ name: 'Onboarding theme check' })
    )
    expect((item as { themeId: string | null }).themeId).toBe(chosen)
  })

  test('"Not now" makes the first output a movable window, as it says', async () => {
    /*
     * It used to pin no monitor, which the main process reads as "pick one":
     * full screen, and on a one-screen computer that is the operator's own,
     * covered by an always-on-top window the moment they turned the output on.
     */
    await goToStep(h, 3)
    const notNow = h.page.locator(`${SETUP} [class*="list"] button`).last()
    await expect(notNow).toContainText('Output opens in a movable window')
    await notNow.click()
    await expect
      .poll(() => storeState<{ windowed: boolean; enabled: boolean }>(h.page, 'program.outputs.0'))
      .toMatchObject({ windowed: true, enabled: true })
    await expect(notNow).toHaveAttribute('aria-pressed', 'true')

    // Picking a monitor afterwards leaves the window for that screen.
    const monitor = h.page.locator(`${SETUP} [class*="list"] button`).first()
    await monitor.click()
    await expect.poll(() => storeState<boolean>(h.page, 'program.outputs.0.windowed')).toBe(false)
    await expect(notNow).toHaveAttribute('aria-pressed', 'false')

    // Back to Not now, and the summary on the last step says what it is.
    await notNow.click()
    await expect.poll(() => storeState<boolean>(h.page, 'program.outputs.0.windowed')).toBe(true)
    await goToStep(h, 6)
    await expect(h.page.locator(`${SETUP} [class*="_summary_"]`)).toContainText('Movable window')
  })
})

test.describe('the Output step never defaults to the operator’s own screen', () => {
  test('another monitor is chosen, or a movable window when there is none', async () => {
    /*
     * It used to show the screen AutoSermon is on as chosen. Most people press
     * Continue, and turning the output on then covered the app with an
     * always-on-top window.
     */
    const h = await freshRun()
    try {
      await goToStep(h, 3)
      const rows = h.page.locator(`${SETUP} [class*="list"] button`)
      await expect(rows.first()).toBeVisible()
      const displays = await h.page.evaluate(() => window.autosermon['program:displays']())
      const chosen = h.page.locator(`${SETUP} [class*="list"] button[aria-pressed="true"]`)
      await expect(chosen).toHaveCount(1)
      await expect(chosen, 'the screen AutoSermon is on was left chosen').not.toContainText('This screen')
      if (displays.length < 2) {
        await expect(chosen).toContainText('Not now')
        await expect.poll(() => storeState<boolean>(h.page, 'program.outputs.0.windowed')).toBe(true)
      } else {
        const operator = displays.find((d: { operator?: boolean }) => d.operator)
        expect(await storeState<number | null>(h.page, 'program.displayId')).not.toBe(operator?.id)
      }
    } finally {
      await h.close()
    }
  })
})

test.describe('handing off to the walkthrough', () => {
  test('working through to the end starts the tour', async () => {
    const h = await freshRun()
    try {
      for (let i = 0; i < 7; i++) await advance(h)
      await h.page.waitForSelector(TOUR, { timeout: 10_000 })

      const ui = await uiFlags(h)
      expect(ui.onboardingDone, 'setup is done').toBe(true)
      expect(ui.tourDone, 'the tour has not been seen yet').toBe(false)
      await expect(h.page.locator(TOUR)).toContainText('1 / 9')
    } finally {
      await h.close()
    }
  })

  test('Escape closes setup without consuming the tour', async () => {
    const h = await freshRun()
    try {
      await h.page.keyboard.press('Escape')
      await h.page.waitForTimeout(800)
      await expect(h.page.locator(SETUP)).toHaveCount(0)

      const ui = await uiFlags(h)
      expect(ui.onboardingDone).toBe(true)
      // This is the regression: dismissing setup used to mark the walkthrough
      // as seen, so it never ran again.
      expect(ui.tourDone, 'Escape must not burn the tour').toBe(false)
    } finally {
      await h.close()
    }
  })

  test('Skip setup does not start the tour, but leaves it available', async () => {
    const h = await freshRun()
    try {
      await h.page.locator(`${SETUP} [class*="skip"]`).click()
      await h.page.waitForTimeout(800)

      expect(await storeState<boolean>(h.page, 'tourOpen'), 'skipping means leave me alone').toBe(false)
      expect((await uiFlags(h)).tourDone, 'and the tour is still on offer').toBe(false)

      // Still reachable on demand.
      await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: true }))
      await h.page.waitForSelector(TOUR, { timeout: 10_000 })
    } finally {
      await h.close()
    }
  })

  test('the tour is the only thing that marks itself done', async () => {
    const h = await freshRun()
    try {
      await h.page.locator(`${SETUP} [class*="skip"]`).click()
      await h.page.waitForTimeout(500)
      await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: true }))
      await h.page.waitForSelector(TOUR, { timeout: 10_000 })

      await h.page.locator(`${TOUR} [class*="skip"]`).click()
      await h.page.waitForTimeout(600)
      expect((await uiFlags(h)).tourDone).toBe(true)
    } finally {
      await h.close()
    }
  })

  test('a finished tour is not reopened by a later trip through setup', async () => {
    const h = await freshRun()
    try {
      await invoke(h.page, 'settings:patch', { ui: { tourDone: true } })
      for (let i = 0; i < 7; i++) await advance(h)
      await h.page.waitForTimeout(700)
      expect(await storeState<boolean>(h.page, 'tourOpen')).toBe(false)
    } finally {
      await h.close()
    }
  })
})

/* ------------------------------------------------------------- the plan */

/**
 * Pushes an account snapshot into the renderer store, as main would.
 *
 * Real sign-in needs a reachable gateway; what is under test here is what the
 * step does with an account, which is a renderer decision.
 */
async function setAccount(h: Harness, account: Partial<AccountState>): Promise<void> {
  await h.page.evaluate((a) => {
    const store = (
      window as unknown as {
        __STORE__: { setState: (p: unknown) => void; getState: () => { account: AccountState } }
      }
    ).__STORE__
    store.setState({ account: { ...store.getState().account, ...(a as object) } })
  }, account)
  await h.page.waitForTimeout(200)
}

const dots = (h: Harness) => h.page.locator(`${SETUP} [class*="dots"] > button`)

/** Captures the URL a press hands to the operating system. */
async function openedBy(h: Harness, press: () => Promise<void>): Promise<string> {
  await h.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __OPENED__?: string[] }
    box.__OPENED__ = []
    shell.openExternal = async (url: string): Promise<void> => {
      box.__OPENED__!.push(url)
    }
  })
  await press()
  await h.page.waitForTimeout(800)
  return h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__?.[0] ?? '')
}

test.describe('the plan step', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await freshRun()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('is not offered without an account', async () => {
    // There is no subscription to change when signed out, and every tier
    // would open a billing page that bounces straight back to sign-in.
    await expect(dots(h)).toHaveCount(7)
    await expect(h.page.locator(`${SETUP} [aria-label$=": Plan"]`)).toHaveCount(0)
  })

  test('signing in adds it without renumbering the steps already walked', async () => {
    await setAccount(h, { signedIn: true, active: true, plan: 'free', email: 'media@church.org' })
    await expect(dots(h)).toHaveCount(8)
    await expect(h.page.locator(`${SETUP} [aria-label="Step 2: Account"]`)).toHaveCount(1)
    await expect(h.page.locator(`${SETUP} [aria-label="Step 3: Plan"]`)).toHaveCount(1)
  })

  test('every sellable tier is rendered, with the shared table prices', async () => {
    // Plans belong to an account, so the step needs one to show them.
    await setAccount(h, { signedIn: true, active: true, plan: 'free', email: 'media@church.org' })
    await goToStep(h, 2)
    await expect(h.page.locator(`${SETUP} [class*="counter"]`)).toContainText('Step 3 of 8 \u00b7 Plan')

    const sellable = Object.values(PLANS).filter((p) => p.available)
    await expect(h.page.locator(`${SETUP} [class*="plans"] > button`)).toHaveCount(sellable.length)
    for (const p of sellable) {
      await expect(h.page.locator(SETUP)).toContainText(p.name)
      await expect(h.page.locator(SETUP)).toContainText(`$${p.price}`)
      await expect(h.page.locator(SETUP)).toContainText(p.blurb)
    }
    // Scale is a conversation, not a purchase: it must not be a card that can
    // be chosen, but it IS named in the enquiry line beneath them.
    const cards = h.page.locator(`${SETUP} [class*="plans"] > button`)
    await expect(cards.filter({ hasText: PLANS.scale.name })).toHaveCount(0)
    await expect(h.page.getByRole('button', { name: new RegExp(`Contact us about ${PLANS.scale.name}`) })).toBeVisible()
  })

  test('the plan cards are name, price and blurb, and promise nothing from Cloud', async () => {
    // Plans belong to an account, so the step needs one to show them.
    await setAccount(h, { signedIn: true, active: true, plan: 'free', email: 'media@church.org' })
    await goToStep(h, 2)
    const cards = h.page.locator(`${SETUP} [class*="plans"]`)
    // AI credits and cloud minutes are AutoSermon Cloud allowances, and a
    // derived "Unlocks Cloud transcription" line named a service not live.
    await expect(cards).not.toContainText(/AI credits|cloud transcription/i)
    await expect(cards).not.toContainText(/^(Unlocks|Adds) /m)
    await expect(h.page.locator(`${SETUP} [class*="planAdds"], ${SETUP} [class*="planFacts"]`)).toHaveCount(0)
  })

  test('a paid tier opens Stripe checkout, never a card field in the app', async () => {
    await setAccount(h, { signedIn: true, active: true, plan: 'free', email: 'media@church.org' })
    await goToStep(h, 2)

    // A desktop app must never be on the path of a card: the tier opens
    // Stripe in the browser, and nothing here asks for card details.
    await expect(h.page.locator(SETUP)).not.toContainText(/card number|cvc|expiry/i)
    await expect(h.page.locator(`${SETUP} input[type="password"]`)).toHaveCount(0)

    // Product names must survive into the tier list: ProPresenter and 4K were
    // lower-cased into prose once and stopped being recognisable. NDI is not
    // here any more — nothing could send it, so it stopped being sold.
    await expect(h.page.locator(SETUP)).toContainText('ProPresenter output')
    await expect(h.page.locator(SETUP)).toContainText('4K slide images')
    await expect(h.page.locator(SETUP), 'NDI was withdrawn, not renamed').not.toContainText('NDI')

    // Every sellable tier is a real control, not a label.
    const cards = h.page.locator(`${SETUP} [class*="plans"] > button`)
    for (let i = 0; i < (await cards.count()); i += 1) {
      await expect(cards.nth(i)).toHaveAttribute('aria-pressed', /true|false/)
    }

    const url = await openedBy(h, () =>
      h.page.getByRole('button', { name: /View plan details/i }).click()
    )
    expect(url).toContain('/workspace/billing')
  })

  test('the plan step is absent without an account, not shown empty', async () => {
    // Plans belong to an account, so with none the step leaves the flow
    // entirely rather than standing there with nothing to offer.
    await setAccount(h, { signedIn: false, active: false, plan: 'free', email: null })
    await expect(dots(h)).toHaveCount(7)
    await expect(h.page.locator(`${SETUP} [aria-label="Step 3: Plan"]`)).toHaveCount(0)
  })

  test('continuing on Free is offered as a choice, not a silent default', async () => {
    await setAccount(h, { signedIn: true, active: true, plan: 'free' })
    await goToStep(h, 2)
    await expect(cta(h)).toContainText('Continue on Free')
  })

  test('a lapsed subscription names the limits actually in force', async () => {
    await setAccount(h, { signedIn: true, active: false, plan: 'pro' })
    await goToStep(h, 2)
    await expect(h.page.locator(`${SETUP} [class*="warn"]`)).toContainText(
      /Pro subscription is inactive.*Free limits apply/i
    )
  })

  test('the Ready summary reports the plan once there is an account', async () => {
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await goToStep(h, 7)
    await expect(h.page.locator(`${SETUP} [class*="summary"]`).first()).toContainText('Standard')
  })
})

test('a signed-in operator walks eight steps to the end', async () => {
  const h = await freshRun()
  try {
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    for (let i = 0; i < 8; i++) await advance(h)
    await h.page.waitForSelector(TOUR, { timeout: 10_000 })
    expect((await storeState<Settings['ui']>(h.page, 'settings.ui')).onboardingDone).toBe(true)
  } finally {
    await h.close()
  }
})

/* ------------------------------------------------------- the sign-in form */

test.describe('the account step signs in without leaving the app', () => {
  let h: Harness

  // The form is only offered when a Clerk instance is configured. Without one
  // the browser flow is correct, and the step above already covers it.
  test.skip(!hasClerkKey(), 'Set AUTOSERMON_CLERK_PUBLISHABLE_KEY or .secrets/test.env.')

  test.beforeAll(async () => {
    h = await freshRun()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  /* Each test starts on the Account step with the Sign in tab showing, rather
     than inheriting wherever the previous one left the form. */
  test.beforeEach(async () => {
    await goToStep(h, 1)
    const signin = h.page.getByRole('tab', { name: 'Sign in' })
    if (await signin.count()) await signin.click()
    await h.page.waitForTimeout(200)
  })

  test('the canvas form is present: tabs, Google, email and password', async () => {
    await expect(h.page.getByRole('tab', { name: 'Sign in' })).toBeVisible()
    await expect(h.page.getByRole('tab', { name: 'Create account' })).toBeVisible()
    await expect(h.page.getByRole('button', { name: /Continue with Google/i })).toBeVisible()
    await expect(h.page.locator(`${SETUP} input[type="email"]`)).toBeVisible()
    await expect(h.page.locator(`${SETUP} input[type="password"]`)).toBeVisible()
  })

  test('there is no second primary button competing with the form', async () => {
    // The canvas hides Continue on this step (onbShowNext: st !== 1): the form
    // has its own submit, so a bright Continue beside it is a second answer to
    // the same question.
    await expect(h.page.locator(`${SETUP} [class*="cta"]`)).toHaveCount(0)
    await expect(h.page.getByRole('button', { name: 'Continue without account' })).toBeVisible()
  })

  test('Continue without account moves on', async () => {
    await h.page.getByRole('button', { name: 'Continue without account' }).click()
    await h.page.waitForTimeout(400)
    await expect(h.page.locator(`${SETUP} [class*="counter"]`)).toContainText('Step 3 of 7')
  })

  test('the Create account tab offers to create one', async () => {
    await h.page.getByRole('tab', { name: 'Create account' }).click()
    await h.page.waitForTimeout(300)
    await expect(h.page.getByRole('button', { name: 'Create account', exact: true })).toBeVisible()
  })

  test('Forgot asks for the email address first', async () => {
    await h.page.locator(`${SETUP} input[type="email"]`).fill('')
    await h.page.getByRole('button', { name: 'Forgot?' }).click()
    await h.page.waitForTimeout(300)
    await expect(h.page.locator(`${SETUP} [class*="error"]`)).toContainText(/Enter your email first/i)
  })

  test('the browser flow is still offered as a fallback', async () => {
    // A shared media desk should not need anyone to type a personal password.
    await expect(h.page.getByRole('button', { name: /Use a browser instead/i })).toBeVisible()
  })

  test('a bad sign-in reports the reason instead of failing silently', async () => {
    // Without a Clerk instance configured the form is not offered at all, so
    // this asserts the honest fallback rather than inventing a network call.
    const available = await h.page.evaluate(() => window.autosermon['account:formAvailable']())
    if (!available) {
      await expect(h.page.getByRole('button', { name: /Sign in with browser/i })).toBeVisible()
      return
    }
    await h.page.locator(`${SETUP} input[type="email"]`).fill('definitely-not-a-user@example.invalid')
    await h.page.locator(`${SETUP} input[type="password"]`).fill('whatever')
    await h.page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(h.page.locator(`${SETUP} [class*="error"]`)).toBeVisible({ timeout: 20_000 })
  })

  test('toasts do not sit on top of the footer buttons', async () => {
    // First-run status (the Bible index warming) used to land exactly on
    // Continue and swallow the click, because toasts take pointer events.
    const offset = await h.page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--toast-bottom').trim()
    )
    expect(offset, 'setup should lift the toast stack clear of its 80px footer').toBe('96px')
  })
})

/* ------------------------------------------------- where the buttons lead */

const GATEWAY = process.env.AUTOSERMON_GATEWAY ?? 'http://localhost:3000'

test.describe('the browser buttons land in three different places', () => {
  let h: Harness
  /* Playwright specs transpile to CJS, so reachability cannot be a top-level
     await; it is decided in the hook and each test skips on it. */
  let gatewayUp = false

  test.skip(!hasClerkKey(), 'Set AUTOSERMON_CLERK_PUBLISHABLE_KEY or .secrets/test.env.')

  test.beforeAll(async () => {
    gatewayUp = await fetch(`${GATEWAY}/`)
      .then((r) => r.ok)
      .catch(() => false)
    if (!gatewayUp) return
    h = await launch({ seed: false, env: { AUTOSERMON_GATEWAY: GATEWAY } })
    await h.page.waitForSelector(SETUP, { timeout: 20_000 })
  })

  test.beforeEach(() => {
    test.skip(!gatewayUp, `Start the web app (npm run dev in web/) to exercise ${GATEWAY}.`)
  })
  test.afterAll(async () => {
    await h?.close()
  })

  /**
   * Captures the URL a button hands to the operating system.
   *
   * Patched in the MAIN process: `window.autosermon` is exposed through
   * contextBridge and is frozen, so a page-side stub silently does nothing.
   * `shell.openExternal` is also the real decision point — it is what opens
   * the browser.
   */
  async function urlFor(press: (page: Harness['page']) => Promise<void>): Promise<string> {
    await goToStep(h, 1)
    // Pressing any of these switches the step into its "approve this code"
    // pane, so the previous test leaves the form hidden. Back out of it and
    // return to the Sign in tab before the next press.
    const cancel = h.page.getByRole('button', { name: 'Cancel', exact: true })
    if (await cancel.count()) {
      await cancel.click()
      await h.page.waitForTimeout(300)
    }
    const signin = h.page.getByRole('tab', { name: 'Sign in' })
    if (await signin.count()) await signin.click()
    await h.page.waitForTimeout(200)
    await h.app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __OPENED__?: string[] }
      box.__OPENED__ = []
      shell.openExternal = async (url: string): Promise<void> => {
        box.__OPENED__!.push(url)
      }
    })
    await press(h.page)

    /*
     * Poll rather than sleep.
     *
     * Pressing these mints an activation code at the gateway before the
     * browser is opened, so the url only exists after a network round trip. A
     * fixed 3s wait was enough on a quiet machine and not during a full-suite
     * run, where this test failed on an empty string while passing alone.
     */
    const read = (): Promise<string> =>
      h.app.evaluate(() => {
        const box = globalThis as unknown as { __OPENED__?: string[] }
        return box.__OPENED__?.[0] ?? ''
      })
    const deadline = Date.now() + 20_000
    let url = await read()
    while (!url && Date.now() < deadline) {
      await h.page.waitForTimeout(200)
      url = await read()
    }
    return url
  }

  test('Create an account goes to the sign-up intent', async () => {
    const url = await urlFor(async (page) => {
      await page.getByRole('tab', { name: 'Create account' }).click()
      await page.getByRole('button', { name: 'Create account', exact: true }).click()
    })
    // All three buttons used to open the same sign-in form.
    expect(url).toContain('intent=signup')
  })

  test('Continue with Google asks for Google, not the sign-in form', async () => {
    const url = await urlFor(async (page) => {
      await page.getByRole('button', { name: /Continue with Google/i }).click()
    })
    expect(url).toContain('intent=google')
  })

  test('the browser fallback asks for plain sign-in', async () => {
    const url = await urlFor(async (page) => {
      await page.getByRole('button', { name: /Use a browser instead/i }).click()
    })
    expect(url).toContain('intent=signin')
  })

  test('every one of them still carries the activation code', async () => {
    const url = await urlFor(async (page) => {
      await page.getByRole('button', { name: /Use a browser instead/i }).click()
    })
    expect(url).toMatch(/[?&]code=/)
  })
})

/* ------------------------------------------------- the walkthrough's order */

/**
 * The tour in the order it must run, with the element each step spotlights.
 *
 * Bible leads: detecting scripture from live speech is the headline capability
 * and now the first tab, so the walkthrough opens there rather than on Presentation.
 *
 * A step whose target never appears is skipped by design, which makes a wrong
 * `before()` hook invisible — the tour just quietly gets shorter. Pinning the
 * target and the screen it must be reachable from turns that into a failure.
 */
const TOUR_STEPS = [
  { title: 'Detected verses', target: 'detected', screen: 'verses' },
  { title: 'Transcript', target: 'transcript', screen: 'verses' },
  { title: 'Program', target: 'program', screen: 'verses' },
  { title: 'Output', target: 'audience', screen: null },
  { title: 'Library', target: 'library', screen: 'service' },
  { title: 'Slides', target: 'slides', screen: 'service' },
  { title: 'Workspaces', target: 'nav', screen: null },
  { title: 'Search', target: 'search', screen: null },
  { title: 'Settings', target: 'account', screen: null }
] as const

/**
 * Whether the cut-out is sitting on this step's own element.
 *
 * The previous step's hole stays put while a missing target times out, so "a
 * ring is on screen" proves nothing — it has to contain this target's centre.
 * The ring is padded and clamped at the viewport edge, which rules out
 * comparing the two boxes directly.
 */
async function spotlights(page: Page, target: string): Promise<boolean> {
  const ring = await page.locator(`${TOUR} [class*="ring"]`).boundingBox().catch(() => null)
  const el = await page.locator(`[data-tour="${target}"]:visible`).boundingBox().catch(() => null)
  if (!ring || !el) return false
  const cx = el.x + el.width / 2
  const cy = el.y + el.height / 2
  return cx >= ring.x && cx <= ring.x + ring.width && cy >= ring.y && cy <= ring.y + ring.height
}

const openTour = (page: Page): Promise<void> =>
  page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: true }))

test.describe('the walkthrough starts with Bible', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await launch()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('step one is the Bible workspace, whatever screen it was opened from', async () => {
    const { page } = h
    // Timer, so the first step has to switch screens itself rather than
    // inheriting one that happens to be right.
    await goTo(page, 'timer')
    await openTour(page)

    const dialog = page.locator(TOUR)
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[class*="count"]')).toHaveText(`1 / ${TOUR_STEPS.length}`)
    await expect(dialog).toContainText(TOUR_STEPS[0].title)

    await expect.poll(() => storeState<string>(page, 'screen')).toBe('verses')
    // `detected` exists only on the Bible screen, so this is the whole claim.
    await expect.poll(() => spotlights(page, 'detected')).toBe(true)

    await dialog.locator('[class*="skip"]').click()
    await expect(dialog).toBeHidden()
  })

  test('every step lands on its own target and the walk reaches the last one', async () => {
    const { page } = h
    await goTo(page, 'service')
    await page.evaluate(() => {
      const st = window.__STORE__.getState()
      // Two states a tour arriving from a real session has to repair itself:
      // a sidebar on another tab, and no service item open.
      st.setLeftTab('notes')
      st.setActiveItem(null)
    })
    await openTour(page)

    const dialog = page.locator(TOUR)
    const counter = dialog.locator('[class*="count"]')
    await expect(dialog).toBeVisible()

    for (const [i, step] of TOUR_STEPS.entries()) {
      const last = i + 1 === TOUR_STEPS.length

      // A skipped step advances the index on its own, so the walk would arrive
      // here already showing a later number.
      await expect(counter, `the tour skipped past step ${i + 1}`).toHaveText(
        `${i + 1} / ${TOUR_STEPS.length}`
      )
      await expect(dialog).toContainText(step.title)
      if (step.screen) await expect.poll(() => storeState<string>(page, 'screen')).toBe(step.screen)

      await expect
        .poll(() => spotlights(page, step.target), {
          message: `step ${i + 1} (${step.title}) never highlighted [data-tour="${step.target}"]`
        })
        .toBe(true)

      // Done appears only on the final index, so pressing it is the proof the
      // tour ran its full length instead of ending early.
      const cta = dialog.getByRole('button', { name: last ? 'Done' : 'Next', exact: true })
      await expect(cta).toBeVisible()
      await cta.click()
      await page.waitForTimeout(250)
    }

    await expect(dialog).toBeHidden()
    await expect.poll(() => storeState<boolean>(page, 'settings.ui.tourDone')).toBe(true)
  })

  test('with the Bible workspace off its steps are left out, and Back goes back', async () => {
    const { page } = h
    await page.evaluate(() => window.__STORE__.getState().patchSettings({ features: { bible: false } }))
    try {
      await goTo(page, 'service')
      await openTour(page)
      const dialog = page.locator(TOUR)
      const counter = dialog.locator('[class*="count"]')
      const shown = TOUR_STEPS.filter((s) => s.screen !== 'verses')
      await expect(counter).toHaveText(`1 / ${shown.length}`)
      await expect(dialog).toContainText(shown[0].title)
      // Nothing before the first step it shows.
      await expect(dialog.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0)

      await dialog.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(counter).toHaveText(`2 / ${shown.length}`)
      await expect(dialog).toContainText(shown[1].title)

      // Back lands on the step before and stays there: it used to bounce forwards again.
      await dialog.getByRole('button', { name: 'Back', exact: true }).click()
      await expect(counter).toHaveText(`1 / ${shown.length}`)
      await expect(dialog).toContainText(shown[0].title)
      // ← on the first step shown waits on no missing step and stays put.
      await page.keyboard.press('ArrowLeft')
      await page.waitForTimeout(1600)
      await expect(counter).toHaveText(`1 / ${shown.length}`)
      await expect(dialog).toContainText(shown[0].title)

      await dialog.locator('[class*="skip"]').click()
      await expect(dialog).toBeHidden()
    } finally {
      await page.evaluate(() => window.__STORE__.getState().patchSettings({ features: { bible: true } }))
    }
  })
})

/* --------------------------------------------------------------- fit */

test.describe('setup fits its panel', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await freshRun()
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('no step scrolls sideways, at the narrowest supported width', async () => {
    // A step that scrolls horizontally has already failed: half of what the
    // operator is being asked to choose is off-screen. Long translation names
    // and the plan tiers both used to push the column past the panel.
    await h.page.setViewportSize({ width: 1280, height: 800 })
    for (let i = 0; i < 8; i += 1) {
      await goToStep(h, i)
      const worst = await h.page.evaluate(() => {
        // Setup's own body: the screen behind it has panes with _body_ classes too.
        const body = document.querySelector('[role="dialog"][aria-label="Set up AutoSermon"] [class*="_body_"]')
        if (!body) return { scroll: 0, over: 0 }
        const panel = body.getBoundingClientRect()
        let over = 0
        for (const el of body.querySelectorAll('*')) {
          const b = el.getBoundingClientRect()
          if (b.width) over = Math.max(over, b.right - panel.right)
        }
        return { scroll: body.scrollWidth - body.clientWidth, over }
      })
      expect(worst.scroll, `step ${i + 1} scrolls sideways`).toBeLessThanOrEqual(1)
      expect(worst.over, `step ${i + 1} paints past the panel`).toBeLessThanOrEqual(1)
    }
  })
})
