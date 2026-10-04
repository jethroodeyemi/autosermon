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
import type { DisplayLayout, ProgramState } from '../../src/shared/types'

let h: Harness
let userData = ''

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const layouts = async (): Promise<DisplayLayout[]> =>
  (await invoke<{ layouts: DisplayLayout[] }>(h.page, 'library:snapshot')).layouts
/** A field of the inspector by its title; the colour swatch beside a hex field shares the title. */
const field = (title: string): Locator => editor().locator(`input:not([type="color"])[title="${title}"], input[aria-label="${title}"]`).first()
const seg = (name: string): Locator => editor().getByRole('tab', { name, exact: true })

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

test('a font size is kept as it is typed, clamped when the field is left, and saved', async () => {
  await openEditor()
  await seg('Custom').click()
  const size = field('Font size in pixels')
  // "50" passes through "5", which is under the smallest size: the field must not rewrite it to 8 mid-word.
  await size.fill('')
  await size.pressSequentially('50')
  await expect(size).toHaveValue('50')
  await size.press('Enter')
  await expect(size).toHaveValue('50')

  // Too big or too small is brought into range on leaving; nothing at all keeps what was there.
  await size.fill('9999')
  await size.press('Enter')
  await expect(size).toHaveValue('400')
  await size.fill('2')
  await size.press('Enter')
  await expect(size).toHaveValue('8')
  await size.fill('')
  await size.press('Enter')
  await expect(size).toHaveValue('8')

  await size.fill('')
  await size.pressSequentially('64')
  await size.press('Enter')
  await h.page.keyboard.press('Control+s')
  await expect.poll(async () => (await layouts()).some((l) => l.regions.some((r) => r.style.fontSize === 64))).toBe(true)
  await leaveEditor()
})

test('the gradient colours take a whole hex colour and nothing else', async () => {
  await openEditor()
  await seg('Gradient').click()
  const accent = field('Accent color')
  const depth = field('Depth color')

  // Letters that are not a colour never reach the theme, and the last good colour comes back.
  const before = await accent.inputValue()
  await accent.fill('zz')
  await depth.click()
  await expect(accent).toHaveValue(before)
  await accent.fill('#12')
  await depth.click()
  await expect(accent).toHaveValue(before)

  // A whole colour is applied as it is completed.
  await accent.fill('#ff0000')
  await depth.fill('0000ff')
  await depth.press('Enter')
  await h.page.keyboard.press('Control+s')
  await expect
    .poll(async () => (await layouts()).some((l) => l.background.value.includes('#ff0000') && l.background.value.includes('#0000ff')))
    .toBe(true)
  expect((await layouts()).some((l) => /zz/.test(l.background.value))).toBe(false)
  await leaveEditor()
})
