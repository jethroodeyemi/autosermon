/**
 * Settings pages for the machine itself: folders, account, access to the
 * microphone and camera, recovery, General (pages, setup, version), recorder,
 * integrations.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the setting main holds,
 * a file on disk, what the OS was asked, what the shell was asked to open.
 * The shared row helpers are in settings-kit.ts.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { launch, invoke, storeState, type Harness } from './helpers'
import {
  NO_ACCESS_ON_LINUX,
  advanceClock,
  button,
  clearClipboard,
  clipboardText,
  dialog,
  dialogAsked,
  enter,
  failIpc,
  flip,
  ipcCalls,
  mediaAccess,
  numberRow,
  openPage,
  recordShell,
  setAccount,
  setting,
  shellCalls,
  spyIpc,
  standardProfile,
  stubOpenDialog,
  switchRow,
  toast
} from './settings-kit'
import { CHECK_IN_FIELDS } from '../../src/shared/checkin-fields'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { writeWorkspace } from './propresenter-fixture'

let h: Harness
let scratch = ''

test.beforeAll(async () => {
  h = await launch()
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-settings-'))
})

test.afterAll(async () => {
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

/* -------------------------------------------------------------- folders */

test.describe('Browse buttons ask for a folder', () => {
  test('Recorder: Output folder → Browse asks the OS for a folder and stores the one chosen', async () => {
    const folder = join(scratch, 'recordings')
    mkdirSync(folder)
    await stubOpenDialog(h, [folder])
    await openPage(h, 'recorder')

    await button(h.page, 'Browse').click()

    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe(folder)
    const asked = await dialogAsked(h)
    expect(asked?.properties, 'a folder picker, not a file picker').toEqual(['openDirectory'])
    expect(asked?.title).toBe('Choose a folder')
    await expect(h.page.locator('input[title="Output folder"]')).toHaveValue(folder)
  })

  test('Recorder: cancelling the picker leaves the folder as it was', async () => {
    const before = await setting<string>(h, 'recorder.outputFolder')
    await stubOpenDialog(h, [])
    await openPage(h, 'recorder')

    await button(h.page, 'Browse').click()

    await expect.poll(() => dialogAsked(h)).not.toBeNull()
    expect(await setting<string>(h, 'recorder.outputFolder')).toBe(before)
  })

  test.describe('ProPresenter output folder, on a Standard account (main holds the plan)', () => {
    let s: Harness
    test.beforeAll(async () => {
      s = await launch({ userData: standardProfile() })
    })
    test.afterAll(async () => {
      await invoke(s?.page, 'program:setLive', false).catch(() => undefined)
      await s?.close()
    })

    test('Integrations → Services: ProPresenter output folder → Browse asks for a folder, and what is shown is then written there', async () => {
      const folder = join(scratch, 'propresenter-out')
      mkdirSync(folder)
      await openPage(s, 'integrations', 'Services')
      await switchRow(s.page, 'ProPresenter').click()
      await expect.poll(() => setting<boolean>(s, 'integrations.proPresenter')).toBe(true)

      await stubOpenDialog(s, [folder])
      await button(s.page, 'Browse').click()

      await expect.poll(() => setting<string>(s, 'integrations.proPresenterFolder')).toBe(folder)
      const asked = await dialogAsked(s)
      expect(asked?.properties).toEqual(['openDirectory'])
      expect(asked?.title).toBe('Choose a folder')

      // The folder it was given is one the integration can write into.
      await invoke(s.page, 'program:setDisplay', null)
      await invoke(s.page, 'program:setLive', true)
      await invoke(s.page, 'program:show', { type: 'message', text: 'Welcome in' })
      await expect
        .poll(() => (existsSync(join(folder, 'autosermon-text.txt')) ? readFileSync(join(folder, 'autosermon-text.txt'), 'utf8') : ''), { timeout: 10_000 })
        .toContain('Welcome in')
      await invoke(s.page, 'program:setLive', false)
    })

    test('Integrations → Services: Open reveals the chosen output folder', async () => {
      const folder = await setting<string>(s, 'integrations.proPresenterFolder')
      expect(folder).not.toBe('')
      await recordShell(s)
      await openPage(s, 'integrations', 'Services')

      await button(s.page, 'Open').click()

      await expect.poll(async () => (await shellCalls(s)).paths.map(normalize)).toEqual([normalize(folder)])
    })
  })

  test('Integrations → ProPresenter import: Browse asks for a folder and scans the workspace chosen', async () => {
    const workspace = writeWorkspace(mkdtempSync(join(scratch, 'workspace-')))
    await h.page.evaluate(() => window.localStorage.removeItem('autosermon.propresenter.workspace'))
    await stubOpenDialog(h, [workspace])
    await openPage(h, 'integrations', 'ProPresenter import')

    await button(h.page, 'Browse').click()

    await expect(h.page.getByRole('switch', { name: 'Import Songs' })).toBeVisible()
    const asked = await dialogAsked(h)
    expect(asked?.properties).toEqual(['openDirectory'])
    expect(asked?.title).toBe('Choose a folder')
    expect(await h.page.evaluate(() => window.localStorage.getItem('autosermon.propresenter.workspace'))).toBe(workspace)
  })
})

/* -------------------------------------------------------------- account */

test.describe('Account', () => {
  test('Device ID → Copy puts this computer’s id on the clipboard', async () => {
    const id = await setting<string>(h, 'account.deviceId')
    expect(id).not.toBe('')
    await clearClipboard(h)
    await openPage(h, 'account')

    await button(h.page, 'Copy').click()

    await expect.poll(() => clipboardText(h)).toBe(id)
    await expect(toast(h.page, 'Device ID copied.')).toBeVisible()
  })

  test('Anonymous check-in names every field it sends, and the switch turns it off and on', async () => {
    await openPage(h, 'account')
    const row = switchRow(h.page, 'Anonymous check-in')
    const text = (await row.textContent()) ?? ''
    for (const label of Object.values(CHECK_IN_FIELDS)) expect(text, `the description names "${label}"`).toContain(label)
    expect(text).toContain('country')

    expect(await setting<boolean>(h, 'account.checkIn')).toBe(true)
    await flip(h.page, 'Anonymous check-in')
    await expect.poll(() => setting<boolean>(h, 'account.checkIn')).toBe(false)
    await flip(h.page, 'Anonymous check-in')
    await expect.poll(() => setting<boolean>(h, 'account.checkIn')).toBe(true)
  })

  test('Plans and billing → See plans opens the billing page of the workspace in the browser', async () => {
    await recordShell(h)
    await setAccount(h, { signedIn: false, active: false, plan: 'free' })
    await openPage(h, 'account')

    await button(h.page, 'See plans').click()

    await expect.poll(async () => (await shellCalls(h)).external).toEqual([expect.stringMatching(/\/workspace\/billing$/)])
  })

  test('Refresh asks main for the account again', async () => {
    await spyIpc(h, ['account:refresh'])
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await openPage(h, 'account')

    await button(h.page, 'Refresh').click()

    await expect.poll(async () => (await ipcCalls(h, 'account:refresh')).length).toBe(1)
  })

  test('Sign out signs this computer out', async () => {
    await spyIpc(h, ['account:signOut'])
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await openPage(h, 'account')

    await button(h.page, 'Sign out').click()

    await expect.poll(async () => (await ipcCalls(h, 'account:signOut')).length).toBe(1)
    await expect(toast(h.page, 'Signed out.')).toBeVisible()
    expect(await storeState<boolean>(h.page, 'account.signedIn')).toBe(false)
  })
})

/* --------------------------------------------------------------- access */

test.describe('Microphone and camera access', () => {
  test.beforeAll(async () => {
    await spyIpc(h, ['system:permissions', 'system:requestPermission'])
  })
  test.afterAll(async () => {
    await mediaAccess(h, 'granted')
  })

  for (const [what, page, privacy] of [
    ['Microphone', 'transcription', 'ms-settings:privacy-microphone'],
    ['Camera', 'inputs', 'ms-settings:privacy-webcam']
  ] as const) {
    test(`${what} access → Allow asks main for ${what.toLowerCase()} access${process.platform === 'win32' ? ' and opens the Windows privacy settings' : ''}`, async () => {
      test.skip(process.platform === 'darwin', 'macOS shows its own prompt, which a spec cannot answer')
      test.skip(process.platform === 'linux', NO_ACCESS_ON_LINUX)
      await mediaAccess(h, 'denied')
      await recordShell(h)
      await openPage(h, 'version')
      await openPage(h, page)
      const row = h.page.locator('div').filter({ has: h.page.getByText(`${what} access`, { exact: true }) }).filter({ has: button(h.page, 'Allow') }).last()
      const before = (await ipcCalls(h, 'system:requestPermission')).length

      await row.getByRole('button', { name: 'Allow' }).click()

      await expect
        .poll(async () => (await ipcCalls(h, 'system:requestPermission')).slice(before).map((args) => args[0]))
        .toEqual([what.toLowerCase()])
      if (process.platform === 'win32') await expect.poll(async () => (await shellCalls(h)).external).toEqual([privacy])
      await expect(h.page.getByText(`${what} access`, { exact: true }), 'still not given, so still offered').toBeVisible()

      // Given in the system's settings; the window coming back to the front reads it.
      await mediaAccess(h, 'granted')
      await h.page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(h.page.getByText(`${what} access`, { exact: true })).toHaveCount(0)
    })
  }

  test('a failed read shows nothing to do rather than an error', async () => {
    await mediaAccess(h, 'denied')
    await openPage(h, 'version')
    await failIpc(h, 'system:permissions', 1)
    await openPage(h, 'transcription')
    await expect(h.page.locator('select[title="Microphone"]')).toBeVisible()
    await expect(h.page.getByText('Microphone access', { exact: true })).toHaveCount(0)
  })
})

/* ------------------------------------------------------------- recovery */

test.describe('Recovery', () => {
  /** Makes `count` new items (copies of one in the library), moves them into Recovery and returns their ids. */
  async function deleteItems(count: number): Promise<string[]> {
    const { items } = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const ids: string[] = []
    for (let i = 0; i < count; i += 1) {
      const copy = await invoke<{ id: string }>(h.page, 'library:duplicateItem', items[0].id)
      ids.push(copy.id)
    }
    for (const id of ids) await invoke(h.page, 'library:deleteItem', id)
    return ids
  }
  const deletedIds = async (): Promise<string[]> => (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).deleted.map((d) => d.id)
  const trashFile = (): string => join(h.userData, 'library', 'trash.json')
  const onDisk = (): string[] =>
    existsSync(trashFile()) ? (JSON.parse(readFileSync(trashFile(), 'utf8')).records as Array<{ id: string }>).map((r) => r.id) : []

  test.beforeEach(async () => {
    await invoke(h.page, 'library:purgeDeleted')
    await invoke(h.page, 'settings:patch', { recovery: { retentionDays: 60 } })
  })

  test('Empty recovery asks first; Cancel keeps everything, Empty recovery removes it for good', async () => {
    const ids = await deleteItems(2)
    await openPage(h, 'recovery')
    await expect(h.page.getByText('2 items')).toBeVisible()

    await button(h.page, 'Empty recovery').click()
    await expect(dialog(h.page)).toContainText('2 deleted items will be removed for good')
    await dialog(h.page).getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog(h.page)).toBeHidden()
    expect(await deletedIds()).toEqual(expect.arrayContaining(ids))

    await button(h.page, 'Empty recovery').click()
    await dialog(h.page).getByRole('button', { name: 'Empty recovery' }).click()

    await expect.poll(deletedIds).toEqual([])
    await expect(h.page.getByText('No deleted items')).toBeVisible()
    await expect.poll(onDisk).toEqual([])
    await expect(toast(h.page, 'Recovery emptied.')).toBeVisible()
  })

  test('Delete permanently asks first and then removes just that item', async () => {
    const [first, second] = await deleteItems(2)
    await openPage(h, 'recovery')

    await button(h.page, 'Delete permanently').first().click()
    await expect(dialog(h.page)).toContainText('cannot be recovered')
    await dialog(h.page).getByRole('button', { name: 'Delete', exact: true }).click()

    await expect.poll(async () => (await deletedIds()).length).toBe(1)
    const left = await deletedIds()
    expect([first, second]).toContain(left[0])
    await expect.poll(onDisk).toEqual(left)
  })

  test('Restore puts the item back in the library', async () => {
    const [id] = await deleteItems(1)
    await openPage(h, 'recovery')

    await button(h.page, 'Restore').click()

    await expect.poll(deletedIds).toEqual([])
    const { items } = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    expect(items.map((item) => item.id)).toContain(id)
  })

  test('Keep deleted items for: the number typed is stored, and out-of-range values are clamped', async () => {
    await openPage(h, 'recovery')
    const field = numberRow(h.page, 'Keep deleted items for', 1, 3650)

    await enter(field, '14')
    await expect.poll(() => setting<number>(h, 'recovery.retentionDays')).toBe(14)

    await enter(field, '0')
    await expect.poll(() => setting<number>(h, 'recovery.retentionDays')).toBe(1)
    await enter(field, '99999')
    await expect.poll(() => setting<number>(h, 'recovery.retentionDays')).toBe(3650)
  })

  test('a shorter period drops older items at once, without a restart', async () => {
    const ids = await deleteItems(2)
    await openPage(h, 'recovery')
    expect(await deletedIds()).toEqual(expect.arrayContaining(ids))
    // Ten days pass: both items are ten days old and the period is sixty.
    const undo = await advanceClock(h, 10 * 86_400_000)
    try {
      await enter(numberRow(h.page, 'Keep deleted items for', 1, 3650), '30')
      await expect.poll(() => setting<number>(h, 'recovery.retentionDays')).toBe(30)
      await h.page.waitForTimeout(1000)
      expect(await deletedIds(), 'still inside thirty days').toEqual(expect.arrayContaining(ids))

      await enter(numberRow(h.page, 'Keep deleted items for', 1, 3650), '5')

      await expect.poll(deletedIds).toEqual([])
      await expect(h.page.getByText('No deleted items')).toBeVisible()
      await expect.poll(onDisk).toEqual([])
    } finally {
      await undo()
    }
  })
})

/* ---------------------------------------------------------------- pages */

test.describe('General → Pages', () => {
  const tab = (name: string) => h.page.locator(`header nav button:has-text("${name}")`)

  for (const [label, key, screen] of [
    ['Presentation', 'slides', 'service'],
    ['Schedule', 'timer', 'timer'],
    ['Bible', 'bible', 'verses'],
    ['Recorder', 'recorder', 'recorder'],
    ['Stream', 'stream', 'stream']
  ] as const) {
    test(`${label} switch hides the ${label} tab and the screen, and turning it on brings both back`, async () => {
      await openPage(h, 'version')
      await expect(tab(label)).toBeVisible()

      await flip(h.page, label)
      await expect.poll(() => setting<boolean>(h, `features.${key}`)).toBe(false)
      await expect(tab(label)).toBeHidden()
      await h.page.evaluate((s) => window.__STORE__.getState().setScreen(s), screen)
      await expect(h.page.getByText(`The ${label} page is turned off`)).toBeVisible()

      await openPage(h, 'version')
      await flip(h.page, label)
      await expect.poll(() => setting<boolean>(h, `features.${key}`)).toBe(true)
      await expect(tab(label)).toBeVisible()
      await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
    })
  }

  test('Stream off closes the stream window the stream screen had open', async () => {
    const streamWindows = (): Promise<number> =>
      h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes('stream.html')).length)
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('stream'))
    await expect.poll(streamWindows, { timeout: 20_000 }).toBe(1)

    await openPage(h, 'version')
    await flip(h.page, 'Stream')

    await expect.poll(streamWindows, { timeout: 20_000 }).toBe(0)
    await flip(h.page, 'Stream')
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
  })
})

/* ------------------------------------------------------- page to page */

test('a page opens at its top, not where the last one was scrolled to', async () => {
  const content = h.page.locator('section[class*="content"]:visible')
  const top = (): Promise<number> => content.evaluate((el) => el.scrollTop)
  await openPage(h, 'display')
  await content.evaluate((el) => el.scrollTo(0, 300))
  await expect.poll(top).toBe(300)
  await h.page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'AI providers', exact: true }).click()
  await expect(content.getByText('Anthropic', { exact: true }).last()).toBeVisible()
  expect(await top()).toBe(0)
})

/* -------------------------------------------------------------- version */

test.describe('General → Version', () => {
  test('there is one release track: no update channel row, and a profile that still holds a channel works as before', async () => {
    await invoke(h.page, 'settings:patch', { version_channel: 'beta' })
    await openPage(h, 'version')

    await expect(h.page.locator('select[title="Update channel"]')).toHaveCount(0)
    await expect(h.page.getByText('Update channel')).toHaveCount(0)
    await button(h.page, 'Check for updates').click()
    await expect(h.page.getByText('Updates are disabled in development builds.').first()).toBeVisible()
  })

  test('App data folder → Open folder opens the folder the app keeps its data in', async () => {
    await recordShell(h)
    await openPage(h, 'version')

    await button(h.page, 'Open folder').click()

    // The same folder however it is spelled: on a Mac the temporary folder is /var, which is /private/var.
    const real = (p: string): string => normalize(realpathSync(p))
    await expect.poll(async () => (await shellCalls(h)).paths.map(real)).toEqual([real(h.userData)])
  })

  test('Setup → Open and Tour → Start open the setup and the tour', async () => {
    await openPage(h, 'version')

    await button(h.page, 'Open').first().click()
    await expect.poll(() => storeState<boolean>(h.page, 'onboardingOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ onboardingOpen: false }))

    await button(h.page, 'Start').click()
    await expect.poll(() => storeState<boolean>(h.page, 'tourOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: false }))
  })

  test('Check for updates, Download, Install and restart and Try again each ask main for their own step', async () => {
    await spyIpc(h, ['app:checkUpdates', 'app:downloadUpdate', 'app:installUpdate'])
    const count = async (key: string): Promise<number> => (await ipcCalls(h, key)).length
    const setUpdate = (update: object): Promise<void> => h.page.evaluate((u) => window.__STORE__.setState({ update: u }), update)
    await openPage(h, 'version')

    await button(h.page, 'Check for updates').click()
    await expect.poll(() => count('app:checkUpdates')).toBe(1)

    await setUpdate({ state: 'available', version: '9.9.9' })
    await button(h.page, 'Download').click()
    await expect.poll(() => count('app:downloadUpdate')).toBe(1)

    await setUpdate({ state: 'ready', version: '9.9.9' })
    await button(h.page, 'Install and restart').click()
    await expect.poll(() => count('app:installUpdate')).toBe(1)

    await setUpdate({ state: 'error', message: 'The update server did not answer.' })
    await button(h.page, 'Try again').click()
    await expect.poll(() => count('app:checkUpdates')).toBe(2)
    expect(await count('app:downloadUpdate')).toBe(1)
    expect(await count('app:installUpdate')).toBe(1)
  })
})
