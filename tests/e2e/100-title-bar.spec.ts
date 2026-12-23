/**
 * The window's own title bar on Windows and Linux.
 *
 * One dark row with File, Edit, View, Output and Help in the app's design, in
 * place of the system's white title strip and its menu strip. The menus are
 * the application menu itself: an entry does what the system menu's did, a
 * tick shows as it is now, and Edit's entries act on the field being typed
 * in, because the row never takes focus.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { ProgramState } from '../../src/shared/types'

test.skip(process.platform === 'darwin', 'A Mac keeps its menus at the top of the screen.')
test.describe.configure({ mode: 'serial' })

let h: Harness
const SHOTS = process.env.TITLE_BAR_SHOTS

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

const bar = () => h.page.getByRole('menubar', { name: 'Application menu' })
const menuButton = (name: string) => bar().getByRole('menuitem', { name, exact: true })
const dropdown = (name: string) => h.page.getByRole('menu', { name, exact: true })

test('one row with the menus, and no system menu strip', async () => {
  for (const name of ['File', 'Edit', 'View', 'Output', 'Help']) await expect(menuButton(name)).toBeVisible()
  const box = await bar().boundingBox()
  expect(box?.y).toBe(0)
  expect(box?.height).toBe(32)

  const native = await h.app.evaluate(({ BrowserWindow, Menu }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon') ?? BrowserWindow.getAllWindows()[0]
    return { strip: win.isMenuBarVisible(), menu: Menu.getApplicationMenu() !== null }
  })
  expect(native.strip, 'the system menu strip is still showing').toBe(false)
  expect(native.menu, 'the application menu is gone, and its shortcuts with it').toBe(true)
  if (SHOTS) await h.page.screenshot({ path: `${SHOTS}/title-bar.png`, clip: { x: 0, y: 0, width: 1440, height: 90 } })
})

test('an entry does what the system menu did, and its tick shows as it is now', async () => {
  await invoke(h.page, 'program:setLive', false)
  const live = async (): Promise<boolean> => (await invoke<ProgramState>(h.page, 'program:state')).live
  await menuButton('Output').click()
  const output = dropdown('Output')
  await expect(output).toBeVisible()
  if (SHOTS) await h.page.screenshot({ path: `${SHOTS}/title-bar-output.png`, clip: { x: 0, y: 0, width: 700, height: 420 } })
  await expect(output.getByRole('menuitem', { name: /Clear Output/ })).toContainText('Ctrl+Shift+X')
  await expect(output.getByText('Blackout'), 'Audience Off is the one entry for it').toHaveCount(0)

  await output.getByRole('menuitem', { name: /^Audience On/ }).click()
  await expect(output).toBeHidden()
  await expect.poll(live).toBe(true)
  await menuButton('Output').click()
  await output.getByRole('menuitem', { name: /^Audience Off/ }).click()
  await expect.poll(live).toBe(false)

  // The tick is on the look the screens are in.
  const { looks, liveLookId } = await invoke<{ looks: Array<{ id: string; name: string }>; liveLookId: string }>(h.page, 'program:looks')
  await menuButton('Output').click()
  await output.getByRole('menuitem', { name: /^Looks/ }).hover()
  await expect(dropdown('Looks').getByRole('menuitemradio', { name: looks.find((l) => l.id === liveLookId)!.name })).toHaveAttribute('aria-checked', 'true')
  await h.page.keyboard.press('Escape')
  await h.page.keyboard.press('Escape')
  await expect(output).toBeHidden()
})

test('Alt and a menu’s letter opens it; arrows move across; Escape closes', async () => {
  await h.page.keyboard.press('Alt+h')
  await expect(dropdown('Help')).toBeVisible()
  await h.page.keyboard.press('ArrowLeft')
  await expect(dropdown('Output')).toBeVisible()
  await h.page.keyboard.press('Escape')
  await expect(dropdown('Output')).toBeHidden()
})

test('Edit → Paste lands in the field being typed in', async () => {
  const field = h.page.getByPlaceholder(/Filter slides|Search/).first()
  await h.app.evaluate(({ clipboard }) => clipboard.writeText('pasted from the menu'))
  await field.click()
  await field.fill('')
  await menuButton('Edit').click()
  await dropdown('Edit').getByRole('menuitem', { name: /^Paste/ }).click()
  await expect(field).toHaveValue('pasted from the menu')
})

test('a layer that fills the window starts below the row, which stays in view', async () => {
  // The theme editor, over everything: a scripture theme is edited in it like any other.
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { openThemeEditor: (id: string) => void } } }).__STORE__
      .getState()
      .openThemeEditor('layout-scripture')
  )
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(editor).toBeVisible()
  expect((await editor.boundingBox())?.y).toBeGreaterThanOrEqual(32)
  await expect(menuButton('File')).toBeVisible()
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays()
  )
})
