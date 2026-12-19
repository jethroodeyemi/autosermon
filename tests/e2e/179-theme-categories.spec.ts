/**
 * Theme categories, as ProPresenter files its themes.
 *
 * Asked from the desk (19 Dec): a church with dozens of themes found one only
 * in a long list under "My themes". Themes are now filed in categories the
 * church makes, renames and deletes in Settings › Themes, and every theme
 * menu lists the categories first and the themes in each beneath them: the
 * header's Theme menu, a presentation's Theme menu, the default theme for
 * new items. System and My themes stay; deleting any other category never
 * deletes a theme. The scripture and AI notes themes are themes like any
 * other, in categories of their own.
 *
 * Driven the way an operator does it: the chips and their right-click menu,
 * the dialogs, a theme card's Move to, the header's menu and the default's
 * field, then a restart on the same profile.
 */
import { expect, test, type Locator } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, menuEntry, pickTheme, storeState, themesIn, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Settings, Theme, ThemeCategory } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'

let h: Harness
let userData = ''

const P = '179'

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const categories = async (): Promise<ThemeCategory[]> => (await snapshot()).themeCategories
const categoryNamed = async (name: string): Promise<ThemeCategory | undefined> => (await categories()).find((c) => c.name === name)
const theme = async (id: string): Promise<Theme | undefined> => (await snapshot()).themes.find((t) => t.id === id)
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (name: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(([n, a]) => (window as unknown as Win).__STORE__.getState()[n as string]!(...(a as unknown[])), [name, args] as const)

const openThemesPage = (): Promise<unknown> => store('setSettingsPage', 'themes', 'Slides')

const chips = (): Locator => h.page.locator('[data-category-chip]')
const chip = (id: string): Locator => h.page.locator(`[data-category-chip="${id}"]`)
const card = (id: string): Locator => h.page.locator(`[data-theme-card="${id}"]`)
const dialog = (): Locator => h.page.getByRole('dialog')
const menu = (): Locator => h.page.getByRole('menu').first()

const userTheme = (key: string, over: Partial<Theme> = {}): Theme => ({
  id: `${P}-${key}`,
  name: `${P} ${key}`,
  system: false,
  active: true,
  background: { type: 'solid', value: '#223344' },
  textStyle: defaultTextStyle({ color: '#ffffff' }),
  layers: [],
  sampleText: 'Sample',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over
})

/** Names a category in the dialog a button or menu opened. */
async function nameIt(title: string, name: string, confirm: string): Promise<void> {
  await expect(dialog()).toContainText(title)
  await dialog().getByRole('textbox').fill(name)
  await dialog().getByRole('button', { name: confirm, exact: true }).click()
  await expect(dialog()).toHaveCount(0)
}

/** The categories the header's Theme menu lists, in order, with it left open. */
async function headerCategories(): Promise<string[]> {
  await h.page.locator('[data-themes-menu]').click()
  await menuEntry(h.page, 'Theme').hover()
  const sub = h.page.locator('[role="menu"][aria-label="Theme"]')
  await expect(sub).toBeVisible()
  const names = await sub.locator(':scope > div > button[role^="menuitem"]').allTextContents()
  return names.map((t) => t.replace(/[\s✓›]+$/, '').trim())
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-179-'))
  h = await launch({ userData })
  await openThemesPage()
})

test.afterAll(async () => {
  await h?.close()
})

test('the chips list every category with its count, and New category files the themes made in it', async () => {
  // As a new library has them: All, then System and My themes, then the scripture and AI notes themes.
  await expect(chips()).toHaveCount(5)
  expect(await chips().evaluateAll((els) => els.map((e) => e.getAttribute('data-category-chip')))).toEqual([
    'all',
    'category-system',
    'category-mine',
    'category-scripture',
    'category-notes'
  ])
  const all = (await snapshot()).themes
  await expect(chip('all')).toContainText(String(all.length))
  await expect(chip('category-scripture')).toContainText(String(all.filter((t) => t.categoryId === 'category-scripture').length))

  await h.page.locator('[data-new-category]').click()
  // A name is needed.
  await expect(dialog()).toContainText('New category')
  await dialog().getByRole('textbox').fill('   ')
  await expect(dialog().getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await nameIt('New category', `${P} Christmas`, 'Create')

  await expect.poll(async () => (await categoryNamed(`${P} Christmas`))?.system ?? null).toBeFalsy()
  const christmas = (await categoryNamed(`${P} Christmas`))!
  // The new category is the one on view, empty.
  await expect(chip(christmas.id)).toHaveAttribute('aria-pressed', 'true')
  await expect(chip(christmas.id)).toContainText('0')
  await expect(h.page.getByText('No themes in this category')).toBeVisible()

  // A theme made with it on view is filed in it.
  const before = new Set(all.map((t) => t.id))
  await h.page.getByRole('button', { name: /New theme$/ }).first().click()
  await expect.poll(async () => (await snapshot()).themes.length).toBe(before.size + 1)
  const made = (await snapshot()).themes.find((t) => !before.has(t.id))!
  expect(made.categoryId).toBe(christmas.id)
  await expect.poll(() => storeState<string>(h.page, 'editorThemeId')).toBe(made.id)
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__.getState().setOverlay({ editorOpen: false }))
  await invoke(h.page, 'library:saveTheme', { ...made, name: `${P} Carols`, updatedAt: Date.now() })
  await expect(chip(christmas.id)).toContainText('1')
  await expect(card(made.id)).toBeVisible()
})

test('a name already taken gets a number', async () => {
  await h.page.locator('[data-new-category]').click()
  await nameIt('New category', `${P} CHRISTMAS`, 'Create')
  await expect.poll(async () => (await categoryNamed(`${P} CHRISTMAS 2`))?.id ?? null).not.toBeNull()
  const second = (await categoryNamed(`${P} CHRISTMAS 2`))!
  await expect(chip(second.id)).toContainText(`${P} CHRISTMAS 2`)
  await invoke(h.page, 'library:deleteThemeCategory', second.id)
  await expect(chip(second.id)).toHaveCount(0)
})

test('Move to files a theme in another category, and New category… makes one with the theme in it', async () => {
  const christmas = (await categoryNamed(`${P} Christmas`))!
  await invoke(h.page, 'library:saveTheme', userTheme('a'))
  await chip('all').click()
  await expect(card(`${P}-a`)).toBeVisible()

  // Its menu ticks where it is filed now.
  await card(`${P}-a`).click({ button: 'right' })
  await menuEntry(h.page, 'Move to').hover()
  const moveTo = h.page.locator('[role="menu"][aria-label="Move to"]')
  await expect(moveTo.getByRole('menuitemcheckbox', { name: 'My themes' })).toHaveAttribute('aria-checked', 'true')
  await expect(moveTo.getByRole('menuitemcheckbox', { name: `${P} Christmas` })).toHaveAttribute('aria-checked', 'false')
  await moveTo.getByRole('menuitemcheckbox', { name: `${P} Christmas` }).click()
  await expect.poll(async () => (await theme(`${P}-a`))?.categoryId).toBe(christmas.id)
  await expect(chip(christmas.id)).toContainText('2')
  await expect(chip('category-mine')).toContainText('0')

  // A category made from the menu takes the theme with it.
  await card(`${P}-a`).click({ button: 'right' })
  await menuEntry(h.page, 'Move to').hover()
  await menuEntry(h.page, 'New category…', moveTo).click()
  await nameIt('New category', `${P} Easter`, 'Create')
  await expect.poll(async () => (await categoryNamed(`${P} Easter`))?.id ?? null).not.toBeNull()
  const easter = (await categoryNamed(`${P} Easter`))!
  await expect.poll(async () => (await theme(`${P}-a`))?.categoryId).toBe(easter.id)
  await expect(chip(easter.id)).toContainText('1')

  // One that ships moves like any other, and back to System.
  const shipped = (await snapshot()).themes.find((t) => t.system && !t.categoryId)!
  await card(shipped.id).click({ button: 'right' })
  await menuEntry(h.page, 'Move to').hover()
  await moveTo.getByRole('menuitemcheckbox', { name: `${P} Easter` }).click()
  await expect.poll(async () => (await theme(shipped.id))?.categoryId).toBe(easter.id)
  await card(shipped.id).click({ button: 'right' })
  await menuEntry(h.page, 'Move to').hover()
  await moveTo.getByRole('menuitemcheckbox', { name: 'System' }).click()
  await expect.poll(async () => (await theme(shipped.id))?.categoryId).toBe('category-system')
})

test('a category is renamed and deleted from its chip, and its themes are kept', async () => {
  const easter = (await categoryNamed(`${P} Easter`))!
  await chip(easter.id).click({ button: 'right' })
  await expect(menu().getByRole('menuitem')).toHaveText(['Rename…', 'Delete'])
  await menu().getByRole('menuitem', { name: 'Rename…' }).click()
  await expect(dialog().getByRole('textbox')).toHaveValue(`${P} Easter`)
  await nameIt('Rename category', `${P} Spring`, 'Rename')
  await expect.poll(async () => (await categories()).find((c) => c.id === easter.id)?.name).toBe(`${P} Spring`)
  await expect(chip(easter.id)).toContainText(`${P} Spring`)

  // Delete asks first, and Cancel keeps it.
  await chip(easter.id).click({ button: 'right' })
  await menu().getByRole('menuitem', { name: 'Delete' }).click()
  await expect(dialog()).toContainText(`Delete “${P} Spring”?`)
  await expect(dialog()).toContainText('Its themes are kept.')
  await dialog().getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog()).toHaveCount(0)
  expect(await categoryNamed(`${P} Spring`)).toBeTruthy()

  // Shown when it goes: the page goes back to all of them, the theme back to My themes.
  await chip(easter.id).click()
  await expect(card(`${P}-a`)).toBeVisible()
  await chip(easter.id).click({ button: 'right' })
  await menu().getByRole('menuitem', { name: 'Delete' }).click()
  await dialog().getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => (await categoryNamed(`${P} Spring`)) ?? null).toBeNull()
  await expect(chip(easter.id)).toHaveCount(0)
  await expect(chip('all')).toHaveAttribute('aria-pressed', 'true')
  const kept = await theme(`${P}-a`)
  expect(kept, 'the theme went with its category').toBeTruthy()
  expect(kept!.categoryId ?? null).toBeNull()
  await expect(chip('category-mine')).toContainText('1')
})

test('System and My themes can be renamed but not deleted', async () => {
  for (const id of ['category-system', 'category-mine']) {
    await chip(id).click({ button: 'right' })
    await expect(menu().getByRole('menuitem')).toHaveText(['Rename…'])
    await h.page.keyboard.press('Escape')
    await expect(h.page.getByRole('menu')).toHaveCount(0)
  }
  await expect(invoke(h.page, 'library:deleteThemeCategory', 'category-mine')).rejects.toThrow(/System and My themes stay/)

  await chip('category-mine').click({ button: 'right' })
  await menu().getByRole('menuitem', { name: 'Rename…' }).click()
  await nameIt('Rename category', 'Ours', 'Rename')
  await expect(chip('category-mine')).toContainText('Ours')
  await chip('category-mine').click({ button: 'right' })
  await menu().getByRole('menuitem', { name: 'Rename…' }).click()
  await nameIt('Rename category', 'My themes', 'Rename')
  await expect(chip('category-mine')).toContainText('My themes')
})

test('the header’s Theme menu lists the categories first, then the themes in each, and opens the one clicked', async () => {
  const carols = (await snapshot()).themes.find((t) => t.name === `${P} Carols`)!
  await store('closeOverlays')
  expect(await headerCategories()).toEqual(['System', 'My themes', 'Scripture', 'AI notes', `${P} Christmas`])
  // The scripture themes are themes, in their category, not a menu of their own.
  expect(await themesIn(h.page, 'Scripture')).toContain('Full screen')
  expect(await themesIn(h.page, `${P} Christmas`)).toEqual([`${P} Carols`])
  await menuEntry(h.page, `${P} Carols`, h.page.locator(`[role="menu"][aria-label="${P} Christmas"]`)).click()
  await expect.poll(() => storeState<string>(h.page, 'editorThemeId')).toBe(carols.id)
  await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__.getState().setOverlay({ editorOpen: false }))
})

test('the default theme for new items is chosen from the categories', async () => {
  const carols = (await snapshot()).themes.find((t) => t.name === `${P} Carols`)!
  await openThemesPage()
  const field = h.page.locator('[data-default-theme="items"]')
  await pickTheme(h.page, field, `${P} Christmas`, `${P} Carols`)
  await expect.poll(async () => (await settings()).ui.defaultThemeId).toBe(carols.id)
  await expect(field).toHaveText(new RegExp(`^${P} Carols`))
  await field.click()
  // The category holding the default is ticked, and the default in it.
  await expect(h.page.getByRole('menuitemcheckbox', { name: `${P} Christmas` })).toHaveAttribute('aria-checked', 'true')
  await menuEntry(h.page, 'None').click()
  await expect.poll(async () => (await settings()).ui.defaultThemeId).toBeNull()
})

test('the categories, and where each theme is filed, survive a restart', async () => {
  const christmas = (await categoryNamed(`${P} Christmas`))!
  const carols = (await snapshot()).themes.find((t) => t.name === `${P} Carols`)!
  // Written to the library's own file, beside the themes.
  const file = join(userData, 'library', 'theme-categories.json')
  await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8').includes(`${P} Christmas`), { timeout: 10_000 }).toBe(true)
  const before = await categories()
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })

  expect(await categories()).toEqual(before)
  expect((await theme(carols.id))?.categoryId).toBe(christmas.id)
  await openThemesPage()
  await expect(chip(christmas.id)).toContainText(`${P} Christmas1`)
})
