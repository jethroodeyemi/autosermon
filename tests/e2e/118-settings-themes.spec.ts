/**
 * Settings → Themes → Slides, Props and Messages.
 *
 * Driven the way an operator does it: the page's buttons, the card buttons that
 * appear on hover, the right-click menu, the dialogs, with the library and the
 * program read back after. The failures are real: the main process refuses the
 * write, and the screen has to say so and change nothing.
 */
import { expect, test, type Locator } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { categoriesIn, goTo, invoke, launch, menuEntry, pickTheme, storeState, themesIn, type Harness } from './helpers'
import type { MessageTheme, ProgramState, Prop, Settings, Theme } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'

let h: Harness
let userData = ''

const P = '118s'

const themes = async (): Promise<Theme[]> => (await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')).themes
const userThemes = async (): Promise<Theme[]> => (await themes()).filter((t) => !t.system)
const theme = async (id: string): Promise<Theme | undefined> => (await themes()).find((t) => t.id === id)
const settings = (): Promise<Settings> => storeState<Settings>(h.page, 'settings')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

type Win = {
  __STORE__: {
    getState: () => {
      saveTheme: (t: Theme) => Promise<void>
      setOverlay: (o: Record<string, unknown>) => void
      closeOverlayEditor: () => void
      setSettingsPage: (page: string, tab?: string) => void
    }
  }
}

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

/** One of the store's async actions, called with one argument, the way the screens call it. */
const storeCall = (name: string, arg: unknown): Promise<unknown> =>
  h.page.evaluate(
    ([n, a]) =>
      (window as unknown as { __STORE__: { getState: () => Record<string, (x: unknown) => Promise<unknown>> } }).__STORE__.getState()[n as string](a),
    [name, arg] as const
  )
const saveTheme = (t: Theme): Promise<unknown> => storeCall('saveTheme', t)

const openPage = (tab: 'Slides' | 'Props' | 'Messages' | 'Stage'): Promise<void> =>
  h.page.evaluate((t) => (window as unknown as Win).__STORE__.getState().setSettingsPage('themes', t), tab)

/** Leaves any editor the page opened. */
const closeEditors = (): Promise<void> =>
  h.page.evaluate(() => {
    const s = (window as unknown as Win).__STORE__.getState()
    s.setOverlay({ editorOpen: false })
    s.closeOverlayEditor()
  })

/**
 * Makes the main process refuse the given IPC keys, the way a full disk or a
 * locked file would, and answers a call made with no arguments with the given
 * ones (a file picked in a dialog the test cannot drive), until called again.
 */
async function rig(refused: string[], answers: Record<string, unknown[]> = {}): Promise<void> {
  await h.app.evaluate(
    ({ ipcMain }, [keys, answered]) => {
      type Faults = { keys: Set<string>; answers: Map<string, unknown[]> }
      const g = globalThis as unknown as { __faults?: Faults }
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
      if (!g.__faults) {
        const original = handlers.get('autosermon:invoke')
        if (!original) throw new Error('the IPC router is not installed')
        const faults: Faults = { keys: new Set<string>(), answers: new Map<string, unknown[]>() }
        g.__faults = faults
        ipcMain.removeHandler('autosermon:invoke')
        ipcMain.handle('autosermon:invoke', (event, key, ...args) => {
          if (faults.keys.has(key as string)) throw new Error('Disk full')
          const answer = faults.answers.get(key as string)
          return original(event, key, ...(args.length === 0 && answer ? answer : args))
        })
      }
      g.__faults.keys = new Set(keys as string[])
      g.__faults.answers = new Map(Object.entries(answered as Record<string, unknown[]>))
    },
    [refused, answers] as const
  )
}
const failing = (keys: string[]): Promise<void> => rig(keys)

const toast = (pattern: RegExp): Locator => h.page.getByText(pattern).first()
const dialog = (): Locator => h.page.getByRole('dialog')
const menu = (): Locator => h.page.getByRole('menu')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-118s-'))
  h = await launch({ userData })
  await goTo(h.page, 'service')
  await openPage('Slides')
})

test.afterAll(async () => {
  await rig([]).catch(() => undefined)
  await h?.close()
})

/* ==================================================================== Slides */

test.describe('slide themes', () => {
  const cards = (): Locator => h.page.locator('[data-theme-card]')
  const card = (id: string): Locator => h.page.locator(`[data-theme-card="${id}"]`)
  const hover = async (id: string): Promise<Locator> => {
    await card(id).hover()
    return card(id)
  }
  const pill = (name: 'All' | 'System' | 'My themes' | 'Scripture' | 'AI notes'): Locator =>
    h.page.locator('button[aria-pressed]', { hasText: new RegExp(`^${name}\\d+$`) })
  const filterFor = (name: string): Locator => h.page.locator(`[data-theme-card]`, { hasText: name })

  test('the category pills count the themes and narrow the grid', async () => {
    await expect(pill('All')).toHaveAttribute('aria-pressed', 'true')
    // The slide themes that ship are in System; the scripture and AI notes ones in categories of their own.
    const system = (await themes()).filter((t) => t.system && !t.categoryId).length
    expect(system).toBeGreaterThan(0)
    await expect(pill('System')).toContainText(String(system))
    await expect(pill('My themes')).toContainText('0')
    const scripture = (await themes()).filter((t) => t.categoryId === 'category-scripture').length
    expect(scripture).toBeGreaterThan(0)
    await expect(pill('Scripture')).toContainText(String(scripture))
    await expect(pill('AI notes')).toBeVisible()

    // With none of your own the category says so, and the grid is empty.
    await pill('My themes').click()
    await expect(pill('My themes')).toHaveAttribute('aria-pressed', 'true')
    await expect(cards()).toHaveCount(0)
    await expect(h.page.getByText('No themes in this category')).toBeVisible()

    await saveTheme(userTheme('a'))
    await saveTheme(userTheme('b', { active: false }))
    await expect(pill('My themes')).toContainText('2')
    await expect(pill('All')).toContainText(String((await themes()).length))
    await expect(cards()).toHaveCount(2)
    await expect(card(`${P}-a`).getByText('Yours', { exact: true })).toBeVisible()

    await pill('System').click()
    await expect(cards()).toHaveCount(system)
    await expect(card(`${P}-a`)).toHaveCount(0)
    await expect(h.page.getByText('System', { exact: true }).first()).toBeVisible()

    await pill('All').click()
    await expect(cards()).toHaveCount((await themes()).length)
  })

  test('+ New theme makes a theme and opens it for editing', async () => {
    const before = new Set((await themes()).map((t) => t.id))
    await h.page.getByRole('button', { name: /New theme$/ }).first().click()
    await expect.poll(async () => (await themes()).length).toBe(before.size + 1)
    const made = (await themes()).find((t) => !before.has(t.id))!
    expect(made.name).toBe('New theme')
    expect(made.system).toBe(false)
    expect(made.active).toBe(true)
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    expect(await storeState<string>(h.page, 'editorThemeId')).toBe(made.id)
    await closeEditors()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(false)
    await storeCall('deleteTheme', made.id)
    await expect.poll(async () => (await themes()).length).toBe(before.size)
  })

  test('Preview shows the theme without putting anything up, Edit opens it, Duplicate copies it', async () => {
    const id = `${P}-a`
    // Preview: a window over the page, and the room untouched.
    await (await hover(id)).locator('button[title="Preview"]').click()
    await expect(dialog()).toBeVisible()
    await expect(dialog()).toContainText(`${P} a`)
    await expect(dialog().getByText('Sample', { exact: true })).toBeVisible()
    expect((await program()).content).toBeNull()
    await dialog().getByRole('button', { name: 'Done' }).click()
    await expect(dialog()).toHaveCount(0)
    expect((await program()).content).toBeNull()

    // Edit: the theme's editor opens on this theme.
    await (await hover(id)).locator('button[title="Edit"]').click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    expect(await storeState<string>(h.page, 'editorThemeId')).toBe(id)
    await closeEditors()

    // Duplicate: a copy of its own, "Yours", with the same look, and a word that it was made.
    const count = (await themes()).length
    await (await hover(id)).locator('button[title="Duplicate"]').click()
    await expect(toast(new RegExp(`Duplicated “${P} a”`))).toBeVisible()
    await expect.poll(async () => (await themes()).length).toBe(count + 1)
    const copy = (await themes()).find((t) => t.name === `${P} a copy`)!
    expect(copy.system).toBe(false)
    expect(copy.id).not.toBe(id)
    expect(copy.background).toEqual((await theme(id))!.background)
    await expect(filterFor(`${P} a copy`)).toHaveCount(1)
  })

  test('the right-click menu has every action, a system theme’s Rename and Delete included', async () => {
    const system = (await themes()).find((t) => t.system)!
    await card(system.id).click({ button: 'right' })
    // A church sets the app up as it likes (7 Oct): what ships goes like its own.
    for (const name of ['Preview', 'Edit theme', 'Duplicate', 'Rename', 'Export', 'Delete']) {
      await expect(menu().getByRole('menuitem', { name, exact: true })).toBeEnabled()
    }
    await h.page.keyboard.press('Escape')
    await expect(menu()).toHaveCount(0)

    // Preview and Edit theme from the menu.
    await card(`${P}-a`).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Preview', exact: true }).click()
    await expect(dialog()).toContainText(`${P} a`)
    await dialog().getByRole('button', { name: 'Done' }).click()
    await card(`${P}-a`).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Edit theme', exact: true }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    expect(await storeState<string>(h.page, 'editorThemeId')).toBe(`${P}-a`)
    await closeEditors()
  })

  test('Rename and Delete from the menu ask first, and Cancel changes nothing', async () => {
    const copy = (await themes()).find((t) => t.name === `${P} a copy`)!

    await card(copy.id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await expect(dialog()).toContainText('Rename theme')
    const name = dialog().getByRole('textbox')
    await expect(name).toHaveValue(`${P} a copy`)
    await name.fill(`${P} renamed`)
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog()).toHaveCount(0)
    expect((await theme(copy.id))!.name).toBe(`${P} a copy`)

    // Enter in the field saves; an empty name is not allowed.
    await card(copy.id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await name.fill('   ')
    await expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled()
    await name.fill(`${P} renamed`)
    await name.press('Enter')
    await expect(dialog()).toHaveCount(0)
    await expect.poll(async () => (await theme(copy.id))?.name).toBe(`${P} renamed`)

    // Delete: a question first.
    await card(copy.id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await expect(dialog()).toContainText(`Delete “${P} renamed”?`)
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog()).toHaveCount(0)
    expect(await theme(copy.id)).toBeTruthy()

    await card(copy.id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await dialog().getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => await theme(copy.id)).toBeUndefined()
    await expect(card(copy.id)).toHaveCount(0)
  })

  test('a rename keeps what was changed to the theme while the dialog was open', async () => {
    const id = `${P}-a`
    await card(id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await expect(dialog()).toContainText('Rename theme')
    // Changed from elsewhere (the theme's editor, another window) while the question is up.
    await saveTheme({ ...(await theme(id))!, sampleText: 'Changed meanwhile', updatedAt: Date.now() })
    await dialog().getByRole('textbox').fill(`${P} a2`)
    await dialog().getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await theme(id))?.name).toBe(`${P} a2`)
    expect((await theme(id))!.sampleText).toBe('Changed meanwhile')
  })

  test('Export writes the theme to a file, and Import brings it back', async () => {
    const id = `${P}-x`
    await saveTheme(userTheme('x', { name: `${P} travelling`, sampleText: 'Travelling words' }))
    const before = (await themes()).length
    const importButton = h.page.getByRole('button', { name: 'Import', exact: true })
    await card(id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Export', exact: true }).click()
    await expect(toast(/Exported theme\.astheme/)).toBeVisible()
    // Under test an export is written to a fixed folder instead of a picker's answer.
    const file = join(tmpdir(), 'autosermon-e2e-out', 'theme.astheme')
    expect(existsSync(file), `the exported file ${file}`).toBe(true)

    // Closing the picker is not an error.
    await importButton.click()
    await h.page.waitForTimeout(500)
    expect(await h.page.getByText('Cancelled').count(), 'a toast saying Cancelled').toBe(0)
    expect((await themes()).length).toBe(before)

    // The same theme is already in the library: there is nothing to bring in, and the page says so.
    await rig([], { 'doc:import': [[file]] })
    await importButton.click()
    await expect(toast(/Nothing could be imported/)).toBeVisible()
    expect((await themes()).length).toBe(before)

    // Without it, the file brings it back as a theme of your own, and the page says how many.
    await storeCall('deleteTheme', id)
    await expect(card(id)).toHaveCount(0)
    await importButton.click()
    await expect(toast(/Imported 1 theme\./)).toBeVisible()
    await expect.poll(async () => (await themes()).filter((t) => t.name === `${P} travelling`).length).toBe(1)
    const back = (await themes()).find((t) => t.name === `${P} travelling`)!
    expect(back).toMatchObject({ system: false, sampleText: 'Travelling words' })
    await expect(card(back.id)).toBeVisible()
    await expect(importButton).toBeEnabled()

    // A file that is not a theme: the reason, and nothing added.
    await rig([], { 'doc:import': [[join(userData, 'not-there.asx')]] })
    await importButton.click()
    await expect(toast(/not-there\.asx: unsupported file type/)).toBeVisible()
    await rig([])
    expect((await themes()).length).toBe(before)
    await storeCall('deleteTheme', back.id)
  })

  test('Show in menus hides a theme from the Theme menu and from the default, unless it is the default', async () => {
    const id = `${P}-a`
    // One of yours still shown, so My themes has something to offer.
    await saveTheme(userTheme('shown', { name: `${P} shown` }))
    const box = card(id).getByRole('checkbox', { name: `Show ${P} a2 in theme menus` })
    await expect(box).toBeChecked()
    await box.uncheck()
    await expect.poll(async () => (await theme(id))?.active).toBe(false)

    // The default's menu, by category, does not offer it.
    const field = h.page.locator('[data-default-theme="items"]')
    const offered = async (): Promise<string[]> => {
      await field.click()
      const names = (await categoriesIn(h.page)).includes('My themes') ? await themesIn(h.page, 'My themes') : []
      await h.page.keyboard.press('Escape')
      return names
    }
    expect(await offered()).not.toContain(`${P} a2`)

    // The theme menu of an item lists the shown themes only.
    const made = await h.page.evaluate(
      () => (window as unknown as { __STORE__: { getState: () => { createItem: (p: unknown) => Promise<{ id: string }> } } }).__STORE__.getState().createItem({ name: 'E2E118 menu item', playlistId: null })
    )
    await goTo(h.page, 'service')
    await h.page.evaluate((i) => (window as unknown as { __STORE__: { getState: () => { setActiveItem: (id: string) => void } } }).__STORE__.getState().setActiveItem(i), made.id)
    await h.page.getByRole('button', { name: /^Theme ▾/ }).click()
    await expect(h.page.locator('[role="menu"]').last()).toBeVisible()
    const mine = await themesIn(h.page, 'My themes')
    expect(mine, 'a theme shown in menus').toContain(`${P} shown`)
    expect(mine, 'a hidden theme').not.toContain(`${P} b`)
    expect(mine, 'a hidden theme').not.toContain(`${P} a2`)
    await h.page.keyboard.press('Escape')

    // Back on the page: shown again, it can be the default, and it stays in the list when hidden afterwards.
    await openPage('Slides')
    await box.check()
    await expect.poll(async () => (await theme(id))?.active).toBe(true)
    await pickTheme(h.page, field, 'My themes', `${P} a2`)
    await expect.poll(async () => (await settings()).ui.defaultThemeId).toBe(id)
    await expect(field).toHaveAttribute('data-value', id)
    await box.uncheck()
    await expect.poll(async () => (await theme(id))?.active).toBe(false)
    await expect(field).toHaveAttribute('data-value', id)
    await expect(field).toContainText(`${P} a2`)
    expect(await offered()).toContain(`${P} a2`)
    await field.click()
    await menuEntry(h.page, 'None').click()
    await expect.poll(async () => (await settings()).ui.defaultThemeId).toBeNull()
    await expect(field).toHaveAttribute('data-value', '')
    expect(await offered()).not.toContain(`${P} a2`)
    await box.check()
    await expect.poll(async () => (await theme(id))?.active).toBe(true)
    expect(await offered()).toContain(`${P} a2`)
    await storeCall('deleteTheme', `${P}-shown`)
  })

  test('a theme that cannot be saved or deleted says so, and nothing changes', async () => {
    const id = `${P}-a`
    const count = (await themes()).length
    await failing(['library:saveTheme'])

    await h.page.getByRole('button', { name: /New theme$/ }).first().click()
    await expect(toast(/Could not make a theme/)).toBeVisible()
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)

    await (await hover(id)).locator('button[title="Duplicate"]').click()
    await expect(toast(/Could not duplicate/)).toBeVisible()

    await card(id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await dialog().getByRole('textbox').fill(`${P} never`)
    await dialog().getByRole('button', { name: 'Save' }).click()
    await expect(toast(/Could not rename/)).toBeVisible()

    const box = card(id).getByRole('checkbox')
    await box.click()
    await expect(toast(/Could not change/)).toBeVisible()
    await expect(box).toBeChecked()

    await failing([])
    const now = await themes()
    expect(now.length).toBe(count)
    expect(now.find((t) => t.id === id)).toMatchObject({ name: `${P} a2`, active: true })

    await failing(['library:deleteTheme'])
    await card(id).click({ button: 'right' })
    await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await dialog().getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(toast(/Could not delete/)).toBeVisible()
    await failing([])
    expect(await theme(id)).toBeTruthy()
    await expect(card(id)).toHaveCount(1)

    // The default theme field puts back what it was when the setting cannot be written.
    const field = h.page.locator('[data-default-theme="items"]')
    await failing(['settings:patch'])
    await pickTheme(h.page, field, 'My themes', `${P} a2`)
    await expect(toast(/Could not change the default theme/)).toBeVisible()
    await expect(field).toHaveAttribute('data-value', '')
    await failing([])
    expect((await settings()).ui.defaultThemeId).toBeNull()
  })
})

/* ============================================================ Props and Messages */

interface Kind {
  tab: 'Props' | 'Messages'
  /** What the cards are called in the headings and the dialogs. */
  noun: string
  newLabel: RegExp
  /** The store's record of what is open in the editor. */
  editor: 'prop' | 'messageTheme'
  list: () => Promise<Array<Prop | MessageTheme>>
  /** The store's actions that save and delete one, and the IPC keys they go through. */
  saveAction: string
  deleteAction: string
  saveKey: string
  deleteKey: string
  deletes: string
}

const KINDS: Kind[] = [
  {
    tab: 'Props',
    noun: 'prop',
    newLabel: /New prop$/,
    editor: 'prop',
    list: () => invoke<Prop[]>(h.page, 'props:list'),
    saveAction: 'saveProp',
    deleteAction: 'deleteProp',
    saveKey: 'props:save',
    deleteKey: 'props:delete',
    deletes: 'If it is up, it comes off the screens.'
  },
  {
    tab: 'Messages',
    noun: 'message theme',
    newLabel: /New message theme$/,
    editor: 'messageTheme',
    list: async () => (await invoke<{ messageThemes: MessageTheme[] }>(h.page, 'library:snapshot')).messageThemes,
    saveAction: 'saveMessageTheme',
    deleteAction: 'deleteMessageTheme',
    saveKey: 'messages:saveTheme',
    deleteKey: 'messages:deleteTheme',
    deletes: 'This cannot be undone.'
  }
]

for (const k of KINDS) {
  test.describe(`${k.noun} designs`, () => {
    const design = (id: string): Locator => h.page.locator(`[data-design="${id}"]`)
    const designs = (): Locator => h.page.locator('[data-design]')
    const find = async (id: string): Promise<Prop | MessageTheme | undefined> => (await k.list()).find((x) => x.id === id)
    const open = (): Promise<unknown> => storeState(h.page, 'overlayEditor')
    let first: Prop | MessageTheme
    let id = ''

    test.beforeAll(async () => {
      await openPage(k.tab)
      first = (await k.list())[0]
      id = first.id
      await expect(design(id)).toBeVisible()
    })

    test(`+ New ${k.noun} makes one and opens it in the editor`, async () => {
      const before = new Set((await k.list()).map((x) => x.id))
      await h.page.getByRole('button', { name: k.newLabel }).first().click()
      await expect.poll(async () => (await k.list()).length).toBe(before.size + 1)
      const made = (await k.list()).find((x) => !before.has(x.id))!
      expect(await open()).toEqual({ kind: k.editor, id: made.id })
      await closeEditors()
      // Its tile in the grid starts one too.
      await h.page.locator('button', { hasText: k.newLabel }).last().click()
      await expect.poll(async () => (await k.list()).length).toBe(before.size + 2)
      await closeEditors()
      for (const x of await k.list()) {
        if (!before.has(x.id)) await storeCall(k.deleteAction, x.id)
      }
      await expect.poll(async () => (await k.list()).length).toBe(before.size)
    })

    test('Edit and Duplicate on a card, and every item of the right-click menu', async () => {
      await design(id).hover()
      await design(id).locator('button[title="Edit"]').click()
      expect(await open()).toEqual({ kind: k.editor, id })
      await closeEditors()

      const count = (await k.list()).length
      await design(id).hover()
      await design(id).locator('button[title="Duplicate"]').click()
      await expect(toast(new RegExp(`Duplicated “${first.name}”`))).toBeVisible()
      await expect.poll(async () => (await k.list()).length).toBe(count + 1)
      const copy = (await k.list()).find((x) => x.name === `${first.name} copy`)!
      expect(copy.id).not.toBe(id)

      await design(id).click({ button: 'right' })
      for (const name of ['Edit', 'Duplicate', 'Rename', 'Delete']) {
        await expect(menu().getByRole('menuitem', { name, exact: true })).toBeEnabled()
      }
      await menu().getByRole('menuitem', { name: 'Edit', exact: true }).click()
      expect(await open()).toEqual({ kind: k.editor, id })
      await closeEditors()
      await design(id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
      await expect.poll(async () => (await k.list()).filter((x) => x.name === `${first.name} copy`).length).toBe(2)
    })

    test('Rename keeps what changed meanwhile, and Delete asks first', async () => {
      const copies = (await k.list()).filter((x) => x.name === `${first.name} copy`)
      const target = copies[0]
      await design(target.id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
      await expect(dialog()).toContainText(`Rename ${k.noun}`)
      await dialog().getByRole('textbox').fill('   ')
      await expect(dialog().getByRole('button', { name: 'Save' })).toBeDisabled()
      // Changed meanwhile: a layer's name, from the editor or another window.
      const latest = (await find(target.id))!
      const slide = { ...latest.slide, layers: latest.slide.layers.map((l, i) => (i === 0 ? { ...l, name: 'Changed meanwhile' } : l)) }
      await storeCall(k.saveAction, { ...latest, slide, updatedAt: Date.now() })
      await dialog().getByRole('textbox').fill(`${P} ${k.noun} renamed`)
      await dialog().getByRole('textbox').press('Enter')
      await expect.poll(async () => (await find(target.id))?.name).toBe(`${P} ${k.noun} renamed`)
      expect((await find(target.id))!.slide.layers[0].name).toBe('Changed meanwhile')

      await design(target.id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await expect(dialog()).toContainText(`Delete “${P} ${k.noun} renamed”?`)
      await expect(dialog()).toContainText(k.deletes.split('.')[0])
      await dialog().getByRole('button', { name: 'Cancel' }).click()
      await expect(dialog()).toHaveCount(0)
      expect(await find(target.id)).toBeTruthy()
      await design(target.id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await dialog().getByRole('button', { name: 'Delete', exact: true }).click()
      await expect.poll(async () => await find(target.id)).toBeUndefined()
      await expect(design(target.id)).toHaveCount(0)
    })

    // The fade both layers share is set on the Props tab only.
    if (k.tab === 'Props') {
      test('the Transition slider sets how long props and messages fade', async () => {
        const slider = h.page.locator('input[type="range"][title="Transition"]')
        await slider.fill('1.5')
        await expect.poll(async () => (await settings()).props.fadeMs).toBe(1500)
        await expect.poll(async () => (await program()).propsFadeMs).toBe(1500)
        await expect(slider).toHaveValue('1.5')

        await failing(['settings:patch'])
        await slider.fill('2.5')
        await expect(toast(/Could not change the transition/)).toBeVisible()
        await expect(slider).toHaveValue('1.5')
        await failing([])
        expect((await settings()).props.fadeMs).toBe(1500)
        await slider.fill('0.6')
        await expect.poll(async () => (await settings()).props.fadeMs).toBe(600)
      })
    }

    test(`a ${k.noun} that cannot be saved or deleted says so, and nothing changes`, async () => {
      const count = (await k.list()).length
      const copy = (await k.list()).find((x) => x.name === `${first.name} copy`)!
      await failing([k.saveKey])
      await h.page.getByRole('button', { name: k.newLabel }).first().click()
      await expect(toast(/Could not make a/)).toBeVisible()
      expect(await open()).toBeNull()

      await design(id).hover()
      await design(id).locator('button[title="Duplicate"]').click()
      await expect(toast(/Could not duplicate/)).toBeVisible()

      await design(copy.id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
      await dialog().getByRole('textbox').fill(`${P} never`)
      await dialog().getByRole('button', { name: 'Save' }).click()
      await expect(toast(/Could not rename/)).toBeVisible()
      await failing([])
      expect((await k.list()).length).toBe(count)
      expect((await find(copy.id))!.name).toBe(`${first.name} copy`)

      await failing([k.deleteKey])
      await design(copy.id).click({ button: 'right' })
      await menu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await dialog().getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(toast(/Could not delete/)).toBeVisible()
      await failing([])
      expect(await find(copy.id)).toBeTruthy()
      await expect(design(copy.id)).toHaveCount(1)
      await expect(designs().first()).toBeVisible()
    })
  })
}
