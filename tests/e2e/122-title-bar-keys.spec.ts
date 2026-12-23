/**
 * The title bar's menus, driven from the keyboard and the mouse.
 *
 * The bar replaces the system menu on Windows and Linux (TitleBar.tsx), so
 * what a system menu does by itself it does in code: Alt and a letter opens a
 * menu, arrows move, Enter and Space choose, Escape backs out, and a click
 * elsewhere closes. 100 proves the bar draws and a click chooses; these
 * prove the rest, and that it keeps its keys while an editor is open (the
 * editors read the keyboard at the window as well, and the bar's listener had
 * fallen behind theirs).
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import type { ProgramState, ServiceItem } from '../../src/shared/types'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { blurFocus } from './keys'

test.skip(process.platform === 'darwin', 'A Mac keeps its menus at the top of the screen.')
test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

let h: Harness

const plain: ServiceItem = {
  id: makeId(),
  kind: 'presentation',
  name: 'Title Bar Keys Deck',
  color: '#3a7bd5',
  slides: [textSlide('First point'), textSlide('Second point')],
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
}

const bar = () => h.page.getByRole('menubar', { name: 'Application menu' })
const menuButton = (name: string) => bar().getByRole('menuitem', { name, exact: true })
const dropdown = (name: string) => h.page.getByRole('menu', { name, exact: true })
/** The entry a menu has highlighted (the arrows and the hover move it). */
const highlighted = (menu: string) => dropdown(menu).locator('[class*="menuItemActive"]').first()
const press = (key: string): Promise<void> => h.page.keyboard.press(key)
const live = async (): Promise<boolean> => (await invoke<ProgramState>(h.page, 'program:state')).live
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'library:saveItem', plain)
})

test.afterAll(async () => {
  await h?.close()
})

test.beforeEach(async () => {
  await store('closeOverlays')
  await blurFocus(h.page)
})

test.afterEach(async () => {
  // A menu left open by a failed test would take the next one's keys.
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await store('closeStageEditor')
  await store('closeOverlays')
})

test('a menu button opens its menu and closes it again, and hovering across the bar changes menus', async () => {
  await menuButton('File').click()
  await expect(dropdown('File')).toBeVisible()
  await menuButton('File').click()
  await expect(dropdown('File')).toBeHidden()

  await menuButton('File').click()
  await expect(dropdown('File')).toBeVisible()
  await menuButton('Edit').hover()
  await expect(dropdown('Edit')).toBeVisible()
  await expect(dropdown('File')).toBeHidden()
  await menuButton('Output').hover()
  await expect(dropdown('Output')).toBeVisible()
  await expect(dropdown('Edit')).toBeHidden()
  await menuButton('Output').click()
  await expect(dropdown('Output')).toBeHidden()
  // With none open, passing over a button opens nothing.
  await menuButton('Help').hover()
  await expect(dropdown('Help')).toBeHidden()
})

test('a click outside the menu, or the window losing the focus, closes it', async () => {
  await menuButton('View').click()
  await expect(dropdown('View')).toBeVisible()
  // The empty end of the bar: outside the menu and its buttons.
  const box = await bar().boundingBox()
  await h.page.mouse.click((box?.x ?? 0) + (box?.width ?? 1200) / 2, 16)
  await expect(dropdown('View')).toBeHidden()

  await menuButton('View').click()
  await expect(dropdown('View')).toBeVisible()
  /*
   * The window's own blur event is what the page hears when the operator goes to
   * another program. Whether the system hands the focus to another window on
   * request is up to the system (a test run in the background never has it to
   * lose), so the event is sent, not provoked.
   */
  await h.page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(dropdown('View')).toBeHidden()
})

test('Alt with F, E, V, O or H opens that menu, and only that one', async () => {
  const names: Record<string, string> = { f: 'File', e: 'Edit', v: 'View', o: 'Output', h: 'Help' }
  for (const [letter, name] of Object.entries(names)) {
    await press(`Alt+${letter}`)
    await expect(dropdown(name), `Alt+${letter}`).toBeVisible()
    for (const other of Object.values(names).filter((n) => n !== name)) await expect(dropdown(other)).toBeHidden()
    await press('Escape')
    await expect(dropdown(name)).toBeHidden()
  }
  // A letter with no menu behind it, and a menu's letter without Alt, open nothing.
  await press('Alt+q')
  await press('f')
  await expect(h.page.getByRole('menu')).toHaveCount(0)
})

test('the arrows go across the bar and down a menu, and wrap', async () => {
  await press('Alt+f')
  await expect(highlighted('File')).toContainText('New Playlist')
  await press('ArrowDown')
  await expect(highlighted('File')).toContainText('New Presentation')
  await press('ArrowUp')
  await expect(highlighted('File')).toContainText('New Playlist')
  await press('ArrowUp')
  await expect(highlighted('File'), 'Up from the first entry wraps to the last').toContainText('Exit')
  await press('ArrowDown')
  await expect(highlighted('File')).toContainText('New Playlist')

  await press('ArrowRight')
  await expect(dropdown('Edit')).toBeVisible()
  await expect(dropdown('File')).toBeHidden()
  await expect(highlighted('Edit')).toContainText('Undo')
  await press('ArrowLeft')
  await expect(dropdown('File')).toBeVisible()
  await press('ArrowLeft')
  await expect(dropdown('Help'), 'Left from the first menu wraps to the last').toBeVisible()
  await press('ArrowRight')
  await expect(dropdown('File'), 'Right from the last menu wraps to the first').toBeVisible()
})

test('Enter and Space choose the highlighted entry', async () => {
  await invoke(h.page, 'program:setLive', false)
  await expect.poll(live).toBe(false)

  await press('Alt+o')
  await expect(highlighted('Output')).toContainText('Audience On')
  await press('Enter')
  await expect(dropdown('Output')).toBeHidden()
  await expect.poll(live, { message: 'Enter chose nothing' }).toBe(true)

  await press('Alt+o')
  await press('ArrowDown')
  await expect(highlighted('Output')).toContainText('Audience Off')
  await press(' ')
  await expect(dropdown('Output')).toBeHidden()
  await expect.poll(live, { message: 'Space chose nothing' }).toBe(false)
})

interface Looks {
  looks: Array<{ id: string; name: string }>
  liveLookId: string
}
const savedLooks = (): Promise<Looks> => invoke<Looks>(h.page, 'program:looks')

test('Right opens a submenu and Left closes it; Escape closes the submenu, then the menu', async () => {
  const { looks } = await savedLooks()
  await press('Alt+o')
  for (let i = 0; i < 5; i += 1) await press('ArrowDown')
  await expect(highlighted('Output')).toContainText('Looks')
  await press('ArrowRight')
  await expect(dropdown('Looks')).toBeVisible()
  await expect(highlighted('Looks')).toContainText(looks[0]!.name)
  await press('ArrowLeft')
  await expect(dropdown('Looks')).toBeHidden()
  await expect(dropdown('Output'), 'Left from a submenu closed the menu too').toBeVisible()

  await press('ArrowRight')
  await expect(dropdown('Looks')).toBeVisible()
  await press('Escape')
  await expect(dropdown('Looks')).toBeHidden()
  await expect(dropdown('Output')).toBeVisible()
  await press('Escape')
  await expect(dropdown('Output')).toBeHidden()
})

test('a submenu opens on hover, and a look chosen from it is the one the screens are in', async () => {
  const chosen = (): Promise<string> => savedLooks().then((l) => l.liveLookId)
  const first = await chosen()
  const second = await invoke<{ id: string; name: string }>(h.page, 'program:newLook', '122 Another look')
  await invoke(h.page, 'program:applyLook', first)

  await menuButton('Output').click()
  await dropdown('Output').getByRole('menuitem', { name: /^Looks/ }).hover()
  const entry = dropdown('Looks').getByRole('menuitemradio', { name: second.name })
  await expect(entry).toHaveAttribute('aria-checked', 'false')
  await entry.click()
  await expect(dropdown('Output')).toBeHidden()
  await expect.poll(chosen, { message: 'a look in the menu chose nothing' }).toBe(second.id)

  await menuButton('Output').click()
  await dropdown('Output').getByRole('menuitem', { name: /^Looks/ }).hover()
  await expect(entry).toHaveAttribute('aria-checked', 'true')
  await press('Escape')
  await press('Escape')
  await expect(dropdown('Output')).toBeHidden()

  await invoke(h.page, 'program:applyLook', first)
  await invoke(h.page, 'program:removeLook', second.id)
})

test('a Ctrl chord pressed with a menu open closes it and is still that chord', async () => {
  await press('Alt+f')
  await expect(dropdown('File')).toBeVisible()
  await press('ControlOrMeta+k')
  await expect(dropdown('File')).toBeHidden()
  await expect.poll(() => storeState<boolean>(h.page, 'searchOpen'), { message: 'Ctrl+K opened no search' }).toBe(true)
})

test.describe('while an editor is open', () => {
  test('the slide editor does not take the open menu’s keys, and Alt+H is Help, not the hand tool', async () => {
    await goTo(h.page, 'service')
    await store('setOverlay', { editorOpen: true, editorItemId: plain.id })
    await expect(h.page.getByText('Slide editor').first()).toBeVisible({ timeout: 10_000 })
    const hand = h.page.locator('[title="Hand tool (H)"]')
    await expect(hand).toHaveAttribute('aria-pressed', 'false')

    await press('Alt+f')
    await expect(highlighted('File')).toContainText('New Playlist')
    await press('ArrowDown')
    await expect(highlighted('File'), 'the arrow went to the editor').toContainText('New Presentation')
    await press('ArrowRight')
    await expect(dropdown('Edit'), 'the arrow went to the editor').toBeVisible()
    await press('Escape')
    await expect(dropdown('Edit')).toBeHidden()
    expect(await storeState<boolean>(h.page, 'editorOpen'), 'Escape closed the editor behind the menu').toBe(true)

    // The bar's letter, not the editor's: Alt+H opens Help and leaves the hand tool alone.
    await press('Alt+h')
    await expect(dropdown('Help')).toBeVisible()
    await expect(hand, 'Alt+H switched the hand tool on').toHaveAttribute('aria-pressed', 'false')
    await press('Escape')
    await expect(dropdown('Help')).toBeHidden()

    // With no menu open the editor has its keys back: H is the hand tool, Escape leaves.
    await press('h')
    await expect(hand).toHaveAttribute('aria-pressed', 'true')
    await press('Escape')
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(false)
  })

  test('the theme editor, on a scripture theme, does not take them either', async () => {
    await store('openThemeEditor', 'layout-scripture')
    const editor = h.page.locator('[data-screen-label="Slide editor"]')
    await expect(editor).toBeVisible({ timeout: 10_000 })

    await press('Alt+o')
    await expect(dropdown('Output')).toBeVisible()
    await press('ArrowDown')
    await expect(highlighted('Output')).toContainText('Audience Off')
    await press('Escape')
    await expect(dropdown('Output')).toBeHidden()
    await expect(editor, 'Escape closed the theme editor behind the menu').toBeVisible()
    await press('Escape')
    await expect(editor).toBeHidden()
  })

  test('the stage layout editor does not take them either', async () => {
    const id = 'spec122-stage'
    await invoke(h.page, 'library:saveStageLayout', {
      id,
      name: 'Spec 122 Stage',
      background: '#000000',
      objects: [{ id: 's1', kind: 'text', text: 's1', rect: { x: 100, y: 100, w: 300, h: 150 }, style: {}, visible: true }],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await expect
      .poll(() => storeState<Array<{ id: string }>>(h.page, 'stageLayouts').then((l) => l.some((x) => x.id === id)))
      .toBe(true)
    await store('openStageEditor', id)
    const editor = h.page.locator('[data-stage-editor]')
    await expect(editor).toBeVisible({ timeout: 10_000 })

    await press('Alt+e')
    await expect(highlighted('Edit')).toContainText('Undo')
    await press('ArrowDown')
    await expect(highlighted('Edit'), 'the arrow went to the editor').toContainText('Redo')
    await press('Escape')
    await expect(dropdown('Edit')).toBeHidden()
    await expect(editor, 'Escape closed the stage editor behind the menu').toBeVisible()
  })
})
