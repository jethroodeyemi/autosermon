/**
 * Account gating, the interactive tour, and the update banner.
 *
 * The account state lives in the main process, so these drive it through the
 * same IPC and store the app uses rather than stubbing the renderer. The
 * gateway is not reachable from a test machine, which is itself worth
 * asserting: a signed-out, offline install must still be fully usable.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { AccountState } from '../../src/shared/entitlements'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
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

test.describe('update banner', () => {
  /** Pushes an update status into the store exactly as main's event would. */
  const setUpdate = async (status: unknown): Promise<void> => {
    await h.page.evaluate((s) => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__
      store.setState({ update: s, updateDismissed: null })
    }, status)
    await h.page.waitForTimeout(120)
  }

  test('stays hidden while there is no update', async () => {
    await setUpdate({ state: 'idle' })
    await expect(h.page.getByRole('status').filter({ hasText: /AutoSermon .* available/ })).toBeHidden()
  })

  test('offers a download when one is available', async () => {
    const { page } = h
    await setUpdate({ state: 'available', version: '2.1.0' })

    const banner = page.getByRole('status').filter({ hasText: '2.1.0' })
    await expect(banner).toBeVisible()
    await expect(banner).toContainText('AutoSermon 2.1.0 is available.')
    await expect(banner.getByRole('button', { name: 'Download update' })).toBeVisible()
  })

  test('shows progress while downloading', async () => {
    const { page } = h
    await setUpdate({ state: 'downloading', version: '2.1.0', percent: 42 })

    const banner = page.getByRole('status').filter({ hasText: '2.1.0' })
    await expect(banner).toContainText('Downloading AutoSermon 2.1.0')
    await expect(banner).toContainText('42%')
  })

  test('offers a restart once the download is ready', async () => {
    const { page } = h
    await setUpdate({ state: 'ready', version: '2.1.0' })

    const banner = page.getByRole('status').filter({ hasText: '2.1.0' })
    await expect(banner).toContainText('ready to install')
    await expect(banner.getByRole('button', { name: 'Restart and install' })).toBeVisible()
  })

  test('dismissing hides it for that version only', async () => {
    const { page } = h
    await setUpdate({ state: 'available', version: '2.1.0' })

    const banner = page.getByRole('status').filter({ hasText: '2.1.0' })
    await banner.getByRole('button', { name: 'Hide this update notice' }).click()
    await expect(banner).toBeHidden()

    // A newer build must get through the dismissal.
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__
      store.setState({ update: { state: 'available', version: '2.2.0' } })
    })
    await expect(page.getByRole('status').filter({ hasText: '2.2.0' })).toBeVisible()

    await setUpdate({ state: 'idle' })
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

  test('the AI slide builder is badged on Free and clean on Standard', async () => {
    const { page } = h
    await goTo(page, 'service')

    await asPlan('free')
    const button = page.getByRole('button', { name: /AI slide builder/ })
    await expect(button).toContainText('Standard')

    await asPlan('standard')
    await expect(button).not.toContainText('Standard')
  })

  test('the assistant refuses to send on Free and accepts on Standard', async () => {
    const { page } = h
    await asPlan('free')
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
      store.getState().setOverlay({ assistantOpen: true })
    })

    const composer = page.getByLabel('Message the assistant')
    await expect(composer).toBeDisabled()
    // The assistant's own banner: a toast is a status too, and one may be up.
    await expect(page.getByRole('complementary', { name: 'Assistant' }).getByRole('status')).toContainText('Standard')

    await asPlan('standard')
    await expect(composer).toBeEnabled()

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
    await expect(page.getByRole('button', { name: 'Create an account' })).toBeVisible()

    await asPlan('standard')
    await expect(note).toBeHidden()
  })

  test('a lapsed subscription falls back to Free gating without signing out', async () => {
    const { page } = h
    await goTo(page, 'service')
    await asPlan('pro', false)

    const account = await storeState<AccountState>(page, 'account')
    expect(account.signedIn).toBe(true)
    await expect(page.getByRole('button', { name: /AI slide builder/ })).toContainText('Standard')
  })
})
