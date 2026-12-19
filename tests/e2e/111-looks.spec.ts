/**
 * Looks, as ProPresenter has them: what every audience screen shows, saved
 * under a name and switched to in one go.
 *
 * A church had one set of layer switches per screen and a slide theme on each
 * screen's card, so going from worship (lyrics as a lower third on the
 * livestream) to the sermon (slides full screen everywhere) meant changing
 * screens one by one. Now Settings › Looks keeps as many as it likes, each
 * with its own layers and themes per screen, and the operator switches from
 * Settings, the program panel, the Output menu, or a slide's Look action.
 *
 * Driven through the real controls: the matrix's checkboxes and theme menus,
 * the dialogs, the program panel's menu, the menu bar and a slide's
 * right-click menu, then a restart on the same profile.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, menuEntry, pickTheme, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Look, Output, ProgramState, ServiceItem, Settings, Theme } from '../../src/shared/types'

let h: Harness
let userData = ''

const P = '111'
const ITEM = `${P}-item`

let livestream: Output
let stage: Output
let theme: Theme

type Looks = { looks: Look[]; liveLookId: string }
const looks = (): Promise<Looks> => invoke<Looks>(h.page, 'program:looks')
const lookNamed = async (name: string): Promise<Look | undefined> => (await looks()).looks.find((l) => l.name === name)
const liveName = async (): Promise<string | undefined> => {
  const { looks: all, liveLookId } = await looks()
  return all.find((l) => l.id === liveLookId)?.name
}
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const screen = async (id: string): Promise<Output | undefined> => (await program()).outputs.find((o) => o.id === id)

const openSettings = async (): Promise<void> => {
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      .getState()
      .setSettingsPage('display')
  )
  await expect(matrix()).toBeVisible()
}
const closeSettings = (): Promise<void> =>
  h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays()
  )

const matrix = () => h.page.locator('[data-layers-matrix]')
const layerBox = (layer: string, outputId: string) => matrix().locator(`input[data-layer="${layer}"][data-screen="${outputId}"]`)
/** A screen's theme in the look: a menu of the categories, then the themes in each (components/ThemePicker.tsx). */
const themeMenu = (outputId: string, key: 'themeId' | 'scriptureLayoutId' | 'notesLayoutId' = 'themeId') =>
  matrix().locator(`[data-look-theme="${key}"][data-screen="${outputId}"]`)
const picker = () => h.page.locator('select[data-look-picker]')

/** Names a look in the dialog a button opened. */
async function nameIt(title: string, name: string, confirm: string): Promise<void> {
  const dialog = h.page.getByRole('dialog', { name: title })
  await expect(dialog).toBeVisible()
  await dialog.locator('input').fill(name)
  await dialog.getByRole('button', { name: confirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

/** Clicks the menu bar item at this path of labels. */
const clickMenu = async (...path: string[]): Promise<void> => {
  const found = await h.app.evaluate(({ Menu }, labels) => {
    let items = Menu.getApplicationMenu()?.items ?? []
    for (const [i, label] of labels.entries()) {
      const item = items.find((m) => m.label.replace(/&/g, '') === label)
      if (!item) return false
      if (i === labels.length - 1) {
        setImmediate(() => item.click())
        return true
      }
      items = item.submenu?.items ?? []
    }
    return false
  }, path)
  expect(found, `no menu item ${path.join(' ▸ ')}`).toBe(true)
}
const menuLabels = (...path: string[]): Promise<Array<{ label: string; checked: boolean }>> =>
  h.app.evaluate(({ Menu }, labels) => {
    let items = Menu.getApplicationMenu()?.items ?? []
    for (const label of labels) items = items.find((m) => m.label.replace(/&/g, '') === label)?.submenu?.items ?? []
    return items.filter((m) => m.type !== 'separator').map((m) => ({ label: m.label, checked: m.checked }))
  }, path)

const card = (index: number) => h.page.locator(`[data-slide-index="${index}"]`).first()
const menuItem = (name: RegExp) => h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

async function chooseFromMenu(index: number, path: RegExp[]): Promise<void> {
  await card(index).click({ button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 5000 })
  for (const [i, name] of path.entries()) {
    const entry = menuItem(name)
    await expect(entry, `no ${name} in the menu`).toBeVisible()
    if (i < path.length - 1) await entry.hover()
    else await entry.click()
  }
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
}

const saved = async (): Promise<ServiceItem> => {
  const item = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}

async function showItem(): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } }
    }).__STORE__.getState()
    await store.refreshLibrary()
    store.setActiveItem(id)
  }, ITEM)
  await expect(card(1)).toBeVisible({ timeout: 10_000 })
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-111-'))
  h = await launch({ userData })
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Looks`,
    color: '#8b9cf5',
    tags: [],
    slides: [textSlide(`${P} WORSHIP`), textSlide(`${P} SERMON`), textSlide(`${P} PLAIN`)].map((s, i) => ({ ...s, id: `${P}-s${i}` })),
    createdAt: now,
    updatedAt: now
  })
})

test.afterAll(async () => {
  if (h) await invoke(h.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('the desk starts with one look, made from the screens as they are', async () => {
  await showItem()
  const all = await invoke<Output[]>(h.page, 'program:setupScreens')
  livestream = all.find((o) => o.name === 'Livestream')!
  stage = all.find((o) => o.role === 'stage')!
  expect(livestream && stage, 'Set up four screens made no livestream or stage screen').toBeTruthy()

  const switcher = h.page.locator('[data-look-switch]')
  await expect(switcher).toHaveText(/^Default ▾$/)
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default'])
  // Set up four screens wrote its screens into the live look.
  await expect.poll(async () => (await lookNamed('Default'))?.screens[livestream.id]?.themeId).toBe(livestream.themeId)
  expect((await lookNamed('Default'))?.screens[stage.id], 'a stage screen is in no look').toBeUndefined()
})

test('a new look is made in Settings › Looks and edited without touching the screens until it is used', async () => {
  await openSettings()
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  // One that ships with the app, so it is in System.
  theme = snap.themes.find((t) => t.active && t.system && !t.categoryId && t.id !== livestream.themeId)!
  expect(theme, 'no second theme to choose').toBeTruthy()

  // The slide theme is the look's now: the screen's own card has none.
  await expect(h.page.locator(`[data-output="${livestream.id}"] select[title="Slide theme"]`)).toHaveCount(0)

  await h.page.getByRole('button', { name: 'New look', exact: true }).click()
  await nameIt('New look', 'Sermon', 'Create')
  await expect.poll(lookNamed.bind(null, 'Sermon')).toBeTruthy()
  const sermon = (await lookNamed('Sermon'))!
  await expect(picker()).toHaveValue(sermon.id)
  await expect(h.page.getByRole('button', { name: 'Use this look', exact: true })).toBeVisible()

  // A stage screen paints its stage layout: the matrix has nothing to switch for it.
  await expect(matrix().locator(`[data-screen="${stage.id}"]`)).toHaveCount(0)

  await layerBox('media', livestream.id).uncheck()
  await pickTheme(h.page, themeMenu(livestream.id), 'System', theme.name)
  await expect(themeMenu(livestream.id)).toHaveAttribute('data-value', theme.id)
  await expect
    .poll(async () => (await lookNamed('Sermon'))?.screens[livestream.id])
    .toMatchObject({ layers: { media: false }, themeId: theme.id })
  // Not live: the livestream is as Default has it.
  expect(await screen(livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: { media: true } })
})

test('Use this look puts it on every screen; editing the live look changes them at once', async () => {
  await h.page.getByRole('button', { name: 'Use this look', exact: true }).click()
  await expect.poll(liveName).toBe('Sermon')
  await expect(h.page.getByRole('button', { name: 'Use this look', exact: true })).toHaveCount(0)
  await expect(picker().locator('option:checked')).toHaveText('Sermon (live)')
  // The list says which is live; nothing beside it says it again.
  await expect(picker().locator('xpath=ancestor::*[.//button[normalize-space()="Rename"]][1]').getByText('Live', { exact: true })).toHaveCount(0)
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: theme.id, layers: { media: false } })

  await layerBox('props', livestream.id).uncheck()
  await expect.poll(async () => (await screen(livestream.id))?.layers.props).toBe(false)
  await layerBox('props', livestream.id).check()
  await expect.poll(async () => (await screen(livestream.id))?.layers.props).toBe(true)

  // Changing a screen another way while a look is live keeps the look up to date.
  await invoke(h.page, 'program:updateOutput', livestream.id, { layers: { messages: false } })
  await expect.poll(async () => (await lookNamed('Sermon'))?.screens[livestream.id]?.layers.messages).toBe(false)
  await expect(layerBox('messages', livestream.id)).not.toBeChecked()
  await layerBox('messages', livestream.id).check()
  await expect.poll(async () => (await screen(livestream.id))?.layers.messages).toBe(true)
})

test('two checkboxes ticked before either save returns both stick', async () => {
  // Real React change events, both dispatched before either IPC round trip
  // lands: each used to build its Look from the same stale screens object, so
  // the second save sent the first's own change back out as it was before.
  await expect(layerBox('props', livestream.id)).toBeChecked()
  await expect(layerBox('media', livestream.id)).not.toBeChecked()
  await h.page.evaluate(
    ([propsSel, mediaSel]) => {
      document.querySelector<HTMLInputElement>(propsSel)!.click()
      document.querySelector<HTMLInputElement>(mediaSel)!.click()
    },
    [`input[data-layer="props"][data-screen="${livestream.id}"]`, `input[data-layer="media"][data-screen="${livestream.id}"]`]
  )
  await expect.poll(async () => (await screen(livestream.id))?.layers.media).toBe(true)
  expect((await screen(livestream.id))?.layers.props, 'the earlier, still-unsaved change to Props').toBe(false)
  await expect(layerBox('props', livestream.id)).not.toBeChecked()

  // Leave it as the next tests found it.
  await layerBox('props', livestream.id).check()
  await layerBox('media', livestream.id).uncheck()
  await expect.poll(async () => (await screen(livestream.id))?.layers).toMatchObject({ props: true, media: false })
})

test('the Scripture and AI notes theme menus set which theme the live screen sets verses and notes in', async () => {
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  // The themes verses and notes ship in, each in a category of its own.
  const scripture = snap.themes.filter((t) => t.categoryId === 'category-scripture')
  const notes = snap.themes.filter((t) => t.categoryId === 'category-notes')
  const current = await screen(livestream.id)
  const scriptureChoice = scripture.find((t) => t.id !== current?.scriptureLayoutId)!
  const notesChoice = notes.find((t) => t.id !== current?.notesLayoutId)!
  expect(scriptureChoice, 'no second scripture theme to choose').toBeTruthy()
  expect(notesChoice, 'no second notes theme to choose').toBeTruthy()

  const scriptureMenu = themeMenu(livestream.id, 'scriptureLayoutId')
  const notesMenu = themeMenu(livestream.id, 'notesLayoutId')
  await pickTheme(h.page, scriptureMenu, 'Scripture', scriptureChoice.name)
  await expect.poll(async () => (await screen(livestream.id))?.scriptureLayoutId).toBe(scriptureChoice.id)
  await expect(scriptureMenu).toHaveAttribute('data-value', scriptureChoice.id)
  await pickTheme(h.page, notesMenu, 'AI notes', notesChoice.name)
  await expect.poll(async () => (await screen(livestream.id))?.notesLayoutId).toBe(notesChoice.id)
  await expect(notesMenu).toHaveAttribute('data-value', notesChoice.id)
  // The live look keeps the change, as the slide theme menu does.
  await expect
    .poll(async () => (await lookNamed((await liveName())!))?.screens[livestream.id])
    .toMatchObject({ scriptureLayoutId: scriptureChoice.id, notesLayoutId: notesChoice.id })

  // Default hands the screen back to the theme Settings › Outputs names for every screen, then it is chosen again.
  await scriptureMenu.click()
  await menuEntry(h.page, 'Default').click()
  await expect.poll(async () => (await screen(livestream.id))?.scriptureLayoutId ?? null).toBeNull()
  await expect(scriptureMenu).toHaveAttribute('data-value', '')
  await expect(scriptureMenu).toContainText('Default')
  await pickTheme(h.page, scriptureMenu, 'Scripture', scriptureChoice.name)
  await expect.poll(async () => (await screen(livestream.id))?.scriptureLayoutId).toBe(scriptureChoice.id)
})

test('the program panel switches looks and ticks the live one', async () => {
  await closeSettings()
  await showItem()
  const switcher = h.page.locator('[data-look-switch]')
  await expect(switcher).toHaveText(/^Sermon ▾$/)
  await switcher.click()
  await expect(h.page.locator('[role="menuitemcheckbox"]').filter({ hasText: /^Sermon/ })).toHaveAttribute('aria-checked', 'true')
  await h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: /^Default/ }).first().click()
  await expect.poll(liveName).toBe('Default')
  await expect(switcher).toHaveText(/^Default ▾$/)
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: { media: true } })
})

test('Output › Looks lists them with the live one ticked, and switches', async () => {
  await expect
    .poll(() => menuLabels('Output', 'Looks'))
    .toEqual([
      { label: 'Default', checked: true },
      { label: 'Sermon', checked: false },
      { label: 'Edit Looks…', checked: false }
    ])
  await clickMenu('Output', 'Looks', 'Sermon')
  await expect.poll(liveName).toBe('Sermon')
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: theme.id, layers: { media: false } })
  await expect.poll(async () => (await menuLabels('Output', 'Looks')).find((m) => m.checked)?.label).toBe('Sermon')

  await clickMenu('Output', 'Looks', 'Edit Looks…')
  await expect(matrix()).toBeVisible()
  await closeSettings()
})

test('Add action › Look puts a look on a slide, and the slide switches to it as it goes live', async () => {
  await showItem()
  await chooseFromMenu(0, [/^Add action›$/, /^Look›$/, /^Default$/])
  await chooseFromMenu(1, [/^Add action›$/, /^Look›$/, /^Sermon$/])
  const ids = { default: (await lookNamed('Default'))!.id, sermon: (await lookNamed('Sermon'))!.id }
  await expect.poll(async () => (await saved()).slides.map((s) => s.actions ?? [])).toEqual([
    [expect.objectContaining({ kind: 'look', lookId: ids.default })],
    [expect.objectContaining({ kind: 'look', lookId: ids.sermon })],
    []
  ])
  await expect(card(0).locator('[data-slide-actions]')).toHaveAttribute('title', 'Look “Default”')
  await expect(card(0).locator('[data-action-badge="look"]')).toHaveCount(1)

  await card(0).click()
  await expect.poll(liveName).toBe('Default')
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: { media: true } })
  await expect(h.page.locator('[data-look-switch]')).toHaveText(/^Default ▾$/)

  await card(1).click()
  await expect.poll(liveName).toBe('Sermon')
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: theme.id, layers: { media: false } })

  // A slide without a Look action leaves the screens in the look they are in.
  await card(2).click()
  await expect.poll(async () => {
    const c = (await program()).content
    return c?.type === 'slide' ? c.slide.id : null
  }).toBe(`${P}-s2`)
  expect(await liveName()).toBe('Sermon')
})

test('a look renamed is renamed on its slides; one removed leaves its action to skip', async () => {
  await openSettings()
  await picker().selectOption((await lookNamed('Sermon'))!.id)
  await h.page.getByRole('button', { name: 'Rename', exact: true }).click()
  await nameIt('Rename look', 'Preaching', 'Rename')
  await expect.poll(liveName).toBe('Preaching')
  await expect.poll(() => menuLabels('Output', 'Looks')).toContainEqual({ label: 'Preaching', checked: true })

  await h.page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await nameIt('Duplicate look', 'Preaching copy', 'Create')
  await expect.poll(async () => (await lookNamed('Preaching copy'))?.screens[livestream.id]).toMatchObject({ themeId: theme.id })

  await closeSettings()
  await showItem()
  await expect(card(1).locator('[data-slide-actions]')).toHaveAttribute('title', 'Look “Preaching”')

  // Removing the live look puts the screens in the first one left.
  await openSettings()
  await picker().selectOption((await lookNamed('Preaching'))!.id)
  await h.page.getByRole('button', { name: 'Remove', exact: true }).first().click()
  const confirm = h.page.getByRole('dialog', { name: 'Remove “Preaching”?' })
  await expect(confirm).toContainText('The screens switch to the first look left.')
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default', 'Preaching copy'])
  await expect.poll(liveName).toBe('Default')
  await expect.poll(() => screen(livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: { media: true } })

  await closeSettings()
  await showItem()
  await expect(card(1).locator('[data-slide-actions]')).toHaveAttribute('title', 'Look (missing)')
  await card(1).click()
  await expect.poll(async () => {
    const c = (await program()).content
    return c?.type === 'slide' ? c.slide.id : null
  }).toBe(`${P}-s1`)
  expect(await liveName(), 'a look that has gone switched nothing').toBe('Default')
})

test('a duplicate or a rename onto a name already taken gets a name of its own', async () => {
  await openSettings()
  await picker().selectOption((await lookNamed('Default'))!.id)
  await h.page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await nameIt('Duplicate look', 'Preaching copy', 'Create')
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default', 'Preaching copy', 'Preaching copy 2'])

  await picker().selectOption((await lookNamed('Preaching copy 2'))!.id)
  await h.page.getByRole('button', { name: 'Rename', exact: true }).click()
  await nameIt('Rename look', 'default', 'Rename')
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default', 'Preaching copy', 'default 2'])

  // Renaming a look to its own name keeps it.
  await picker().selectOption((await lookNamed('Default'))!.id)
  await h.page.getByRole('button', { name: 'Rename', exact: true }).click()
  await nameIt('Rename look', 'Default', 'Rename')
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default', 'Preaching copy', 'default 2'])

  await invoke(h.page, 'program:removeLook', (await lookNamed('default 2'))!.id)
  await closeSettings()
})

test('the last look cannot be removed', async () => {
  await openSettings()
  await picker().selectOption((await lookNamed('Preaching copy'))!.id)
  await h.page.getByRole('button', { name: 'Remove', exact: true }).first().click()
  await h.page.getByRole('dialog', { name: 'Remove “Preaching copy”?' }).getByRole('button', { name: 'Remove', exact: true }).click()
  await expect.poll(async () => (await looks()).looks.map((l) => l.name)).toEqual(['Default'])
  await expect(h.page.getByRole('button', { name: 'Remove', exact: true }).first()).toBeDisabled()
  await expect(invoke(h.page, 'program:removeLook', (await lookNamed('Default'))!.id)).rejects.toThrow()
  await closeSettings()
})

test('looks, the live one and the slides’ Look actions survive a restart', async () => {
  await openSettings()
  await h.page.getByRole('button', { name: 'New look', exact: true }).click()
  await nameIt('New look', 'Announcements', 'Create')
  await layerBox('slides', livestream.id).uncheck()
  await expect.poll(async () => (await lookNamed('Announcements'))?.screens[livestream.id]?.layers.slides).toBe(false)
  await h.page.getByRole('button', { name: 'Use this look', exact: true }).click()
  await expect.poll(liveName).toBe('Announcements')
  await closeSettings()

  const before = await looks()
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })

  const after = await looks()
  expect(after).toEqual(before)
  expect((await invoke<Settings>(h.page, 'settings:get')).display.liveLookId).toBe(before.liveLookId)
  expect(await screen(livestream.id)).toMatchObject({ layers: { slides: false } })
  expect((await saved()).slides[0].actions).toEqual([expect.objectContaining({ kind: 'look' })])

  await showItem()
  await expect(h.page.locator('[data-look-switch]')).toHaveText(/^Announcements ▾$/)
  await card(0).click()
  await expect.poll(liveName).toBe('Default')
})
