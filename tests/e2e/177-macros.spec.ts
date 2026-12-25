/**
 * Macros, as ProPresenter has them: coloured tiles in the rail's Macros tab,
 * each a set of slide actions run together at one click, sorted into
 * collections, and run by a slide or at startup.
 *
 * Driven through the real tab, its editor and its right-click menus, and read
 * back from the library on disk (library:parts) and the screens
 * (program:state), so what the tab shows is proven to be what is kept and
 * what runs.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { Macro, MacroCollection, ProgramState, Prop, SlideAction, StreamState } from '../../src/shared/types'

let h: Harness
let userData = ''
let cornerTag = ''

const P = '177'
const ITEM = `${P}-item`

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upProps = async (): Promise<string[]> => ((await program()).props ?? []).map((p) => p.id)

const parts = async (): Promise<{ macros: Macro[]; macroCollections: MacroCollection[] }> => {
  const got = await invoke<{ macros?: Macro[]; macroCollections?: MacroCollection[] }>(h.page, 'library:parts', ['macros', 'macroCollections'], null)
  return { macros: got.macros ?? [], macroCollections: got.macroCollections ?? [] }
}
const macroNamed = async (name: string): Promise<Macro | undefined> => (await parts()).macros.find((m) => m.name === name)
const kindsOf = async (name: string): Promise<string[]> => ((await macroNamed(name))?.actions ?? []).map((a) => a.kind)
const collectionsOf = async (name: string): Promise<string[]> => {
  const { macros, macroCollections } = await parts()
  const macro = macros.find((m) => m.name === name)
  return macroCollections.filter((c) => macro && c.macroIds.includes(macro.id)).map((c) => c.name)
}

// The column is on the Presentation and Bible screens, both kept in the page.
const tab = (): Locator => h.page.locator('[data-rail-pane="macros"]:visible')
const tile = (name: string): Locator => tab().locator('[data-macro-tile]').filter({ hasText: name })
const dialog = (): Locator => h.page.getByRole('dialog', { name: 'Edit macro' })
const menuItem = (name: RegExp): Locator => h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

/** Walks an open menu: every name but the last is a submenu to open. Each name is looked for in the menu just opened: two of them hold an Audio. */
async function walk(path: RegExp[]): Promise<void> {
  await h.page.waitForSelector('[role="menu"]', { timeout: 5000 })
  for (const [i, name] of path.entries()) {
    const entry = h.page.locator('[role="menu"]').nth(i).locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()
    await expect(entry, `no ${name} in the menu`).toBeVisible()
    if (i < path.length - 1) await entry.hover()
    else await entry.click()
  }
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
}

const onTile = async (name: string, path: RegExp[]): Promise<void> => {
  await tile(name).click({ button: 'right' })
  await walk(path)
}

const card = (index: number): Locator => h.page.locator(`[data-slide-index="${index}"]`).first()

async function showItem(): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } }
    }).__STORE__.getState()
    await store.refreshLibrary()
    store.setActiveItem(id)
  }, ITEM)
  await expect(card(2)).toBeVisible({ timeout: 10_000 })
}

async function openTab(): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: 'Macros' }).click()
  await expect(tab()).toBeVisible()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-177-'))
  h = await launch({ userData })
  const props = (await invoke<{ props?: Prop[] }>(h.page, 'library:parts', ['props'], null)).props ?? []
  cornerTag = props.find((p) => p.name === 'Corner tag')?.id ?? ''
  expect(cornerTag, 'the sample props have no Corner tag').not.toBe('')
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Macros`,
    color: '#8b9cf5',
    tags: [],
    slides: [textSlide(`${P} ONE`), textSlide(`${P} TWO`), textSlide(`${P} THREE`)].map((s, i) => ({ ...s, id: `${P}-s${i}` })),
    createdAt: now,
    updatedAt: now
  })
})

test.afterAll(async () => {
  if (h) await invoke(h.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('the Macros tab is last in the rail, and starts with one empty collection', async () => {
  await goTo(h.page, 'service')
  await expect(h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab')).toHaveText(['Audio', 'Messages', 'Props', 'Stage', 'Timer', 'Macros'])
  await openTab()
  await expect(tab()).toContainText('No macros yet')
  const collection = tab().getByLabel('Collection', { exact: true })
  await expect(collection.locator('option')).toHaveText(['Default collection'])
})

test('+ makes a macro and opens it; the editor saves each change as it is made', async () => {
  await tab().getByRole('button', { name: 'New macro' }).click()
  await expect(dialog()).toBeVisible()
  await expect(tile('Macro')).toBeVisible()
  const name = dialog().getByLabel('Name', { exact: true })
  await expect(name).toHaveValue('Macro')
  await name.fill('Walk in')
  await name.press('Enter')
  await expect.poll(async () => (await macroNamed('Walk in'))?.id ?? null).not.toBeNull()

  await dialog().getByRole('radiogroup', { name: 'Color' }).getByRole('radio', { name: 'Red' }).click()
  await dialog().getByRole('radiogroup', { name: 'Icon' }).getByRole('radio', { name: 'Bell' }).click()
  await dialog().getByLabel('Trigger on startup').check()
  await expect.poll(async () => macroNamed('Walk in')).toMatchObject({ color: '#b91c1c', icon: 'bell', startup: true })

  // Actions, from the same menu a slide's Add action has.
  const add = dialog().getByRole('button', { name: 'Add action', exact: true })
  await add.click()
  await walk([/^Clear›$/, /^All$/])
  await add.click()
  await walk([/^Props›$/, /^Corner tag›$/, /^Show$/])
  await add.click()
  await walk([/^Stage message…$/])
  const prompt = h.page.getByRole('dialog', { name: 'Stage message' })
  await prompt.locator('input').fill(`${P} doors open`)
  await prompt.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(() => kindsOf('Walk in')).toEqual(['clear', 'prop', 'stage-message'])
  await expect(dialog().locator('[data-macro-actions="3"]')).toContainText('Show prop “Corner tag”')

  await dialog().getByRole('button', { name: `Move Stage message “${P} doors open” up` }).click()
  await expect.poll(() => kindsOf('Walk in')).toEqual(['clear', 'stage-message', 'prop'])
  await dialog().getByRole('button', { name: `Remove Stage message “${P} doors open”` }).click()
  await expect.poll(() => kindsOf('Walk in')).toEqual(['clear', 'prop'])

  await dialog().getByRole('button', { name: 'Done' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect(tile('Walk in')).toHaveAttribute('data-macro-startup', 'true')
  await expect(tile('Walk in')).toHaveAttribute('title', 'Walk in · Clear all · Show prop “Corner tag”')
})

test('a click on the tile runs it', async () => {
  await invoke(h.page, 'program:clear')
  expect(await upProps()).toEqual([])
  await tile('Walk in').click()
  await expect.poll(upProps).toEqual([cornerTag])
  await invoke(h.page, 'program:clear')
})

/*
 * Long names ran on over the tiles beside them (user, 21 Dec): the tile was as
 * wide as its name. Two next to each other, at the smallest tiles and the
 * largest.
 */
test('a long name is cut to its own tile, at every tile size', async () => {
  const at = Date.now()
  const names = ['A long macro name for the start of the evening', 'Another long macro name for the end of the evening']
  for (const [i, name] of names.entries()) {
    await invoke(h.page, 'macros:save', { id: `${P}-long-${i}`, name, color: '#1d4ed8', icon: 'bolt', actions: [], startup: false, createdAt: at + i, updatedAt: at + i })
  }
  await expect(tile(names[1])).toBeVisible()
  const size = tab().getByRole('slider')
  const was = await size.inputValue()
  for (const edge of ['min', 'max'] as const) {
    await size.fill((await size.getAttribute(edge))!)
    for (const name of names) {
      const cut = await tile(name).evaluate((el) => {
        const words = el.lastElementChild as HTMLElement
        const pane = el.closest('[data-macros]')!
        return {
          past: words.getBoundingClientRect().right - el.getBoundingClientRect().right,
          before: el.getBoundingClientRect().left - words.getBoundingClientRect().left,
          sideways: pane.scrollWidth - pane.clientWidth
        }
      })
      expect(cut.past, `“${name}” runs past its tile at the ${edge} size`).toBeLessThanOrEqual(0.5)
      expect(cut.before, `“${name}” runs out before its tile at the ${edge} size`).toBeLessThanOrEqual(0.5)
      expect(cut.sideways, 'the pane scrolls sideways').toBeLessThanOrEqual(0)
    }
  }
  await size.fill(was)
  for (const i of [0, 1]) await invoke(h.page, 'macros:delete', `${P}-long-${i}`)
  await expect(tile(names[1])).toHaveCount(0)
})

test('the right-click menu: color, icon, startup, rename, duplicate, a macro in a macro, delete', async () => {
  await onTile('Walk in', [/^Change color›$/, /^Green$/])
  await onTile('Walk in', [/^Change icon›$/, /Star/])
  await onTile('Walk in', [/^Trigger on startup/])
  await expect.poll(async () => macroNamed('Walk in')).toMatchObject({ color: '#15803d', icon: 'star', startup: false })
  await expect(tile('Walk in')).not.toHaveAttribute('data-macro-startup', /.*/)

  await onTile('Walk in', [/^Rename$/])
  const rename = h.page.getByRole('dialog', { name: 'Rename macro' })
  await rename.locator('input').fill('Welcome')
  await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(tile('Welcome')).toBeVisible()

  await onTile('Welcome', [/^Duplicate$/])
  await expect(tile('Welcome copy')).toBeVisible()
  expect(await kindsOf('Welcome copy')).toEqual(['clear', 'prop'])

  // A macro can run another, never itself: the copy's Macro menu lists the original only.
  await tile('Welcome copy').click({ button: 'right' })
  await menuItem(/^Add action›$/).hover()
  await menuItem(/^Macro›$/).hover()
  await expect(menuItem(/^Welcome$/)).toBeVisible()
  await expect(menuItem(/^Welcome copy$/)).toHaveCount(0)
  await menuItem(/^Welcome$/).click()
  await expect.poll(() => kindsOf('Welcome copy')).toEqual(['clear', 'prop', 'macro'])
  const welcome = await macroNamed('Welcome')
  expect((await macroNamed('Welcome copy'))?.actions[2]).toMatchObject({ kind: 'macro', macroId: welcome?.id })

  await onTile('Welcome copy', [/^Delete$/])
  const confirm = h.page.getByRole('dialog', { name: 'Delete “Welcome copy”?' })
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(tile('Welcome copy')).toHaveCount(0)
  expect(await macroNamed('Welcome copy')).toBeUndefined()
})

test('the Live page’s switcher: its keys are in the menu, and one click does them in order', async () => {
  const now = Date.now()
  await invoke(h.page, 'macros:save', { id: `${P}-switch`, name: 'Slides with the lyrics key', color: '#5b8def', icon: 'macro', startup: false, createdAt: now, updatedAt: now, actions: [] })
  await invoke(h.page, 'settings:patch', { stream: { switcher: 'app', auto: { mode: 'off' } } })
  const panel = async (): Promise<StreamState['switcher']> => (await invoke<StreamState>(h.page, 'stream:state')).switcher
  await invoke(h.page, 'stream:command', { kind: 'program', source: 'bars' })
  // A key goes on air only with something in it.
  await invoke(h.page, 'stream:command', { kind: 'dsk', dsk: 0, set: { fill: 'color:1' } })

  await expect(tile('Slides with the lyrics key')).toBeVisible()
  for (const path of [
    [/^Preview›$/, /^Slides$/],
    [/^Transition›$/, /^Wipe$/],
    [/^Auto \(Preview to Program\)$/],
    [/^Key›$/, /^DSK 1›$/, /^On$/],
    [/^Picture in picture›$/, /^Top left$/],
    [/^Super source›$/, /^Four$/],
    [/^Audio›$/, /^Slides›$/, /^On$/]
  ])
    await onTile('Slides with the lyrics key', [/^Add action›$/, /^Switcher›$/, ...path])
  await expect
    .poll(async () => (await macroNamed('Slides with the lyrics key'))?.actions.map(({ id: _id, ...rest }) => rest))
    .toEqual([
      { kind: 'switcher', op: 'preview', source: 'slides' },
      { kind: 'switcher', op: 'style', style: 'wipe' },
      { kind: 'switcher', op: 'auto' },
      { kind: 'switcher', op: 'dsk', index: 0, on: true },
      { kind: 'switcher', op: 'pip', position: 'topLeft' },
      { kind: 'switcher', op: 'super', layout: 'four' },
      { kind: 'switcher', op: 'audio', channel: 'app', mix: 'on' }
    ])
  // An ATEM's own macros are offered only with an ATEM.
  await tile('Slides with the lyrics key').click({ button: 'right' })
  await menuItem(/^Add action›$/).hover()
  await menuItem(/^Switcher›$/).hover()
  await expect(menuItem(/^Fade to black$/)).toBeVisible()
  await expect(menuItem(/^ATEM macro/)).toHaveCount(0)
  await h.page.keyboard.press('Escape')
  await h.page.keyboard.press('Escape')
  await h.page.keyboard.press('Escape')
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)

  await tile('Slides with the lyrics key').click()
  await expect.poll(async () => (await panel()).program).toBe('slides')
  const after = await panel()
  expect(after.transition.style).toBe('wipe')
  expect(after.dsks[0]!.onAir).toBe(true)
  expect(after.keys[0]).toMatchObject({ onAir: true, type: 'dve' })
  expect(after.super!.boxes.filter((b) => b.on)).toHaveLength(4)
  expect(after.audio!.channels.find((c) => c.id === 'app')!.mix).toBe('on')
  await invoke(h.page, 'macros:delete', `${P}-switch`)
})

test('filter, list view and tile size', async () => {
  await tab().getByLabel('Filter macros').fill('zzz')
  await expect(tab()).toContainText('No macros match “zzz”')
  await tab().getByLabel('Filter macros').fill('wel')
  await expect(tile('Welcome')).toBeVisible()
  await tab().getByLabel('Filter macros').fill('')

  await tab().getByRole('button', { name: 'List', exact: true }).click()
  await expect(tile('Welcome')).toContainText('2 actions')
  await expect(tab().getByLabel('Tile size')).toHaveCount(0)
  await tab().getByRole('button', { name: 'Grid', exact: true }).click()
  const before = (await tile('Welcome').boundingBox())?.width ?? 0
  await tab().getByLabel('Tile size').fill('160')
  await expect.poll(async () => (await tile('Welcome').boundingBox())?.width ?? 0).toBeGreaterThan(before)
})

test('collections: new, add to, remove from, move to, and delete keeps the macros', async () => {
  const collection = tab().getByLabel('Collection', { exact: true })
  await tab().getByRole('button', { name: 'Collection options' }).click()
  await walk([/^New collection…$/])
  const made = h.page.getByRole('dialog', { name: 'New collection' })
  await made.locator('input').fill('Sunday')
  await made.getByRole('button', { name: 'Create', exact: true }).click()
  // The new one opens, empty.
  await expect(collection.locator('option:checked')).toHaveText('Sunday')
  await expect(tab()).toContainText('No macros yet')

  await collection.selectOption({ label: 'Default collection' })
  await onTile('Welcome', [/^Add to›$/, /^Sunday$/])
  await expect.poll(() => collectionsOf('Welcome')).toEqual(['Default collection', 'Sunday'])
  await onTile('Welcome', [/^Remove from “Default collection”$/])
  await expect.poll(() => collectionsOf('Welcome')).toEqual(['Sunday'])
  await expect(tile('Welcome')).toHaveCount(0)

  await collection.selectOption({ label: 'Sunday' })
  await expect(tile('Welcome')).toBeVisible()
  // In one collection only, it cannot be removed from it, only moved.
  await tile('Welcome').click({ button: 'right' })
  await expect(menuItem(/^Remove from/)).toHaveCount(0)
  await h.page.keyboard.press('Escape')
  await onTile('Welcome', [/^Move to›$/, /^Default collection$/])
  await expect.poll(() => collectionsOf('Welcome')).toEqual(['Default collection'])
  await expect(tile('Welcome')).toHaveCount(0)

  // Deleting a collection keeps its macros in the others.
  await collection.selectOption({ label: 'Default collection' })
  await onTile('Welcome', [/^Add to›$/, /^Sunday$/])
  await expect.poll(() => collectionsOf('Welcome')).toEqual(['Default collection', 'Sunday'])
  await collection.selectOption({ label: 'Sunday' })
  await tab().getByRole('button', { name: 'Collection options' }).click()
  await walk([/^Delete collection$/])
  await h.page.getByRole('dialog', { name: 'Delete collection “Sunday”?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(collection.locator('option')).toHaveText(['Default collection'])
  expect(await collectionsOf('Welcome')).toEqual(['Default collection'])
  await expect(tile('Welcome')).toBeVisible()
  await tab().getByRole('button', { name: 'Collection options' }).click()
  await expect(menuItem(/^Delete collection$/)).toBeDisabled()
  await h.page.keyboard.press('Escape')
})

test('a slide runs a macro as it goes live: Add action › Macro, and its badge', async () => {
  await showItem()
  await card(1).click({ button: 'right' })
  await walk([/^Add action›$/, /^Macro›$/, /^Welcome$/])
  const welcome = await macroNamed('Welcome')
  const actions = async (): Promise<SlideAction[]> => {
    const got = await invoke<{ items?: Array<{ id: string; slides: Array<{ actions?: SlideAction[] }> }> }>(h.page, 'library:parts', ['items'], null)
    return got.items?.find((i) => i.id === ITEM)?.slides[1]?.actions ?? []
  }
  await expect.poll(actions).toEqual([expect.objectContaining({ kind: 'macro', macroId: welcome?.id })])
  const badge = card(1).locator('[data-slide-actions]')
  await expect(badge.locator('[data-action-badge="macro"]')).toHaveCount(1)
  await expect(badge).toHaveAttribute('title', 'Macro “Welcome”')

  // The same menu offers the switcher and capture too.
  await card(2).click({ button: 'right' })
  await menuItem(/^Add action›$/).hover()
  await menuItem(/^Capture›$/).hover()
  await expect(menuItem(/^Start recording$/)).toBeVisible()
  await menuItem(/^Switcher›$/).hover()
  await expect(menuItem(/^Fade to black$/)).toBeVisible()
  await h.page.keyboard.press('Escape')
  await h.page.keyboard.press('Escape')
  await h.page.keyboard.press('Escape')
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)

  await invoke(h.page, 'program:clear')
  await card(1).click()
  await expect.poll(upProps).toEqual([cornerTag])
  await invoke(h.page, 'program:clear')
})

test('Trigger on startup runs it as the app opens, and only then', async () => {
  await openTab()
  await onTile('Welcome', [/^Trigger on startup/])
  await expect.poll(async () => (await macroNamed('Welcome'))?.startup).toBe(true)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()

  h = await launch({ userData })
  await expect.poll(upProps, { timeout: 15_000 }).toEqual([cornerTag])
  // Once a launch: a window that loads again does not run it twice.
  expect(await invoke<number>(h.page, 'program:runStartupMacros')).toBe(0)
})
