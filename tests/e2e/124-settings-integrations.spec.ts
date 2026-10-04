/**
 * Settings → Integrations: the ProPresenter switch and its output folder, and
 * the controls of the ProPresenter import tab.
 *
 * Each control is clicked and followed to what it does: the setting main
 * holds, the files written into the watched folder, what the shell is asked to
 * open, the figures on the Import row. The folder pickers (Browse) are in 123;
 * the import itself, and Stop, are in 84.
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { button, card, flip, openPage, recordShell, rowOf, setAccount, setting, shellCalls, standardProfile } from './settings-kit'
import { writeWorkspace } from './propresenter-fixture'

let h: Harness
let scratch = ''

test.beforeAll(async () => {
  // Main holds the plan for ProPresenter output; the window's account is set per test.
  h = await launch({ userData: standardProfile() })
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-integrations-'))
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:setLive', false).catch(() => undefined)
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

const standard = (): Promise<void> => setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })

/* ------------------------------------------------------------- services */

test.describe('Services', () => {
  test('ProPresenter is locked on a computer with no account, and Create account opens the workspace page', async () => {
    await setAccount(h, { signedIn: false, active: false, plan: 'free', email: null })
    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: false } })
    await recordShell(h)
    await openPage(h, 'integrations', 'Services')

    await expect(h.page.locator('button', { hasText: 'Writes what is on screen to text files' }), 'a locked row is a disabled button').toBeDisabled()
    await rowOf(h.page, 'ProPresenter').click({ force: true })
    expect(await setting<boolean>(h, 'integrations.proPresenter'), 'a locked switch changes nothing').toBe(false)

    await button(h.page, 'Create account').click()
    await expect.poll(async () => (await shellCalls(h)).external.at(-1) ?? '').toMatch(/\/workspace$/)
  })

  test('ProPresenter is locked once the plan has lapsed, and the note names the plan that unlocks it', async () => {
    await setAccount(h, { signedIn: true, active: false, plan: 'standard', email: 'media@church.org' })
    await openPage(h, 'version')
    await openPage(h, 'integrations', 'Services')

    await expect(h.page.locator('button', { hasText: 'Writes what is on screen to text files' })).toBeDisabled()
    await rowOf(h.page, 'ProPresenter').click({ force: true })
    await expect(h.page.getByRole('note')).toContainText('ProPresenter output')
    expect(await setting<boolean>(h, 'integrations.proPresenter')).toBe(false)
  })

  test('ProPresenter switch: on shows the output folder, off hides it, and the setting follows', async () => {
    await standard()
    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: false, proPresenterFolder: '' } })
    await openPage(h, 'version')
    await openPage(h, 'integrations', 'Services')
    await expect(h.page.getByText('Output folder', { exact: true })).toHaveCount(0)

    await flip(h.page, 'ProPresenter')

    await expect.poll(() => setting<boolean>(h, 'integrations.proPresenter')).toBe(true)
    await expect(h.page.getByText('Output folder', { exact: true })).toBeVisible()
    await expect(h.page.getByText('Not set', { exact: true })).toBeVisible()
    await expect(h.page.getByText('Nothing is written until a folder is set')).toBeVisible()
    await expect(button(h.page, 'Open'), 'there is no folder to open yet').toHaveCount(0)

    await flip(h.page, 'ProPresenter')

    await expect.poll(() => setting<boolean>(h, 'integrations.proPresenter')).toBe(false)
    await expect(h.page.getByText('Output folder', { exact: true })).toHaveCount(0)
  })

  test('ProPresenter switch: while on, what is on screen is written to the folder; once off, it is left alone', async () => {
    const folder = join(scratch, 'watched')
    await standard()
    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: false, proPresenterFolder: folder } })
    await openPage(h, 'version')
    await openPage(h, 'integrations', 'Services')
    await invoke(h.page, 'program:setDisplay', null)
    await invoke(h.page, 'program:setLive', true)
    const text = (): string => (existsSync(join(folder, 'autosermon-text.txt')) ? readFileSync(join(folder, 'autosermon-text.txt'), 'utf8') : '')

    await invoke(h.page, 'program:show', { type: 'message', text: 'Before it is on' })
    await h.page.waitForTimeout(600)
    expect(existsSync(folder), 'nothing is written while the switch is off').toBe(false)

    await flip(h.page, 'ProPresenter')
    await invoke(h.page, 'program:show', { type: 'message', text: 'Welcome in' })
    await expect.poll(text, { timeout: 10_000 }).toContain('Welcome in')
    await expect(h.page.getByText('watched', { exact: true })).toBeVisible()

    await flip(h.page, 'ProPresenter')
    await invoke(h.page, 'program:show', { type: 'message', text: 'After it is off' })
    await h.page.waitForTimeout(800)
    expect(text(), 'the files keep what was last written').toContain('Welcome in')
    await invoke(h.page, 'program:setLive', false)
  })

  test('Open does not appear until a folder is chosen, and then opens that folder', async () => {
    const folder = join(scratch, 'to-reveal')
    mkdirSync(folder)
    await standard()
    await invoke(h.page, 'settings:patch', { integrations: { proPresenter: true, proPresenterFolder: '' } })
    await recordShell(h)
    await openPage(h, 'version')
    await openPage(h, 'integrations', 'Services')
    await expect(button(h.page, 'Open')).toHaveCount(0)

    await invoke(h.page, 'settings:patch', { integrations: { proPresenterFolder: folder } })
    await button(h.page, 'Open').click()

    await expect.poll(async () => (await shellCalls(h)).paths.map(normalize)).toEqual([normalize(folder)])
  })
})

/* ------------------------------------------------------ import: workspace */

let workspace = ''

/** Opens the import tab on a workspace, the way coming back to it does. */
async function openImport(path: string): Promise<void> {
  await h.page.evaluate((p) => window.localStorage.setItem('autosermon.propresenter.workspace', p), path)
  await openPage(h, 'version')
  await openPage(h, 'integrations', 'ProPresenter import')
  await expect(h.page.getByText('ProPresenter workspace', { exact: true })).toBeVisible()
}

test.describe('ProPresenter import', () => {
  test.beforeEach(() => {
    workspace = writeWorkspace(mkdtempSync(join(scratch, 'ws-')))
  })

  test('Rescan reads the folder again, so a presentation added since is counted', async () => {
    await openImport(workspace)
    await expect(card(h.page, 'Libraries').getByText('4 presentations')).toBeVisible()
    await expect(h.page.getByText('5 presentations · 2 playlists, 4 items')).toBeVisible()

    copyFileSync(join(workspace, 'Libraries', 'Announcements', 'Welcome.pro'), join(workspace, 'Libraries', 'Announcements', 'Notices.pro'))
    await button(h.page, 'Rescan').click()

    await expect(card(h.page, 'Libraries').getByText('2 presentations')).toBeVisible()
    await expect(h.page.getByText('6 presentations · 2 playlists, 4 items')).toBeVisible()
  })

  test('Rescan says so when the folder has gone', async () => {
    await openImport(workspace)
    rmSync(workspace, { recursive: true, force: true })

    await button(h.page, 'Rescan').click()

    await expect(h.page.getByText('That folder is not there.')).toBeVisible()
    await expect(button(h.page, 'Import')).toHaveCount(0)
  })

  test('Libraries All and None tick every library or none, and the Import row follows', async () => {
    await openImport(workspace)
    const libraries = card(h.page, 'Libraries')
    await expect(libraries.getByText('2 of 3', { exact: true })).toBeVisible()
    await expect(libraries.getByRole('button', { name: 'None', exact: true })).toBeEnabled()

    await libraries.getByRole('button', { name: 'None', exact: true }).click()

    await expect(libraries.getByText('0 of 3', { exact: true })).toBeVisible()
    await expect(h.page.getByRole('switch', { name: 'Import Songs' })).toHaveAttribute('aria-checked', 'false')
    await expect(h.page.getByRole('switch', { name: 'Import Announcements' })).toHaveAttribute('aria-checked', 'false')
    await expect(libraries.getByRole('button', { name: 'None', exact: true })).toBeDisabled()
    await expect(h.page.getByText('2 playlists, 4 items', { exact: true })).toBeVisible()
    await expect(h.page.getByText('Playlists are skipped without a library')).toBeVisible()

    await libraries.getByRole('button', { name: 'All', exact: true }).click()

    await expect(libraries.getByText('3 of 3', { exact: true })).toBeVisible()
    await expect(h.page.getByRole('switch', { name: 'Import Songs' })).toHaveAttribute('aria-checked', 'true')
    await expect(h.page.getByRole('switch', { name: 'Import Announcements' })).toHaveAttribute('aria-checked', 'true')
    await expect(libraries.getByRole('button', { name: 'All', exact: true })).toBeDisabled()
    await expect(h.page.getByText('5 presentations · 2 playlists, 4 items')).toBeVisible()
  })

  test('Media All and None tick every folder with media in it, and the Import row adds the files', async () => {
    await openImport(workspace)
    const media = card(h.page, 'Media')
    await expect(media.getByText('0 of 1', { exact: true })).toBeVisible()
    await expect(media.getByRole('button', { name: 'None', exact: true })).toBeDisabled()

    await media.getByRole('button', { name: 'All', exact: true }).click()

    await expect(media.getByText('1 of 1', { exact: true })).toBeVisible()
    await expect(h.page.getByRole('switch', { name: 'Copy Backgrounds' })).toHaveAttribute('aria-checked', 'true')
    await expect(h.page.getByRole('switch', { name: 'Copy Import' }), 'a folder with nothing to copy stays off').toHaveAttribute('aria-checked', 'false')
    await expect(h.page.getByText(/5 presentations · 1 media file, .* · 2 playlists, 4 items/)).toBeVisible()
    await expect(media.getByRole('button', { name: 'All', exact: true })).toBeDisabled()

    await media.getByRole('button', { name: 'None', exact: true }).click()

    await expect(media.getByText('0 of 1', { exact: true })).toBeVisible()
    await expect(h.page.getByRole('switch', { name: 'Copy Backgrounds' })).toHaveAttribute('aria-checked', 'false')
    await expect(h.page.getByText('5 presentations · 2 playlists, 4 items')).toBeVisible()
  })

  test('Playlists All and None take the playlists in or out of the import', async () => {
    await openImport(workspace)
    const playlists = card(h.page, 'Playlists')
    await expect(playlists.getByText('2 of 2', { exact: true })).toBeVisible()

    await playlists.getByRole('button', { name: 'None', exact: true }).click()

    await expect(playlists.getByText('0 of 2', { exact: true })).toBeVisible()
    await expect(h.page.getByText('5 presentations', { exact: true })).toBeVisible()
    await expect(playlists.getByRole('button', { name: 'None', exact: true })).toBeDisabled()

    await playlists.getByRole('button', { name: 'All', exact: true }).click()

    await expect(playlists.getByText('2 of 2', { exact: true })).toBeVisible()
    await expect(h.page.getByText('5 presentations · 2 playlists, 4 items')).toBeVisible()
  })

  test('Import with nothing ticked is not offered', async () => {
    await openImport(workspace)
    await card(h.page, 'Libraries').getByRole('button', { name: 'None', exact: true }).click()
    await card(h.page, 'Playlists').getByRole('button', { name: 'None', exact: true }).click()

    await expect(h.page.getByText('Nothing chosen', { exact: true })).toBeVisible()
    await expect(button(h.page, 'Import')).toBeDisabled()

    await card(h.page, 'Libraries').getByRole('button', { name: 'All', exact: true }).click()
    await expect(button(h.page, 'Import')).toBeEnabled()
  })

  test('Import brings in only what is ticked', async () => {
    await openImport(workspace)
    // Songs off: only the Announcements library is brought in, with no playlists.
    await h.page.getByRole('switch', { name: 'Import Songs' }).click()
    await card(h.page, 'Playlists').getByRole('button', { name: 'None', exact: true }).click()
    await expect(card(h.page, 'Import').getByText('1 presentation', { exact: true })).toBeVisible()

    await button(h.page, 'Import').click()

    await expect(h.page.getByText(/^Finished in /)).toBeVisible({ timeout: 15_000 })
    const items = (await invoke<{ items: Array<{ name: string; tags: string[] }> }>(h.page, 'library:snapshot')).items.filter((i) =>
      i.tags.some((t) => t.startsWith('propresenter:'))
    )
    expect(items.map((i) => i.name)).toEqual(['Welcome'])
  })
})

