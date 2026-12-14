/**
 * The header's update button and the What's new dialog it opens: every way out
 * of the dialog, every button in it, and the way back after a failed download.
 *
 * An update status is pushed into the store the way main's event does it. What
 * a press asks of the main process is recorded rather than done (a test build
 * has no updater to install anything), and the link the changelog opens is
 * caught where Electron would hand it to the browser.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, launch, type Harness } from './helpers'

let h: Harness

const NOTES = ['## Songs', '- Follows a medley sooner'].join('\n')

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  // Presses on the update buttons are recorded, not carried out.
  await h.app.evaluate(({ ipcMain, shell }) => {
    const g = globalThis as unknown as { __CALLS__: string[]; __OPENED__: string[] }
    g.__CALLS__ = []
    g.__OPENED__ = []
    const registry = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const real = registry.get('autosermon:invoke')!
    registry.set('autosermon:invoke', (event: unknown, key: unknown, ...args: unknown[]) => {
      if (key === 'app:installUpdate' || key === 'app:downloadUpdate' || key === 'app:checkUpdates') {
        g.__CALLS__.push(String(key))
        return undefined
      }
      return real(event, key, ...args)
    })
    shell.openExternal = async (url: string): Promise<void> => {
      g.__OPENED__.push(url)
    }
  })
})
test.afterAll(async () => {
  await h?.close()
})

const setUpdate = (status: unknown): Promise<void> =>
  h.page.evaluate((s) => (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__.setState({ update: s }), status)

const setStore = (patch: unknown): Promise<void> =>
  h.page.evaluate((p) => (window as unknown as { __STORE__: { setState: (p: unknown) => void } }).__STORE__.setState(p), patch)

const calls = (): Promise<string[]> => h.app.evaluate(() => (globalThis as unknown as { __CALLS__: string[] }).__CALLS__.slice())
const opened = (): Promise<string[]> => h.app.evaluate(() => (globalThis as unknown as { __OPENED__: string[] }).__OPENED__.slice())
const forget = (): Promise<void> =>
  h.app.evaluate(() => {
    const g = globalThis as unknown as { __CALLS__: string[]; __OPENED__: string[] }
    g.__CALLS__.length = 0
    g.__OPENED__.length = 0
  })

const headerButton = (): Locator =>
  h.page.getByRole('banner').locator('button[title^="What\'s new"], button[title="Try again"]')
const dialog = (): Locator => h.page.getByRole('dialog', { name: /^What's new in AutoSermon/ })

test.beforeEach(async () => {
  await forget()
  await setStore({ updateOpen: false })
})
test.afterEach(async () => {
  await setUpdate({ state: 'idle' })
  await setStore({ updateOpen: false })
})

/*
 * In this order: the dialog opens by itself once a launch, so the cases where
 * it must not come first.
 */
test.describe('found by the check at launch', () => {
  const found = { state: 'available', version: '2.1.0', notes: NOTES, atLaunch: true }

  test('does not open over a service: the screens on, or transcription running', async () => {
    for (const running of ['screens', 'transcription'] as const) {
      const saved = await h.page.evaluate((what) => {
        const store = (window as unknown as { __STORE__: { getState: () => { program: { live: boolean }; transcription: object }; setState: (p: unknown) => void } }).__STORE__
        const { program, transcription } = store.getState()
        if (what === 'screens') store.setState({ program: { ...program, live: true } })
        else store.setState({ transcription: { ...transcription, state: 'listening' } })
        return { program, transcription }
      }, running)
      try {
        await setUpdate({ state: 'idle' })
        await setUpdate(found)
        await expect(headerButton(), running).toHaveText('Update available')
        await h.page.waitForTimeout(1500)
        await expect(dialog(), running).toHaveCount(0)
      } finally {
        await setStore(saved)
      }
    }
  })

  test('opens its notes without a click once another dialog has closed, and only once a launch', async () => {
    await setStore({ shortcutsOpen: true })
    await setUpdate(found)
    await h.page.waitForTimeout(1500)
    await expect(dialog(), 'it opened over the shortcut sheet').toHaveCount(0)
    await setStore({ shortcutsOpen: false })
    await expect(dialog()).toBeVisible()
    await expect(dialog()).toContainText('Follows a medley sooner')
    await dialog().getByRole('button', { name: 'Later' }).click()
    await expect(dialog()).toHaveCount(0)
    await expect(headerButton()).toBeVisible()

    // Later holds for the rest of the launch, whatever is found again.
    await setUpdate({ state: 'idle' })
    await setUpdate({ ...found, version: '2.2.0' })
    await h.page.waitForTimeout(1500)
    await expect(dialog()).toHaveCount(0)
    expect(await calls()).toEqual([])
  })
})

test.describe('after a failed download', () => {
  test('the header keeps a button, and its dialog offers Try again with the reason', async () => {
    await setUpdate({ state: 'error', version: '2.1.0', notes: NOTES, message: 'Could not download the update. Check the internet connection.' })
    await expect(headerButton()).toHaveText('Update failed')
    await headerButton().click()

    const d = dialog()
    await expect(d).toContainText("What's new in AutoSermon 2.1.0")
    await expect(d).toContainText('Follows a medley sooner')
    await expect(d).toContainText('Could not download the update')
    await d.getByRole('button', { name: 'Try again' }).click()
    // It asks the main process for the same release again.
    await expect.poll(calls).toEqual(['app:installUpdate'])
  })

  test('a failed check has nothing to come back to, so the header shows no button', async () => {
    await setUpdate({ state: 'error', message: 'Could not check for updates. Check the internet connection.' })
    await expect(headerButton()).toHaveCount(0)
  })
})

test.describe('leaving the dialog', () => {
  const open = async (): Promise<Locator> => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    await headerButton().click()
    await expect(dialog()).toBeVisible()
    return dialog()
  }

  test('Later, ✕, Escape and a click outside each close it, and the button stays', async () => {
    for (const leave of ['later', 'close', 'escape', 'outside'] as const) {
      const d = await open()
      if (leave === 'later') await d.getByRole('button', { name: 'Later' }).click()
      else if (leave === 'close') await d.getByTitle('Close').click()
      else if (leave === 'escape') await h.page.keyboard.press('Escape')
      else await h.page.mouse.click(5, 400)
      await expect(dialog(), leave).toHaveCount(0)
      await expect(headerButton(), leave).toBeVisible()
    }
    // Nothing was asked of the main process by leaving.
    expect(await calls()).toEqual([])
  })
})

test.describe('the buttons', () => {
  test('Update and restart asks main to install', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    await headerButton().click()
    await dialog().getByRole('button', { name: 'Update and restart' }).click()
    await expect.poll(calls).toEqual(['app:installUpdate'])
  })

  test('Restart to update, once the download is down, asks the same', async () => {
    await setUpdate({ state: 'ready', version: '2.1.0', notes: NOTES })
    await expect(headerButton()).toHaveText('Restart to update')
    await headerButton().click()
    await dialog().getByRole('button', { name: 'Restart to update' }).click()
    await expect.poll(calls).toEqual(['app:installUpdate'])
  })

  test('Download, on a Mac that cannot install itself, asks main for the download', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES, download: 'https://autosermon.app/api/v1/releases/latest?platform=macos&arch=arm64' })
    await headerButton().click()
    await dialog().getByRole('button', { name: 'Download' }).click()
    await expect.poll(calls).toEqual(['app:installUpdate'])
  })

  test('while it restarts the button says so and cannot be pressed again', async () => {
    await setUpdate({ state: 'installing', version: '2.1.0', notes: NOTES })
    await expect(headerButton()).toHaveText('Restarting…')
    await headerButton().click()
    const restarting = dialog().getByRole('button', { name: 'Restarting…' })
    await expect(restarting).toBeDisabled()
    await restarting.click({ force: true })
    expect(await calls()).toEqual([])
  })

  test('Full changelog opens the release’s own place on the website', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    await headerButton().click()
    await dialog().getByRole('button', { name: 'Full changelog' }).click()
    await expect.poll(opened).toEqual(['https://autosermon.app/changelog#v2.1.0'])
    // Looking at the changelog neither closes the dialog nor starts anything.
    await expect(dialog()).toBeVisible()
    expect(await calls()).toEqual([])
  })

  test('with no version known, Full changelog opens the whole changelog', async () => {
    await setUpdate({ state: 'available' })
    await headerButton().click()
    await dialog().getByRole('button', { name: 'Full changelog' }).click()
    await expect.poll(opened).toEqual(['https://autosermon.app/changelog'])
  })
})

test.describe('with no release on offer', () => {
  // The assistant opens it whenever it is asked to; installing then failed as a download error.
  test('it says so, and its button checks for one instead of installing', async () => {
    await setUpdate({ state: 'idle', message: 'AutoSermon is up to date.' })
    await setStore({ updateOpen: true })
    const d = dialog()
    await expect(d).toContainText('AutoSermon is up to date.')
    await expect(d).not.toContainText('No release notes')
    await expect(d.getByRole('button', { name: 'Update and restart' })).toHaveCount(0)
    await d.getByRole('button', { name: 'Check for updates' }).click()
    await expect.poll(calls).toEqual(['app:checkUpdates'])
    await expect(d.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  })

  test('after a failed check it offers to check again, not to install', async () => {
    await setUpdate({ state: 'error', message: 'Could not check for updates. Check the internet connection.' })
    await setStore({ updateOpen: true })
    const d = dialog()
    await expect(d).toContainText('Could not check for updates')
    await d.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(calls).toEqual(['app:checkUpdates'])
  })
})

test.describe('the warning before a restart', () => {
  test('says transcription stops when a service is being followed', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    const original = await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { transcription: object }; setState: (p: unknown) => void } }).__STORE__
      const saved = store.getState().transcription
      store.setState({ transcription: { ...saved, state: 'listening' } })
      return saved
    })
    try {
      await headerButton().click()
      await expect(dialog().getByRole('note')).toContainText('stops transcription')
    } finally {
      await setStore({ transcription: original })
    }
  })

  test('says the screens go blank when a slide is live', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    const original = await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { program: { live: boolean } }; setState: (p: unknown) => void } }).__STORE__
      const saved = store.getState().program
      store.setState({ program: { ...saved, live: true } })
      return saved
    })
    try {
      await headerButton().click()
      await expect(dialog().getByRole('note')).toContainText('blanks the screens')
    } finally {
      await setStore({ program: original })
    }
  })

  test('says nothing when nothing is running', async () => {
    await setUpdate({ state: 'available', version: '2.1.0', notes: NOTES })
    await headerButton().click()
    await expect(dialog()).toBeVisible()
    await expect(dialog().getByRole('note')).toHaveCount(0)
  })
})
