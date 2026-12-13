/**
 * A Current or Next slide picture on a stage screen, drawn as the screen it
 * names.
 *
 * Every audience screen has its own theme and look: the room's full screen
 * and a livestream's lower third are the same slide drawn two ways. The
 * picture was always drawn as the first audience screen that is on (8 Oct);
 * it can now name the one it is drawn as, from the inspector's Screen.
 *
 * Two audience screens with themes of two plain colours, and a stage screen
 * with two Current slide pictures, one left to the first screen on and one
 * named; each picture is read for its screen and its colour on the real
 * stage window.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Output, ServiceItem, StageLayout, Theme } from '../../src/shared/types'

let h: Harness
let STAGE: Output
let ROOM: Output
let STREAM: Output
const switchedOff: string[] = []

const P = '152'
const LAYOUT = `${P}-layout`
const RED = 'rgb(200, 30, 30)'
const BLUE = 'rgb(30, 30, 200)'

const editor = (): Locator => h.page.locator('[data-stage-editor]')
const inspector = (): Locator => editor().locator('[data-stage-inspector]')
const savedLayout = async (): Promise<StageLayout | undefined> =>
  (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts.find((l) => l.id === LAYOUT)

async function stageWindow(): Promise<Page> {
  const needle = `output=${encodeURIComponent(STAGE.id)}`
  await expect.poll(() => h.app.windows().some((w) => w.url().includes('projection.html') && w.url().includes(needle)), { timeout: 20_000 }).toBe(true)
  const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))!
  await win.waitForLoadState('domcontentloaded')
  return win
}

/** The background colours painted inside a picture: its slide's, and whatever else fills. */
const coloursIn = (picture: Locator): Promise<string[]> =>
  picture.evaluate((el) => [el, ...Array.from(el.querySelectorAll('*'))].map((n) => getComputedStyle(n).backgroundColor))

const picture = (id: string, win: Page): Locator => win.locator(`[data-stage-object-id="${id}"] [data-stage-picture="current"]`)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  // Nothing opens over the operator's own screens: placeholders are the screens under test.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  const { themes } = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const plain = (id: string, name: string, value: string): Theme => ({
    ...themes[0]!,
    id,
    name,
    system: false,
    background: { type: 'solid', value },
    layers: []
  })
  await invoke(h.page, 'library:saveTheme', plain(`${P}-red`, `${P} Red`, '#c81e1e'))
  await invoke(h.page, 'library:saveTheme', plain(`${P}-blue`, `${P} Blue`, '#1e1ec8'))

  ROOM = await invoke<Output>(h.page, 'program:addOutput', `${P} Room`, null, { windowed: true })
  STREAM = await invoke<Output>(h.page, 'program:addOutput', `${P} Stream`, null, { windowed: true })
  STAGE = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', ROOM.id, { themeId: `${P}-red` })
  await invoke(h.page, 'program:updateOutput', STREAM.id, { themeId: `${P}-blue` })
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage' })
  const box = (id: string, x: number): Record<string, unknown> => ({
    id,
    kind: 'current-slide',
    rect: { x, y: 270, w: 900, h: 506 },
    style: {},
    visible: true
  })
  await invoke(h.page, 'library:saveStageLayout', {
    id: LAYOUT,
    name: `${P} Layout`,
    background: '#000000',
    objects: [box('first-on', 40), box('named', 980)],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await invoke(h.page, 'program:stageLayout', STAGE.id, LAYOUT)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  const { items } = await invoke<{ items: ServiceItem[] }>(h.page, 'library:snapshot')
  const item = items.find((i) => i.slides.length > 0)!
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
  }
  await h?.close()
})

test('a Current slide picture is drawn as the first screen on until it names another', async () => {
  const win = await stageWindow()
  for (const id of ['first-on', 'named']) {
    await expect(picture(id, win)).toHaveAttribute('data-stage-picture-of', ROOM.id)
    await expect.poll(() => coloursIn(picture(id, win))).toContain(RED)
  }
})

test('Screen in the inspector names the screen, and the stage draws it in that screen’s theme', async () => {
  await goTo(h.page, 'service')
  await h.page.evaluate((layoutId) => {
    const S = (window as unknown as { __STORE__: { getState: () => { openStageEditor: (id: string, out: string | null) => void } } }).__STORE__
    S.getState().openStageEditor(layoutId, null)
  }, LAYOUT)
  await expect(editor().locator(`[data-stage-layout="${LAYOUT}"]`)).toHaveAttribute('aria-pressed', 'true')
  await editor().locator('[data-stage-object-row-id="named"] button[title]').last().click()

  const screen = inspector().getByLabel('Screen', { exact: true })
  // Audience screens only: a stage screen has no slide picture of its own to draw.
  const choices = await screen.locator('option').allTextContents()
  expect(choices).toEqual(expect.arrayContaining(['First screen that’s on', `${P} Room · placeholder`, `${P} Stream · placeholder`]))
  expect(choices.some((c) => c.startsWith(`${P} Stage`))).toBe(false)
  await screen.selectOption(STREAM.id)
  await expect(editor().locator('[data-stage-object-row-id="named"]')).toContainText(`Current slide · ${P} Stream`)
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await savedLayout())?.objects.map((o) => [o.id, o.outputId ?? null])).toEqual([
    ['first-on', null],
    ['named', STREAM.id]
  ])
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { closeStageEditor: () => void } } }).__STORE__
    S.getState().closeStageEditor()
  })

  const win = await stageWindow()
  await expect(picture('named', win)).toHaveAttribute('data-stage-picture-of', STREAM.id)
  await expect.poll(() => coloursIn(picture('named', win))).toContain(BLUE)
  expect(await coloursIn(picture('named', win))).not.toContain(RED)
  // The other is left as it was.
  await expect(picture('first-on', win)).toHaveAttribute('data-stage-picture-of', ROOM.id)
  expect(await coloursIn(picture('first-on', win))).not.toContain(BLUE)

  // Named and switched off, it is still drawn as that screen: the picture is of the look, not of the room.
  await invoke(h.page, 'program:updateOutput', STREAM.id, { enabled: false })
  await expect.poll(() => coloursIn(picture('named', win))).toContain(BLUE)
})

test('a named screen that is removed leaves the picture drawn as the first screen on', async () => {
  await invoke(h.page, 'program:removeOutput', STREAM.id)
  const win = await stageWindow()
  await expect(picture('named', win)).toHaveAttribute('data-stage-picture-of', ROOM.id)
  await expect.poll(() => coloursIn(picture('named', win))).toContain(RED)
})
