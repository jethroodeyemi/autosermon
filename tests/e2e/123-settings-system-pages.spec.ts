/**
 * Settings pages for the machine itself: folders, account, permissions,
 * recovery, features, version, recorder, integrations.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the setting main holds,
 * a file on disk, what the OS was asked, what the shell was asked to open.
 * The shared row helpers are in settings-kit.ts.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { launch, invoke, type Harness } from './helpers'
import {
  button,
  dialogAsked,
  openPage,
  recordShell,
  setAccount,
  setting,
  shellCalls,
  stubOpenDialog,
  switchRow
} from './settings-kit'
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

  test('Integrations → Services: ProPresenter output folder → Browse asks for a folder, and what is shown is then written there', async () => {
    const folder = join(scratch, 'propresenter-out')
    mkdirSync(folder)
    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await openPage(h, 'integrations', 'Services')
    await switchRow(h.page, 'ProPresenter').click()
    await expect.poll(() => setting<boolean>(h, 'integrations.proPresenter')).toBe(true)

    await stubOpenDialog(h, [folder])
    await button(h.page, 'Browse').click()

    await expect.poll(() => setting<string>(h, 'integrations.proPresenterFolder')).toBe(folder)
    const asked = await dialogAsked(h)
    expect(asked?.properties).toEqual(['openDirectory'])
    expect(asked?.title).toBe('Choose a folder')

    // The folder it was given is one the integration can write into.
    await invoke(h.page, 'program:setDisplay', null)
    await invoke(h.page, 'program:setLive', true)
    await invoke(h.page, 'program:show', { type: 'message', text: 'Welcome in' })
    await expect
      .poll(() => (existsSync(join(folder, 'autosermon-text.txt')) ? readFileSync(join(folder, 'autosermon-text.txt'), 'utf8') : ''), { timeout: 10_000 })
      .toContain('Welcome in')
    await invoke(h.page, 'program:setLive', false)
  })

  test('Integrations → Services: Open reveals the chosen output folder', async () => {
    const folder = await setting<string>(h, 'integrations.proPresenterFolder')
    expect(folder).not.toBe('')
    await recordShell(h)
    await openPage(h, 'integrations', 'Services')

    await button(h.page, 'Open').click()

    await expect.poll(async () => (await shellCalls(h)).paths.map(normalize)).toEqual([normalize(folder)])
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
