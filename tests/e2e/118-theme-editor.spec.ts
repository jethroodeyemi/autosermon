/**
 * The scripture and AI notes theme editor, and Settings → Themes.
 *
 * Driven the way an operator does it: keys, menus, the rail, the dialogs and
 * the settings page, with the program state and the library read back after.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { ProgramState } from '../../src/shared/types'

let h: Harness
let userData = ''

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

const editor = (): Locator => h.page.locator('[data-screen-label="Output theme editor"]')
const rail = (): Locator => editor().getByRole('complementary', { name: 'Themes' })

async function openEditor(): Promise<void> {
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: { layoutOpen: boolean }) => void } } }).__STORE__
    S.getState().setOverlay({ layoutOpen: true })
  })
  await expect(editor()).toBeVisible()
}

/** Leaves the editor with nothing kept, whatever state it is in. */
async function leaveEditor(): Promise<void> {
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: { layoutOpen: boolean }) => void } } }).__STORE__
    S.getState().setOverlay({ layoutOpen: false })
  })
  await expect(editor()).toHaveCount(0)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-118-'))
  h = await launch({ userData })
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:blackout', false).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
})

test('with a menu or a dialog open, the theme editor keeps the app’s keys from the live deck', async () => {
  await openEditor()
  // A menu: the right-click one on a theme in the rail.
  await rail().getByRole('button').nth(1).click({ button: 'right' })
  await expect(h.page.getByRole('menu')).toBeVisible()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout, 'Shift+B blacked the room out from behind the menu').toBe(false)
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('menu')).toHaveCount(0)
  await expect(editor()).toBeVisible()

  // A dialog: a nudge makes a change, then Cancel asks whether to discard it.
  await h.page.keyboard.press('ArrowRight')
  await expect(editor().getByText('Unsaved', { exact: true })).toBeVisible()
  await editor().getByRole('button', { name: 'Cancel' }).click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout, 'Shift+B blacked the room out from behind the dialog').toBe(false)
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await expect(editor()).toBeVisible()
  await leaveEditor()
})
