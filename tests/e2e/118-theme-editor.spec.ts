/**
 * The scripture and AI notes theme editor, and Settings → Themes.
 *
 * Driven the way an operator does it: keys, menus, the rail, the dialogs and
 * the settings page, with the program state and the library read back after.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { DisplayLayout, Output, ProgramState, Verse } from '../../src/shared/types'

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

/**
 * Makes the main process refuse the given IPC keys, the way a full disk or a
 * locked file would, until called again with none.
 */
async function failing(keys: string[]): Promise<void> {
  await h.app.evaluate(({ ipcMain }, refused) => {
    const g = globalThis as unknown as { __faults?: { keys: Set<string> } }
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    if (!g.__faults) {
      const original = handlers.get('autosermon:invoke')
      if (!original) throw new Error('the IPC router is not installed')
      const faults = { keys: new Set<string>() }
      g.__faults = faults
      ipcMain.removeHandler('autosermon:invoke')
      ipcMain.handle('autosermon:invoke', (event, key, ...args) => {
        if (faults.keys.has(key as string)) throw new Error('Disk full')
        return original(event, key, ...args)
      })
    }
    g.__faults.keys = new Set(refused)
  }, keys)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-118-'))
  h = await launch({ userData })
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await failing([]).catch(() => undefined)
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
  await h.page.keyboard.press('ControlOrMeta+s')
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
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await layouts()).some((l) => l.background.value.includes('#ff0000') && l.background.value.includes('#0000ff')))
    .toBe(true)
  expect((await layouts()).some((l) => /zz/.test(l.background.value))).toBe(false)
  await leaveEditor()
})

/** Every theme button in the rail, in order. */
const themes = (): Locator => rail().locator('button[aria-pressed]')
const scriptureThemes = async (): Promise<DisplayLayout[]> => (await layouts()).filter((l) => l.target === 'scripture')

test('a theme picked in the rail asks first when the one open has unsaved changes', async () => {
  await openEditor()
  // A new theme to go to: the + beside the list copies the open one, and opens the copy.
  const count = await themes().count()
  const copied = await themes().and(h.page.locator('[aria-pressed="true"]')).getAttribute('title')
  await rail().locator('button[title="Duplicate theme"]').click()
  await expect(themes()).toHaveCount(count + 1)
  // The copy is the one open, not the first of the list.
  await expect(themes().and(h.page.locator('[aria-pressed="true"]'))).toHaveAttribute('title', `${copied} copy`)
  const openName = await themes().and(h.page.locator('[aria-pressed="true"]')).getAttribute('title')
  const other = themes().and(h.page.locator('[aria-pressed="false"]')).first()
  const otherName = await other.getAttribute('title')

  await h.page.keyboard.press('ArrowRight')
  await expect(editor().getByText('Unsaved', { exact: true })).toBeVisible()
  await other.click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
  await expect(h.page.getByRole('dialog')).toContainText('Discard changes?')
  // Cancel keeps the theme and the change.
  await h.page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await expect(editor().getByText('Unsaved', { exact: true })).toBeVisible()
  await expect(themes().and(h.page.locator('[aria-pressed="true"]'))).toHaveAttribute('title', openName ?? '')

  // Discard goes to the other theme, clean.
  await other.click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await expect(themes().and(h.page.locator('[aria-pressed="true"]'))).toHaveAttribute('title', otherName ?? '')
  await expect(editor().getByText('Unsaved', { exact: true })).toHaveCount(0)

  // With nothing changed the switch is immediate.
  await rail().locator(`button[aria-pressed][title="${openName}"]`).click()
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await expect(themes().and(h.page.locator('[aria-pressed="true"]'))).toHaveAttribute('title', openName ?? '')
  await leaveEditor()
})

test('deleting a theme from the rail asks first, and Cancel keeps it', async () => {
  await openEditor()
  const before = (await scriptureThemes()).length
  expect(before).toBeGreaterThan(1)
  const target = themes().last()
  const name = (await target.getAttribute('title')) ?? ''

  await target.click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await expect(h.page.getByRole('dialog')).toContainText(`Delete “${name}”?`)
  await h.page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await h.page.waitForTimeout(300)
  expect((await scriptureThemes()).length).toBe(before)

  await target.click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => (await scriptureThemes()).length).toBe(before - 1)
  await expect(themes()).toHaveCount(before - 1)
  await leaveEditor()
})

test('a theme that cannot be copied, attached or deleted says so, and nothing changes', async () => {
  await openEditor()
  const out = (await invoke<Array<{ name: string; role?: string }>>(h.page, 'program:outputs')).find((o) => o.role !== 'stage')
  expect(out).toBeTruthy()
  const before = (await scriptureThemes()).length
  await expect(themes()).toHaveCount(before)

  await failing(['library:saveLayout'])
  await rail().locator('button[title="Duplicate theme"]').click()
  await expect(h.page.getByText(/Could not duplicate/).first()).toBeVisible()
  await failing([])
  expect((await scriptureThemes()).length).toBe(before)

  await failing(['program:updateOutput'])
  await themes().first().click({ button: 'right' })
  await h.page.getByRole('menuitemcheckbox', { name: out!.name, exact: true }).click()
  await expect(h.page.getByText(/Could not attach/).first()).toBeVisible()

  await failing(['library:deleteLayout'])
  await themes().last().click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(h.page.getByText(/Could not delete/).first()).toBeVisible()
  await failing([])
  expect((await scriptureThemes()).length).toBe(before)
  await leaveEditor()
})

/**
 * No field here sets tracking yet for scripture or AI notes (an owner
 * decision, not a bug), but the type carries it — an imported or
 * hand-edited layout can have it — and the renderer must size it against
 * the words, not against the untouched font size of the box around them.
 */
test('tracking on a scripture layout paints at the fitted size, not the box around it', async () => {
  const base = (await scriptureThemes())[0]!
  const theme: DisplayLayout = {
    ...base,
    id: '118t-tracking',
    name: '118t tracking',
    regions: base.regions.map((r) => (r.kind === 'scripture' ? { ...r, style: { ...r.style, letterSpacing: 0.3 } } : r))
  }
  await invoke(h.page, 'library:saveLayout', theme)
  // The enabled one: a fresh profile also carries a disabled "Main screen" output.
  const out = (await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.role !== 'stage' && o.enabled)!
  await invoke(h.page, 'program:updateOutput', out.id, { scriptureLayoutId: theme.id })
  await invoke(h.page, 'program:setDisplay', null)

  // By its own output id: more than one projection window can exist, and a
  // stale handle from an earlier test must never be mistaken for this one.
  const needle = `output=${encodeURIComponent(out.id)}`
  const win = await (async (): Promise<Page> => {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const found = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))
      if (found) {
        await found.waitForLoadState('domcontentloaded')
        return found
      }
      await h.page.waitForTimeout(200)
    }
    throw new Error('the audience window never opened')
  })()

  const verse: Verse = {
    ref: '118t 1:1',
    bookIndex: 0,
    book: '118t',
    chapter: 1,
    verse: 1,
    text: 'Tracktest words for the editor to size',
    translation: 'KJV'
  }
  await invoke(h.page, 'program:show', { type: 'scripture', verses: [verse], ref: '118t 1:1', translation: 'KJV' })
  await win.waitForFunction(
    () =>
      (document.querySelector('[data-program-content]')?.textContent ?? '').includes('Tracktest') &&
      Array.from(document.querySelectorAll('[data-fit]')).every((el) => (el as HTMLElement).dataset.fit === 'settled')
  )

  const ratio = async (): Promise<number> =>
    win.evaluate(() => {
      const el = Array.from(document.querySelectorAll('[data-fit="settled"] > div')).find((e) =>
        (e.textContent ?? '').includes('Tracktest')
      ) as HTMLElement | undefined
      const cs = el && getComputedStyle(el)
      const fontSize = cs ? parseFloat(cs.fontSize) : 0
      return fontSize ? (parseFloat(cs!.letterSpacing) || 0) / fontSize : NaN
    })
  await expect.poll(ratio, { timeout: 5_000 }).toBeGreaterThan(0.29)
  expect(await ratio()).toBeLessThan(0.31)

  await invoke(h.page, 'program:clear').catch(() => undefined)
  await invoke(h.page, 'program:updateOutput', out.id, { scriptureLayoutId: null }).catch(() => undefined)
  await invoke(h.page, 'library:deleteLayout', theme.id).catch(() => undefined)
})
