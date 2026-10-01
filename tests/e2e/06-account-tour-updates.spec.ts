/**
 * Account gating, the interactive tour, and the update banner.
 *
 * The account state lives in the main process, so these drive it through the
 * same IPC and store the app uses rather than stubbing the renderer. The
 * gateway is not reachable from a test machine, which is itself worth
 * asserting: a signed-out, offline install must still be fully usable.
 */
import { expect, test } from '@playwright/test'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { AccountState } from '../../src/shared/entitlements'

let h: Harness

test.beforeAll(async () => {
  h = await launch({ env: NO_AI_KEYS })
})

test.afterAll(async () => {
  await h?.close()
})

/** Pushes an account snapshot into the renderer store, as main would. */
const setAccount = async (account: Partial<AccountState>): Promise<void> => {
  await h.page.evaluate((a) => {
    const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { account: AccountState } } }).__STORE__
    store.setState({ account: { ...store.getState().account, ...(a as object) } })
  }, account)
  await h.page.waitForTimeout(120)
}

test.describe('account', () => {
  test('a fresh install is signed out on the Free plan', async () => {
    const account = await invoke<AccountState>(h.page, 'account:state')
    expect(account.signedIn).toBe(false)
    expect(account.plan).toBe('free')
    expect(account.usage.credits).toBe(0)
    expect(account.usage.minutes).toBe(0)
  })

  test('refreshing entitlements offline keeps the app usable rather than failing', async () => {
    // No gateway is reachable from a test machine. The call must resolve with
    // the cached state, never reject — a church with no internet still runs.
    const account = await invoke<AccountState>(h.page, 'account:refresh')
    expect(account.signedIn).toBe(false)
    expect(account.plan).toBe('free')
  })

  test('signing out is safe when already signed out', async () => {
    const account = await invoke<AccountState>(h.page, 'account:signOut')
    expect(account.signedIn).toBe(false)
  })

  test('the Upgrade button shows on Free and hides on a paid plan', async () => {
    const { page } = h
    await expect(page.locator('[data-tour="upgrade"]')).toBeVisible()

    await setAccount({ signedIn: true, active: true, plan: 'pro', email: 'media@church.org' })
    await expect(page.locator('[data-tour="upgrade"]')).toBeHidden()

    // A lapsed subscription falls back to Free limits, so the prompt returns.
    await setAccount({ active: false })
    await expect(page.locator('[data-tour="upgrade"]')).toBeVisible()

    await setAccount({ signedIn: false, active: false, plan: 'free', email: null })
  })

  test('the account settings page reports the plan actually in force', async () => {
    const { page } = h
    await setAccount({ signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await invoke(page, 'settings:patch', {})
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      store.getState().setSettingsPage('account')
    })
    await page.waitForTimeout(250)

    await expect(page.getByText('media@church.org')).toBeVisible()
    await expect(page.getByText('Standard', { exact: false }).first()).toBeVisible()

    await setAccount({ signedIn: false, active: false, plan: 'free', email: null })
  })

  test('signed out, Settings → Account offers the same in-app sign-in as setup', async () => {
    const { page } = h
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      store.getState().setSettingsPage('account')
    })
    await page.waitForTimeout(400)

    // The form's own tabs and Google button, whichever way in the build has.
    await expect(page.getByRole('tab', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Create account' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    const form = page.locator('input[type="email"]')
    const browser = page.getByRole('button', { name: /Sign in with browser/i })
    expect((await form.count()) + (await browser.count())).toBeGreaterThan(0)
  })

  test('this computer signs in under its own name, which can be changed', async () => {
    const { page } = h
    // Filled in from the operating system at start-up, never the old
    // placeholder every machine shared.
    const named = await storeState<string>(page, 'settings.account.deviceName')
    expect(named.trim().length).toBeGreaterThan(0)
    expect(named).not.toBe('This computer')

    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      store.getState().setSettingsPage('account')
    })
    await page.waitForTimeout(300)
    const input = page.getByTitle('Name', { exact: true })
    await expect(input).toHaveValue(named)
    await input.fill('  06 Sound   desk ')
    await input.press('Enter')
    await expect.poll(() => storeState<string>(page, 'settings.account.deviceName')).toBe('06 Sound desk')

    // Nothing, or nothing but spaces, is refused and changes nothing.
    let refused = ''
    await invoke(page, 'account:renameDevice', '   ').catch((err: Error) => {
      refused = err.message
    })
    expect(refused).toContain('Enter a name for this computer')
    expect(await storeState<string>(page, 'settings.account.deviceName')).toBe('06 Sound desk')

    // Restore defaults puts the placeholder back; the computer's name returns.
    await invoke(page, 'settings:patch', { account: { deviceName: 'This computer' } })
    await expect.poll(() => storeState<string>(page, 'settings.account.deviceName')).toBe(named)
  })
})

test.describe('interactive tour', () => {
  test('runs through every step, highlighting a real element each time', async () => {
    const { page } = h
    await goTo(page, 'service')

    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ tourOpen: true })
    })

    const dialog = page.getByRole('dialog', { name: /^Tour:/ })
    await expect(dialog).toBeVisible()

    // Walk the whole tour. Every step must name a step count and land on a
    // real target, so a step pointing at nothing would fail here.
    let steps = 0
    for (let i = 0; i < 20; i++) {
      if (!(await dialog.isVisible())) break
      steps++
      await expect(dialog).toContainText(/\d+ \/ \d+/)
      await dialog.getByRole('button', { name: 'Next' }).or(dialog.getByRole('button', { name: 'Done' })).click()
      await page.waitForTimeout(220)
    }

    // Exact, not a floor: a step whose target never appears is skipped in
    // silence, and a floor is what let that pass unnoticed.
    expect(steps).toBe(9)
    await expect(dialog).toBeHidden()

    // Finishing records the flag, so it does not reappear on the next launch.
    await expect.poll(() => storeState<boolean>(page, 'settings.ui.tourDone')).toBe(true)
  })

  test('Escape ends the tour', async () => {
    const { page } = h
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ tourOpen: true })
    })
    const dialog = page.getByRole('dialog', { name: /^Tour:/ })
    await expect(dialog).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('Skip ends the tour without walking it', async () => {
    const { page } = h
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ tourOpen: true })
    })
    const dialog = page.getByRole('dialog', { name: /^Tour:/ })
    await expect(dialog).toBeVisible()

    await dialog.getByRole('button', { name: 'Skip tour' }).click()
    await expect(dialog).toBeHidden()
  })
})

test.describe("update button and What's new", () => {
  /** Pushes an update status into the store exactly as main's event would. */
  const setUpdate = async (status: unknown): Promise<void> => {
    await h.page.evaluate((s) => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__
      store.setState({ update: s })
    }, status)
    await h.page.waitForTimeout(120)
  }
  const button = () => h.page.getByRole('banner').getByRole('button', { name: /Update available|Downloading|Restart to update/ })
  const dialog = () => h.page.getByRole('dialog', { name: /^What's new in AutoSermon/ })
  const notes = [
    '## Songs',
    '- Follows a medley from one song to the next sooner',
    "- Keeps the choir's song up while it is sung",
    '',
    'Fixes for the ProPresenter import.'
  ].join('\n')

  test.afterAll(async () => {
    await setUpdate({ state: 'idle' })
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ updateOpen: false })
    })
  })

  test('is not there while there is no update', async () => {
    await setUpdate({ state: 'idle' })
    await expect(button()).toHaveCount(0)
    await setUpdate({ state: 'checking' })
    await expect(button()).toHaveCount(0)
  })

  test('says an update is available, and opens its notes', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes, releaseDate: '2026-10-04T12:00:00.000Z' })
    await expect(button()).toHaveText('Update available')
    await button().click()

    const d = dialog()
    await expect(d).toBeVisible()
    await expect(d).toContainText("What's new in AutoSermon 2.1.0")
    await expect(d).toContainText('Released')
    await expect(d.getByRole('heading', { name: 'Songs' })).toBeVisible()
    await expect(d.getByRole('listitem')).toHaveCount(2)
    await expect(d).toContainText("Keeps the choir's song up while it is sung")
    await expect(d).toContainText('Fixes for the ProPresenter import.')
    // Markdown's markers are formatting, not words.
    await expect(d).not.toContainText('##')
    await expect(d.getByRole('button', { name: 'Update and restart' })).toBeEnabled()
    await expect(d.getByRole('button', { name: 'Full changelog' })).toBeVisible()
    // The button already says it restarts; the dialog does not say it again.
    await expect(d).not.toContainText('restarts on the new version')

    await d.getByRole('button', { name: 'Later' }).click()
    await expect(d).toBeHidden()
    // Later is later: the button stays until the update is installed.
    await expect(button()).toBeVisible()
  })

  test('counts the download in the header and in the dialog', async () => {
    await setUpdate({ state: 'downloading', version: '2.1.0', notes, percent: 42 })
    await expect(button()).toHaveText('Downloading 42%')
    await button().click()
    const d = dialog()
    await expect(d.getByRole('button', { name: 'Downloading 42%' })).toBeDisabled()
    await expect(d.getByLabel('Downloaded 42%')).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(d).toBeHidden()
  })

  test('offers the restart once the download is ready', async () => {
    await setUpdate({ state: 'ready', version: '2.1.0', notes })
    await expect(button()).toHaveText('Restart to update')
    await button().click()
    // The same words as the header button that opened it.
    await expect(dialog().getByRole('button', { name: 'Restart to update' })).toBeEnabled()
    await h.page.keyboard.press('Escape')
  })

  test('says so when a service is on air before offering the restart', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes })
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { program: object } } }).__STORE__
      store.setState({ program: { ...store.getState().program, live: true } })
    })
    await button().click()
    await expect(dialog().getByRole('note')).toContainText('blanks the screens')
    await h.page.keyboard.press('Escape')
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { program: object } } }).__STORE__
      store.setState({ program: { ...store.getState().program, live: false } })
    })
  })

  test('a Mac that cannot install its own update is given the download instead', async () => {
    const download = 'https://autosermon.app/api/v1/releases/latest?platform=macos&arch=arm64'
    await setUpdate({ state: 'available', version: '2.1.0', notes, download })
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { program: object } } }).__STORE__
      store.setState({ program: { ...store.getState().program, live: true } })
    })
    await expect(button()).toHaveText('Update available')
    await button().click()
    const d = dialog()
    await expect(d.getByRole('button', { name: 'Download' })).toBeEnabled()
    await expect(d.getByRole('button', { name: 'Update and restart' })).toHaveCount(0)
    await expect(d).toContainText('drag AutoSermon into Applications')
    // Nothing closes on its own, so there is nothing to warn about mid-service.
    await expect(d.getByRole('note')).toHaveCount(0)
    await h.page.keyboard.press('Escape')
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { program: object } } }).__STORE__
      store.setState({ program: { ...store.getState().program, live: false } })
    })
  })

  test('Settings → Version offers the same update actions on every platform', async () => {
    // Windows and Linux used to get no button here at all: only a Mac's
    // Download, or Install and restart once downloaded.
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      store.getState().setSettingsPage('version')
    })
    await h.page.waitForTimeout(300)

    await setUpdate({ state: 'available', version: '2.1.0', notes })
    await expect(h.page.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
    await expect(h.page.getByText('Version 2.1.0')).toBeVisible()
    await h.page.getByRole('button', { name: 'Release notes' }).click()
    await expect(dialog()).toBeVisible()
    await h.page.keyboard.press('Escape')

    await setUpdate({ state: 'downloading', version: '2.1.0', notes, percent: 30 })
    await expect(h.page.getByText('30% downloaded')).toBeVisible()

    await setUpdate({ state: 'ready', version: '2.1.0', notes })
    await expect(h.page.getByRole('button', { name: 'Install and restart' })).toBeVisible()

    await setUpdate({ state: 'error', message: 'The update server did not answer.' })
    await expect(h.page.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  test('changing the update channel is acted on at once, not at the next launch', async () => {
    await setUpdate({ state: 'idle' })
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      store.getState().setSettingsPage('version')
    })
    await h.page.waitForTimeout(300)
    await h.page.getByTitle('Update channel', { exact: true }).selectOption('beta')
    // A test build has no updater, so the answer is that it cannot check —
    // given straight away, which is the point: nothing waits for a restart.
    await expect(h.page.getByText('Updates are disabled in development builds.')).toBeVisible()
    await invoke(h.page, 'settings:patch', { version_channel: 'main' })
  })

  test('a release with no notes points to the website instead of showing nothing', async () => {
    await setUpdate({ state: 'available', version: '2.2.0' })
    await button().click()
    await expect(dialog()).toContainText('No release notes for this version')
    await expect(dialog().getByRole('button', { name: 'Full changelog' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })
})

test.describe('feature gating', () => {
  /** Puts the renderer on a plan without touching the gateway. */
  const asPlan = async (plan: string, active = true): Promise<void> => {
    await h.page.evaluate(
      (p) => {
        const store = (window as unknown as { __STORE__: { setState: (x: unknown) => void; getState: () => { account: AccountState } } }).__STORE__
        store.setState({
          account: {
            ...store.getState().account,
            signedIn: p.plan !== 'free',
            active: p.active,
            plan: p.plan,
            email: p.plan === 'free' ? null : 'media@church.org'
          }
        })
      },
      { plan, active }
    )
    await h.page.waitForTimeout(150)
  }

  test.afterAll(async () => {
    await asPlan('free')
  })

  test('the AI slide builder names no plan, and asks for a provider on every plan', async () => {
    // The plan here is the renderer's only; main is signed out, so AutoSermon
    // Cloud is not a provider and no plan stands in for one. With no key
    // connected the button says so.
    const { page } = h
    await goTo(page, 'service')

    await asPlan('free')
    const button = page.getByRole('button', { name: /AI slide builder/ })
    await expect(button).not.toContainText('Standard')
    await expect(button).toHaveAttribute('title', 'Needs an AI provider')

    await asPlan('standard')
    await expect(button).not.toContainText('Standard')
    await expect(button).toHaveAttribute('title', 'Needs an AI provider')
  })

  test('the assistant asks for an AI provider, on Free as on Standard', async () => {
    const { page } = h
    await asPlan('free')
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ assistantOpen: true })
    })

    const composer = page.getByLabel('Message the assistant')
    await expect(composer).toBeDisabled()
    // The assistant's own banner: a toast is a status too, and one may be up.
    const banner = page.getByRole('complementary', { name: 'Assistant' }).getByRole('status')
    await expect(banner).toContainText('The assistant needs an AI provider')
    await expect(banner).not.toContainText('Standard')

    // A plan does not stand in for a provider.
    await asPlan('standard')
    await expect(composer).toBeDisabled()
    await expect(banner).toContainText('The assistant needs an AI provider')

    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ assistantOpen: false })
    })
  })

  test('web display is locked on Free and unlocked on Standard', async () => {
    const { page } = h
    await asPlan('free')
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } }).__STORE__
      store.getState().setSettingsPage('display', 'Web display')
    })
    await page.waitForTimeout(300)

    // Signed out, the gate asks for an account and names the plan; on
    // Standard the note goes away and the switch becomes usable.
    const note = page.getByText(/Web output needs an AutoSermon account on Standard/)
    await expect(note).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible()

    await asPlan('standard')
    await expect(note).toBeHidden()
  })

  test('a lapsed subscription falls back to Free gating without signing out', async () => {
    const { page } = h
    await goTo(page, 'service')
    await asPlan('pro', false)

    const account = await storeState<AccountState>(page, 'account')
    expect(account.signedIn).toBe(true)
    // Free again, so the header asks for the upgrade back.
    await expect(page.locator('[data-tour="upgrade"]')).toBeVisible()
  })
})
