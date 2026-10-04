/**
 * Slide actions, as ProPresenter has them: a slide that also clears a layer,
 * puts a background up, shows a prop or a message, drives the timer or speaks
 * to the stage when it goes live.
 *
 * Added through the real right-click menu (Add action ›, Media action…) and
 * the real media picker, then run by sending the slide live the ways a church
 * does: a click on the deck, the LAN API's /output/slide and Next from the API
 * (which is what the phone remote calls). The badge on the card, removal, the
 * slide editor's list, a selection, and a restart on the same profile are all
 * part of it.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { MediaAsset, ProgramState, ServiceItem, SlideAction } from '../../src/shared/types'

let h: Harness
let userData = ''
let asset: MediaAsset

/** Everything this spec writes carries this prefix. */
const P = '102'
const ITEM = `${P}-item`

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upProps = async (): Promise<string[]> => ((await program()).props ?? []).map((p) => p.id)
const liveSlideId = async (): Promise<string | null> => {
  const content = (await program()).content
  return content?.type === 'slide' ? content.slide.id : null
}

/** The item as the library has it on disk, not as the window last drew it. */
const saved = async (): Promise<ServiceItem> => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const item = snap.items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}
const actionsOf = async (index: number): Promise<SlideAction[]> => (await saved()).slides[index]?.actions ?? []

const card = (index: number) => h.page.locator(`[data-slide-index="${index}"]`).first()
const menuItem = (name: RegExp) =>
  h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

/** Right-clicks a slide and walks the menu: every name but the last is a submenu to open. */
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

async function showItem(): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } }
    }).__STORE__.getState()
    await store.refreshLibrary()
    store.setActiveItem(id)
  }, ITEM)
  await expect(card(3)).toBeVisible({ timeout: 10_000 })
}

/** Which cards the grid shows as selected (as spec 21 reads it). */
const selectedNow = (): Promise<number[]> =>
  h.page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-slide-index]'))
      .filter((el) => el.querySelector('[class*="thumbSelected"]'))
      .map((el) => Number(el.getAttribute('data-slide-index')))
  )

/** Ctrl-clicks until exactly these are selected; Ctrl-click toggles and sends nothing live. */
async function multiSelect(indices: number[]): Promise<void> {
  const want = new Set(indices)
  const have = new Set(await selectedNow())
  for (const i of [...want].filter((i) => !have.has(i))) await card(i).click({ modifiers: ['ControlOrMeta'] })
  for (const i of [...have].filter((i) => !want.has(i))) await card(i).click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(selectedNow).toEqual([...want].sort((a, b) => a - b))
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-102-'))
  h = await launch({ userData })

  const dir = mkdtempSync(join(tmpdir(), 'autosermon-102-media-'))
  const file = join(dir, '102-backdrop.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('102')]))
  ;[asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(asset, 'the fixture media did not import').toBeTruthy()

  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Actions`,
    color: '#8b9cf5',
    tags: [],
    slides: [textSlide(`${P} ONE`), textSlide(`${P} TWO`), textSlide(`${P} THREE`), textSlide(`${P} FOUR`)].map(
      (s, i) => ({ ...s, id: `${P}-s${i}` })
    ),
    createdAt: now,
    updatedAt: now
  })
  await showItem()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

test('Media action… picks from the media library, and going live puts it on the media layer', async () => {
  await chooseFromMenu(0, [/^Media action…$/])
  const modal = h.page.getByRole('dialog', { name: 'Choose media' })
  await expect(modal).toBeVisible()
  await modal.locator(`button[title^="${asset.name} ·"]`).click()
  await modal.getByRole('button', { name: 'Choose', exact: true }).click()
  await expect(modal).toHaveCount(0)

  await expect.poll(() => actionsOf(0)).toEqual([expect.objectContaining({ kind: 'media', assetId: asset.id })])

  // The card says so, and the tooltip says what.
  const badge = card(0).locator('[data-slide-actions]')
  await expect(badge).toBeVisible()
  await expect(badge).toHaveAttribute('title', `Media “${asset.name}”`)
  await expect(badge.locator('[data-action-badge="media"]')).toHaveCount(1)
  await expect(card(1).locator('[data-slide-actions]'), 'a slide with no actions has no badge').toHaveCount(0)

  await invoke(h.page, 'program:clear')
  await card(0).click()
  await expect.poll(liveSlideId).toBe(`${P}-s0`)
  await expect.poll(async () => (await program()).media?.assetId ?? null).toBe(asset.id)
})

test('Add action › Clear › Props takes the props down as the slide goes live, and leaves the slide up', async () => {
  await chooseFromMenu(1, [/^Add action›$/, /^Clear›$/, /^Props$/])
  await expect.poll(() => actionsOf(1)).toEqual([expect.objectContaining({ kind: 'clear', target: 'props' })])

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  expect(await upProps()).toEqual(['prop-corner-text'])

  await card(1).click()
  await expect.poll(liveSlideId).toBe(`${P}-s1`)
  await expect.poll(upProps).toEqual([])
})

test('Add action › Props › a prop › Show puts the prop up with the slide', async () => {
  await chooseFromMenu(2, [/^Add action›$/, /^Props›$/, /^Corner tag›$/, /^Show$/])
  await expect.poll(() => actionsOf(2)).toEqual([
    expect.objectContaining({ kind: 'prop', propId: 'prop-corner-text', show: true })
  ])

  await invoke(h.page, 'program:clear')
  await card(2).click()
  await expect.poll(liveSlideId).toBe(`${P}-s2`)
  await expect.poll(upProps).toEqual(['prop-corner-text'])
  await expect(card(2).locator('[data-slide-actions]')).toHaveAttribute('title', 'Show prop “Corner tag”')
})

test('a repaint does not run them: the same slide shown with actions off leaves the props alone', async () => {
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  const slide = (await saved()).slides[1]
  await invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: 1, slide }, { actions: false })
  await expect.poll(liveSlideId).toBe(`${P}-s1`)
  expect(await upProps()).toEqual(['prop-lower-third'])
  await invoke(h.page, 'program:clear')
})

test('/output/slide and Next from the LAN API run the slides’ actions too', async () => {
  await invoke(h.page, 'settings:patch', { network: { port: 19_102, api: { enabled: true, token: '102-api-token' } } })
  const status = await invoke<{ running: boolean; port: number }>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  const base = `http://127.0.0.1:${status.port}/api/v1`
  const post = async (path: string, payload?: unknown): Promise<number> =>
    (
      await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: 'Bearer 102-api-token' },
        body: JSON.stringify(payload ?? {})
      })
    ).status

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  // Slide two clears the props.
  expect(await post('/output/slide', { itemId: ITEM, slideIndex: 1 })).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s1`)
  await expect.poll(upProps).toEqual([])

  // Next is slide three, which shows the corner text: what the phone remote's Next calls.
  expect(await post('/output/next')).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s2`)
  await expect.poll(upProps).toEqual(['prop-corner-text'])

  // And Previous runs slide two's again.
  expect(await post('/output/previous')).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s1`)
  await expect.poll(upProps).toEqual([])

  await invoke(h.page, 'server:stop')
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } })
  await invoke(h.page, 'program:clear')
})

test('Stage message… and Hide stage message speak to the stage screens', async () => {
  await chooseFromMenu(3, [/^Add action›$/, /^Stage message…$/])
  const prompt = h.page.getByRole('dialog', { name: 'Stage message' })
  await expect(prompt).toBeVisible()
  await prompt.locator('input').fill(`${P} WRAP UP`)
  await prompt.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(() => actionsOf(3)).toEqual([expect.objectContaining({ kind: 'stage-message', text: `${P} WRAP UP` })])

  await card(3).click()
  await expect.poll(async () => (await program()).stageMessage?.text ?? null).toBe(`${P} WRAP UP`)

  await chooseFromMenu(2, [/^Add action›$/, /^Hide stage message$/])
  await expect.poll(async () => (await actionsOf(2)).map((a) => a.kind)).toEqual(['prop', 'stage-message'])
  await card(2).click()
  await expect.poll(async () => (await program()).stageMessage ?? null).toBeNull()
  await invoke(h.page, 'program:clear')
})

test('an action added to a selection goes on every slide in it', async () => {
  await multiSelect([0, 1])
  await chooseFromMenu(1, [/^Add action›$/, /^Timer›$/, /^Pause$/])
  await expect.poll(async () => (await actionsOf(0)).some((a) => a.kind === 'timer' && a.op === 'pause')).toBe(true)
  await expect.poll(async () => (await actionsOf(1)).some((a) => a.kind === 'timer' && a.op === 'pause')).toBe(true)
  expect((await actionsOf(2)).some((a) => a.kind === 'timer'), 'a slide outside the selection got it').toBe(false)
  // The badge's tooltip names both of slide one's actions.
  await expect(card(1).locator('[data-slide-actions]')).toHaveAttribute('title', 'Clear props · Pause timer')
})

test('Actions › an action › Remove takes it off, and the badge goes with the last one', async () => {
  // A right-click outside the selection makes that slide the selection, as the other entries expect.
  await chooseFromMenu(2, [/^Actions›$/, /^Hide stage message›$/, /^Remove$/])
  await expect.poll(async () => (await actionsOf(2)).map((a) => a.kind)).toEqual(['prop'])

  await chooseFromMenu(2, [/^Actions›$/, /^Remove all$/])
  await expect.poll(() => actionsOf(2)).toEqual([])
  await expect(card(2).locator('[data-slide-actions]')).toHaveCount(0)
})

test('the slide editor lists a slide’s actions in the Slide tab, each with a remove button', async () => {
  await h.page.evaluate((id) => {
    const store = (window as unknown as { __STORE__: { getState: () => { openEditor: (i: string, n: number) => void } } })
      .__STORE__
    store.getState().openEditor(id, 0)
  }, ITEM)
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(editor).toBeVisible()
  await editor.getByRole('button', { name: 'Slide', exact: true }).click()
  const list = editor.locator('[data-slide-actions-list]')
  await expect(list).toContainText(`Media “${asset.name}”`)
  await expect(list).toContainText('Pause timer')

  await list.getByRole('button', { name: 'Remove Pause timer' }).click()
  await expect(list).not.toContainText('Pause timer')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await actionsOf(0)).map((a) => a.kind)).toEqual(['media'])
  // Saved, so Back closes without asking.
  await editor.locator('button[title="Back (Esc)"]').click()
  await expect(editor).toHaveCount(0)
})

test('actions survive a restart, and still run', async () => {
  const before = await saved()
  await invoke(h.page, 'program:setLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })

  const after = await saved()
  expect(after.slides.map((s) => s.actions ?? [])).toEqual(before.slides.map((s) => s.actions ?? []))
  expect(after.slides[0].actions).toEqual([expect.objectContaining({ kind: 'media', assetId: asset.id })])
  expect(after.slides[1].actions?.map((a) => a.kind)).toEqual(['clear', 'timer'])

  await showItem()
  await expect(card(0).locator('[data-slide-actions]')).toBeVisible()

  await invoke(h.page, 'program:clear')
  await card(0).click()
  await expect.poll(async () => (await program()).media?.assetId ?? null).toBe(asset.id)
})
