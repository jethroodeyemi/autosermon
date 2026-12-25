/**
 * Built-ins a church can remove, and menus that say what they cannot do.
 *
 * Asked from the desk (7 Oct): the themes that come with the app could be
 * neither renamed nor deleted, so a church could not set it up as it likes;
 * and some layers "could not be renamed or deleted" in every editor. Those
 * were a theme's Text box and locked layers, whose Rename and Delete were
 * off but looked like every other entry: a disabled menu entry was drawn as
 * an enabled one. Now built-ins go like anything else and stay gone after a
 * restart, and a disabled entry is greyed and says why on hover.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { doneButton } from './saving'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { defaultLayouts } from '../../src/shared/defaults'

const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-149-'))
let h: Harness

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const snap = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const menuItem = (name: string | RegExp): Locator => h.page.getByRole('menuitem', { name })

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData })
})

test.afterAll(async () => {
  await h?.close()
})

test('a built-in theme, scripture theme and stage layout can be deleted, and stay deleted after a restart', async () => {
  const before = await snap()
  const theme = before.themes.find((t) => t.system && !t.categoryId)!
  // A shipped scripture theme (known by its id, in the Scripture category), not the only one.
  const shipped = defaultLayouts().map((l) => l.id)
  const scripture = before.themes.filter((t) => t.categoryId === 'category-scripture')
  const look = scripture.find((t) => shipped.includes(t.id) && t.system)!
  expect(scripture.length).toBeGreaterThan(1)
  const stage = before.stageLayouts.find((l) => l.system)!

  // Through Settings › Themes, as an operator does.
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setSettingsPage('themes', 'Slides'))
  await h.page.locator(`[data-theme-card="${theme.id}"]`).click({ button: 'right' })
  await expect(menuItem('Delete')).toBeEnabled()
  await menuItem('Delete').click()
  await h.page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click()
  await expect.poll(async () => (await snap()).themes.some((t) => t.id === theme.id)).toBe(false)

  await invoke(h.page, 'library:deleteTheme', look.id)
  await invoke(h.page, 'library:deleteStageLayout', stage.id)
  await h.page.waitForTimeout(800)

  // A launch adds back any built-in that is missing; not these.
  await h.app.close()
  h = await launch({ userData })
  const after = await snap()
  expect(after.themes.some((t) => t.id === theme.id), 'the deleted built-in theme came back').toBe(false)
  expect(after.themes.some((t) => t.id === look.id), 'the deleted scripture theme came back').toBe(false)
  expect(after.stageLayouts.some((l) => l.id === stage.id), 'the deleted stage layout came back').toBe(false)
  // The others are all still there.
  expect(after.themes.length).toBe(before.themes.length - 2)
})

test('a built-in theme can be renamed', async () => {
  const theme = (await snap()).themes.find((t) => t.system)!
  await invoke(h.page, 'library:saveTheme', { ...theme, name: 'Our Sunday look' })
  const saved = (await snap()).themes.find((t) => t.id === theme.id)!
  expect(saved.name).toBe('Our Sunday look')
  expect(saved.system, 'renaming made it the church’s own copy').toBe(true)
})

test('a theme’s Text box takes Rename and Delete; a locked layer shows Delete greyed, and says why', async () => {
  const theme = (await snap()).themes.find((t) => t.system)!
  await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().openThemeEditor(id), theme.id)
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(editor).toBeVisible()

  const row = editor.locator('[data-editor-layer]').filter({ hasText: /^.*Text$/ }).first()
  await row.click({ button: 'right' })
  const rename = menuItem('Rename')
  await expect(rename).toBeEnabled()
  await expect(menuItem(/^Delete/)).toBeEnabled()
  await h.page.keyboard.press('Escape')

  // A locked layer: Delete off, and why.
  await doneButton(editor).click()
  const now = Date.now()
  const item = await invoke<{ id: string }>(h.page, 'library:saveItem', {
    id: 'e149-item',
    kind: 'presentation',
    name: 'e149 Locked',
    color: '#888888',
    slides: [
      {
        id: 'e149-s',
        kind: 'text',
        background: { type: 'none', value: '' },
        transition: { kind: 'none', duration: 0 },
        layers: [
          { id: 'e149-shape', kind: 'shape', name: 'Bar', rect: { x: 0, y: 0, w: 400, h: 100 }, rotation: 0, opacity: 1, visible: true, locked: true, shape: 'rectangle', fill: '#ff0000', stroke: null, radius: 0 }
        ]
      }
    ],
    tags: [],
    arrangement: null,
    folderId: null,
    themeId: null,
    createdAt: now,
    updatedAt: now
  })
  await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().openEditor(id, 0), item.id)
  await expect(editor).toBeVisible()
  await editor.locator('[data-editor-layer]').filter({ hasText: 'Bar' }).click({ button: 'right' })
  await expect(menuItem(/^Delete/)).toBeDisabled()
  await expect(menuItem(/^Delete/)).toHaveAttribute('title', 'Unlock it first')
  // Rename is fine on a locked layer.
  await expect(menuItem('Rename')).toBeEnabled()
  await h.page.keyboard.press('Escape')
})

test('a theme’s main text box renamed, hidden and locked is saved so, and so is one deleted', async () => {
  const theme = (await snap()).themes.find((t) => t.system && (t.textSlots?.length ?? 0) > 0)!
  const saved = async () => (await snap()).themes.find((t) => t.id === theme.id)!
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  const box = editor.locator(`[data-editor-layer="theme:${theme.id}:text"]`)
  const open = async (): Promise<void> => {
    await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().openThemeEditor(id), theme.id)
    await expect(editor).toBeVisible()
  }
  await open()
  await box.click({ button: 'right' })
  await menuItem('Rename').click()
  const dialog = h.page.getByRole('dialog', { name: 'Rename layer' })
  await dialog.getByLabel('Layer name').fill('Lyrics')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await box.click({ button: 'right' })
  await menuItem('Hide').click()
  await box.click({ button: 'right' })
  await menuItem('Lock').click()
  await box.click({ button: 'right' })
  await expect(menuItem(/^Delete/)).toBeDisabled()
  await h.page.keyboard.press('Escape')
  await doneButton(editor).click()
  await expect.poll(saved).toMatchObject({ textName: 'Lyrics', textHidden: true, textLocked: true })

  // Opened again as it was left, then deleted: the theme's other boxes stay.
  await open()
  await expect(box).toContainText('Lyrics')
  await box.getByRole('button', { name: 'Show Lyrics', exact: true }).click()
  await box.getByRole('button', { name: 'Unlock Lyrics', exact: true }).click()
  await box.click({ button: 'right' })
  await menuItem(/^Delete/).click()
  await expect(box).toHaveCount(0)
  await doneButton(editor).click()
  await expect.poll(saved).toMatchObject({ textRemoved: true })
  expect((await saved()).textSlots?.length).toBe(theme.textSlots!.length)
  await open()
  await expect(editor.locator('[data-editor-layer]').first()).toBeVisible()
  await expect(box).toHaveCount(0)
  // A new text box takes the main one's place.
  await editor.locator('button[title="Text box"]').click()
  await expect(box).toContainText('Text')
  await doneButton(editor).click()
  await expect.poll(async () => (await saved()).textRemoved ?? false).toBe(false)
})
