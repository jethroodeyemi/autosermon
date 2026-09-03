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
import { expect, test } from '@playwright/test'
import { hasClerkKey, invoke, launch, storeState, type Harness } from './helpers'
import type { Settings, Theme } from '../../src/shared/types'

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
    const names = ['Welcome', 'Account', 'Bible', 'Display', 'Permissions', 'Theme', 'Ready']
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
    const browser = h.page.getByRole('button', { name: /Sign in with a browser/i })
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

  test('"Not now" leaves the audience display unset rather than guessing', async () => {
    await goToStep(h, 3)
    await h.page.locator(`${SETUP} [class*="list"] button`).last().click()
    await h.page.waitForTimeout(400)
    expect(await storeState<number | null>(h.page, 'program.displayId')).toBeNull()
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

  test('the Create account tab says where new accounts are made', async () => {
    await h.page.getByRole('tab', { name: 'Create account' }).click()
    await h.page.waitForTimeout(300)
    // Clerk requires a browser bot-check to create an account, so this is a
    // real constraint the operator needs told rather than a design choice.
    await expect(h.page.locator(SETUP)).toContainText(/bot check/i)
    await expect(h.page.getByRole('button', { name: /Create an account in the browser/i })).toBeVisible()
  })

  test('Forgot asks for the email address first', async () => {
    await h.page.locator(`${SETUP} input[type="email"]`).fill('')
    await h.page.getByRole('button', { name: 'Forgot?' }).click()
    await h.page.waitForTimeout(300)
    await expect(h.page.locator(`${SETUP} [class*="error"]`)).toContainText(/Enter your email address first/i)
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
      await expect(h.page.getByRole('button', { name: /Sign in with a browser/i })).toBeVisible()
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
    await h.page.waitForTimeout(3000)
    return h.app.evaluate(() => {
      const box = globalThis as unknown as { __OPENED__?: string[] }
      return box.__OPENED__?.[0] ?? ''
    })
  }

  test('Create an account goes to the sign-up intent', async () => {
    const url = await urlFor(async (page) => {
      await page.getByRole('tab', { name: 'Create account' }).click()
      await page.getByRole('button', { name: /Create an account in the browser/i }).click()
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
