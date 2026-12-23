/**
 * The slide editor saves by itself (21 Dec 2026).
 *
 * An item's slides are saved a moment after an edit, as ProPresenter saves
 * them, and by every way out of the editor. What is up on the screens is the
 * slide as it went up, so nothing there moves. A theme, a prop and a message
 * theme do reach the screens as they are saved, so those wait for Save, or for
 * the editor to be left. A save that fails says so once and keeps the edit.
 *
 * The window's own close is in 114 and 164, a crash in 138, the reflow editor
 * in 170 and Quick edit in 119. Everything this spec writes carries the
 * prefix 184.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke } from './helpers'
import { Rig, shapeLayer, slideOf, textLayer } from './editor-kit'
import { allSaved, doneButton, edited, moreButton, refuseSaves, sentToSave, unsaved } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { EditorDraftRecord, Output, ProgramState, Prop, ServiceItem, ShapeLayer, StageLayout, StageObject, Theme } from '../../src/shared/types'

const P = 'e184'
const ITEM = `${P}-item`
const OTHER = `${P}-other`
const BOX = `${P}-box`
const THEME = `${P}-theme`
const PROP = `${P}-prop`
const rig = new Rig(P)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await rig.start()
})
test.afterAll(async () => {
  await rig.stop()
})
test.beforeEach(async () => {
  await refuseSaves(rig.h, false)
  await rig.closeEditor()
  await rig.putItem(ITEM, `${P} Item`, [
    slideOf(`${P}-0`, [textLayer(`${P}-words`, 'Amazing words'), shapeLayer(BOX, 'rectangle', { x: 700, y: 700, w: 300, h: 200 })])
  ])
  await rig.putItem(OTHER, `${P} Other`, [slideOf(`${P}-o0`, [shapeLayer(`${P}-other-box`, 'rectangle', { x: 100, y: 100, w: 300, h: 200 })])])
})

const editor = (): Locator => rig.page.locator('[data-screen-label="Slide editor"]')
const pending = (): Locator => editor().getByText('Unsaved changes', { exact: true })
const question = (): Locator => rig.page.getByRole('dialog', { name: 'Discard unsaved changes?' })
const failure = (): Locator => rig.page.locator('[data-toast-stack] [role="status"]').filter({ hasText: 'Could not save. The disk is full.' })
const drafts = (): Promise<EditorDraftRecord[]> => invoke<EditorDraftRecord[]>(rig.page, 'editor:drafts')

const turned = async (id = ITEM, layer = BOX): Promise<number> => (await rig.savedLayer<ShapeLayer>(layer, 0, id)).rotation
/** The box turned in the Layer tab, left picked. */
async function turn(deg: number, layer = BOX): Promise<void> {
  await rig.select(layer)
  await rig.tab('Layer')
  await rig.type(rig.field('Rotation'), String(deg))
}
const done = (): Promise<void> => doneButton(editor()).click()
const discardChanges = async (): Promise<void> => {
  await moreButton(editor()).click()
  await rig.page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await rig.page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard changes', exact: true }).click()
}

/* ------------------------------------------------------ as it is edited */

test('an edit is in the library a moment after it is made, with one write, and the slide that is up stays as it went up', async () => {
  await rig.openEditor(ITEM)
  await expect(edited(editor()), 'an editor just opened says something of saving').toHaveCount(0)
  await rig.show(0, 'Amazing words')
  const up = (await rig.onOutput(BOX)).wrap.transform
  await refuseSaves(rig.h, false)

  await turn(30)
  await expect(edited(editor())).toBeVisible()
  await expect.poll(() => turned(), 'nothing was saved without Save').toBe(30)
  await expect(allSaved(editor())).toBeVisible()
  expect(await sentToSave(rig.h, ITEM), 'one edit was written more than once').toHaveLength(1)
  // It goes without saying: no toast of its own, and nothing kept to recover.
  await expect(rig.page.locator('[data-toast-stack] [role="status"]').filter({ hasText: /^Saved/ })).toHaveCount(0)
  expect(await drafts()).toEqual([])

  // The library's answer to the save is not taken for a change made elsewhere.
  await rig.page.waitForTimeout(600)
  await expect(rig.page.getByText(/changed elsewhere/)).toHaveCount(0)
  await expect(rig.field('Rotation')).toHaveValue('30')

  // The screens: the slide as it went up, until it is put up again.
  const { content } = await invoke<ProgramState>(rig.page, 'program:state')
  expect(content?.type === 'slide' ? (content.slide.layers.find((l) => l.id === BOX) as ShapeLayer).rotation : null, 'the live slide changed').toBe(0)
  expect((await rig.onOutput(BOX)).wrap.transform, 'the audience saw the edit').toBe(up)
  await rig.show(0, 'Amazing words')
  await expect.poll(async () => (await rig.onOutput(BOX)).wrap.transform).not.toBe(up)
})

test('typing is saved when it pauses, not at every letter, and one Undo takes it back and saves that', async () => {
  await rig.openEditor(ITEM)
  await refuseSaves(rig.h, false)
  const notes = editor().getByPlaceholder('Add notes')
  await notes.click()
  await notes.pressSequentially('thirty letters typed in one go', { delay: 50 })
  await expect.poll(async () => (await rig.savedSlide()).notes ?? '').toBe('thirty letters typed in one go')
  expect((await sentToSave(rig.h, ITEM)).length, 'the typing was written as it went').toBeLessThanOrEqual(2)

  await editor().getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(notes).toHaveValue('')
  await expect.poll(async () => (await rig.savedSlide()).notes ?? '', 'the undo was not saved').toBe('')
  await editor().getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(async () => (await rig.savedSlide()).notes ?? '', 'the redo was not saved').toBe('thirty letters typed in one go')
})

test('Discard changes goes back to the last Save, or to how the editor opened', async () => {
  await rig.openEditor(ITEM)
  await turn(10)
  await expect.poll(() => turned()).toBe(10)
  await discardChanges()
  await expect.poll(() => turned(), 'it did not go back to how it was opened').toBe(0)

  await turn(20)
  await rig.save()
  await turn(35)
  await expect.poll(() => turned()).toBe(35)
  await discardChanges()
  await expect.poll(() => turned(), 'it did not go back to the last Save').toBe(20)
  await rig.select(BOX)
  await expect(rig.field('Rotation')).toHaveValue('20')
})

test('a new name given elsewhere meanwhile is kept, and so is the edit', async () => {
  await rig.openEditor(ITEM)
  await turn(15)
  await expect.poll(() => turned()).toBe(15)
  await invoke(rig.page, 'library:saveItem', { ...(await rig.saved(ITEM)), name: `${P} Renamed` } satisfies ServiceItem)
  await rig.store('refreshLibrary')
  await turn(25)
  await expect.poll(() => turned()).toBe(25)
  expect((await rig.saved(ITEM)).name, 'the save put the old name back').toBe(`${P} Renamed`)
})

/* --------------------------------------------------------- on the way out */

test('Done and Escape each save the edit just made, and ask nothing', async () => {
  for (const [i, how] of ['Done', 'Escape'].entries()) {
    await rig.openEditor(ITEM)
    await turn(40 + i)
    if (how === 'Done') await done()
    else {
      // The first lets the layer go, the second leaves.
      await rig.page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
      await rig.page.keyboard.press('Escape')
      await rig.page.keyboard.press('Escape')
    }
    await expect(editor(), how).toHaveCount(0)
    await expect(question(), how).toHaveCount(0)
    expect(await turned(), `${how} lost the edit`).toBe(40 + i)
  }
})

test('opening another item from where the editor is saves the first one, and not over the second', async () => {
  await rig.openEditor(ITEM)
  await turn(50)
  await rig.store('openEditor', OTHER, 0)
  await expect(rig.page.locator(`[data-editor-layer="${P}-other-box"]`)).toBeVisible()
  await expect.poll(() => turned(), 'the first item’s edit was lost').toBe(50)
  const other = await rig.saved(OTHER)
  expect(other.name).toBe(`${P} Other`)
  expect(other.slides[0].layers.map((l) => l.id), 'the first item was written over the second').toEqual([`${P}-other-box`])
  rig.itemId = OTHER
  await turn(5, `${P}-other-box`)
  await expect.poll(() => turned(OTHER, `${P}-other-box`)).toBe(5)
  expect(await turned()).toBe(50)
})

/* ------------------------------------------ what shows as it is saved */

test('a theme on the screens waits for the editor to be left, and Done saves it', async () => {
  const now = Date.now()
  await rig.store('saveTheme', {
    id: THEME,
    name: `${P} Theme`,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle(),
    layers: [shapeLayer(`${P}-bar`, 'rectangle', { x: 100, y: 900, w: 1720, h: 60 })],
    sampleText: 'sample words',
    createdAt: now,
    updatedAt: now
  } satisfies Theme)
  const screens = (await invoke<Output[]>(rig.page, 'program:outputs')).filter((o) => o.enabled)
  const wear = async (themeId: string | null): Promise<void> => {
    for (const { id } of screens) await invoke(rig.page, 'program:updateOutput', id, { themeId })
  }
  await wear(THEME)
  rig.itemId = ITEM
  await rig.show(0, 'Amazing words')
  const bar = async (): Promise<string> => (await rig.onOutput(`${P}-bar`)).wrap.transform
  // The same words were up before, so the theme is what to wait for.
  await expect.poll(() => bar().catch(() => null), 'the screens never took the theme').not.toBeNull()
  const flat = await bar()
  const saved = async (): Promise<number> =>
    ((await rig.snapshot()).themes.find((t) => t.id === THEME)!.layers.find((l) => l.id === `${P}-bar`) as ShapeLayer).rotation

  await rig.store('openThemeEditor', THEME)
  await turn(7, `${P}-bar`)
  await expect(pending()).toBeVisible()
  await rig.page.waitForTimeout(2500) // well past the moment an item would be saved
  await expect(pending(), 'a theme was saved by itself').toBeVisible()
  expect(await saved()).toBe(0)
  expect(await bar(), 'the screens moved while the theme was edited').toBe(flat)

  await done()
  await expect(editor()).toHaveCount(0)
  await expect(question()).toHaveCount(0)
  expect(await saved(), 'Done lost the theme’s edit').toBe(7)
  await expect.poll(bar, 'the screens did not take the saved theme').not.toBe(flat)
  await wear(null)
})

test('a prop that is up changes on the screens when its editor is left', async () => {
  const now = Date.now()
  await invoke(rig.page, 'props:save', {
    id: PROP,
    name: `${P} Prop`,
    slide: slideOf(`${P}-prop-s`, [shapeLayer(`${P}-tag`, 'rectangle', { x: 100, y: 100, w: 300, h: 100 })]),
    createdAt: now,
    updatedAt: now
  } satisfies Prop)
  await rig.store('refreshLibrary', ['props'])
  await invoke(rig.page, 'program:showProp', PROP)
  const up = async (): Promise<number | undefined> =>
    ((await invoke<ProgramState>(rig.page, 'program:state')).props.find((p) => p.id === PROP)?.slide.layers[0] as ShapeLayer | undefined)?.rotation
  await expect.poll(up).toBe(0)

  await rig.store('openOverlayEditor', 'prop', PROP)
  const props = rig.page.locator('[data-screen-label="Props editor"]')
  await turn(12, `${P}-tag`)
  await expect(props.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await rig.page.waitForTimeout(1500)
  expect(await up(), 'the prop changed on the screens while it was edited').toBe(0)
  await doneButton(props).click()
  await expect(props).toHaveCount(0)
  await expect.poll(up, 'the screens did not take the saved prop').toBe(12)
  await invoke(rig.page, 'program:hideProp', PROP).catch(() => undefined)
})

test('the stage layout editor saves on Done and on opening another layout, and Discard changes asks before it lets go', async () => {
  const now = Date.now()
  const layout = (id: string, name: string): StageLayout => ({
    id,
    name,
    background: '#000000',
    objects: [{ id: `${id}-w`, kind: 'text', text: name, rect: { x: 100, y: 100, w: 600, h: 160 }, style: defaultTextStyle(), visible: true } as StageObject],
    createdAt: now,
    updatedAt: now
  })
  const [one, two] = [`${P}-stage-1`, `${P}-stage-2`]
  await invoke(rig.page, 'library:saveStageLayout', layout(one, `${P} Stage one`))
  await invoke(rig.page, 'library:saveStageLayout', layout(two, `${P} Stage two`))
  await rig.store('refreshLibrary', ['stageLayouts'])
  const at = async (id: string): Promise<number> => (await rig.snapshot()).stageLayouts.find((l) => l.id === id)!.objects[0].rect.x
  const stage = rig.page.locator('[data-stage-editor]')
  const nudge = async (id: string): Promise<void> => {
    await stage.locator(`[data-stage-object-row-id="${id}-w"] button[title]`).last().click()
    await rig.page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
    await rig.page.keyboard.press('ArrowRight')
    await expect(unsaved(stage)).toBeVisible()
  }
  const ask = rig.page.getByRole('dialog', { name: 'Discard changes?' })

  await rig.store('openStageEditor', one, null)
  await nudge(one)
  await stage.locator(`[data-stage-layout="${two}"]`).click()
  await expect(stage.locator(`[data-stage-layout="${two}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(ask).toHaveCount(0)
  expect(await at(one), 'opening another layout lost the edit').toBeGreaterThan(100)

  await nudge(two)
  await doneButton(stage).click()
  await expect(stage).toHaveCount(0)
  await expect(ask).toHaveCount(0)
  const kept = await at(two)
  expect(kept, 'Done lost the edit').toBeGreaterThan(100)

  await rig.store('openStageEditor', two, null)
  await nudge(two)
  await moreButton(stage).click()
  await rig.page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await ask.getByRole('button', { name: 'Discard', exact: true }).click()
  // The editor stays, on the layout as it is saved, and leaving it writes nothing.
  await expect(unsaved(stage)).toHaveCount(0)
  await doneButton(stage).click()
  await expect(stage).toHaveCount(0)
  expect(await at(two), 'the edit let go was saved').toBe(kept)
})

/* ------------------------------------------------------ a save that fails */

test('a save that fails says so once and keeps the edit, and the next that can be written writes it all', async () => {
  await rig.openEditor(ITEM)
  await refuseSaves(rig.h, true)
  await turn(60)
  await expect(failure()).toHaveCount(1)
  await expect(pending()).toBeVisible()
  expect(await turned()).toBe(0)

  // Tried again at the next edit, without saying it all over.
  const tries = (await sentToSave(rig.h, ITEM)).length
  await turn(61)
  await expect.poll(async () => (await sentToSave(rig.h, ITEM)).length, 'it was not tried again').toBeGreaterThan(tries)
  await rig.page.waitForTimeout(300)
  expect(await failure().count(), 'the same failure was said twice').toBeLessThanOrEqual(1)
  await expect(rig.page.getByText(/changed elsewhere/)).toHaveCount(0)
  await expect(rig.field('Rotation')).toHaveValue('61')

  await refuseSaves(rig.h, false)
  await rig.select(`${P}-words`)
  await rig.tab('Layer')
  await rig.type(rig.field('Rotation'), '3')
  await expect(allSaved(editor())).toBeVisible()
  expect(await turned(), 'the edit that failed was not written with the next').toBe(61)
  expect((await rig.savedLayer(`${P}-words`)).rotation).toBe(3)
  await expect.poll(async () => (await drafts()).length, 'the edit is saved and still kept to be recovered').toBe(0)
})

test('Discard and close over edits that could not be saved leaves the deck and the editor on the library’s slide', async () => {
  await rig.openEditor(ITEM)
  await refuseSaves(rig.h, true)
  await turn(70)
  await done()
  await expect(question()).toBeVisible()
  await question().getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(rig.field('Rotation')).toHaveValue('70')
  await done()
  await question().getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect(editor()).toHaveCount(0)
  await refuseSaves(rig.h, false)

  const inTheWindow = await rig.page.evaluate(
    ([id, layer]) => {
      const st = (window as unknown as { __STORE__: { getState: () => { items: Array<{ id: string; slides: Array<{ layers: Array<{ id: string; rotation: number }> }> }> } } }).__STORE__.getState()
      return st.items.find((i) => i.id === id)!.slides[0].layers.find((l) => l.id === layer)!.rotation
    },
    [ITEM, BOX] as const
  )
  expect(inTheWindow, 'the deck shows an edit the library does not have').toBe(0)
  await expect.poll(async () => (await drafts()).length).toBe(0)
  await rig.openEditor(ITEM)
  await rig.select(BOX)
  await rig.tab('Layer')
  await expect(rig.field('Rotation')).toHaveValue('0')
  await expect(edited(editor())).toHaveCount(0)
})
