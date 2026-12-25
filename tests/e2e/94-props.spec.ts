/**
 * Props: things that sit above the slides until the operator takes them down.
 *
 * Run against real output windows — two placeholders, so nothing lands full
 * screen on the desk — because the promises here are about what is painted:
 * props above the slide and below the timer, several at once in the order
 * they went up, gone in a blackout, painted only on the screens whose Layers
 * say so, and a scrolling ticker that keeps moving whatever else changes.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { doneButton, saveNow } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { HtmlLayer, MediaAsset, Output, ProgramState, Prop, TextLayer } from '../../src/shared/types'

let h: Harness
let userData = ''
let asset: MediaAsset
let A: Output
let B: Output
/** Monitor outputs switched off for the run, so only the placeholders open windows. */
const switchedOff: string[] = []

/** Everything this spec writes carries this prefix. */
const P = '94'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upIds = async (): Promise<string[]> => ((await program()).props ?? []).map((p) => p.id)

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(150)
  }
  throw new Error(`the window for ${id} never opened`)
}

/** Every run of text a window paints, hidden text excluded. */
const painted = (win: Page): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))

/** Ids of the props a window has on its props layer, bottom to top, fading ones excluded. */
const propsOn = (win: Page): Promise<string[]> =>
  win.evaluate(() =>
    Array.from(document.querySelectorAll('[data-program-prop]:not([data-leaving])')).map(
      (el) => el.getAttribute('data-program-prop') ?? ''
    )
  )

const message = (text: string): unknown => ({ type: 'message', text })

const backdrop = (): unknown => ({ type: 'image', value: '', assetId: asset.id, fit: 'cover' })

/** A prop whose one text box scrolls slowly left across the whole width, once, from in view. */
const slowTicker = (): Prop => {
  const now = Date.now()
  const text: TextLayer = {
    id: `${P}-slow-text`,
    kind: 'text',
    name: 'Ticker',
    rect: { x: 0, y: 900, w: 1920, h: 120 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: `${P} SLOW TICKER `.repeat(12),
    style: defaultTextStyle({ fontSize: 60, autofit: 'off', align: 'left', padding: 0 }),
    highlights: [],
    linkedKey: null,
    scroll: {
      enabled: true,
      direction: 'left',
      speed: 40,
      start: 'visible',
      featherStart: 0,
      featherEnd: 0,
      repeat: false,
      gap: 0,
      joinLines: true,
      separator: '•'
    }
  }
  return {
    id: `${P}-slow`,
    name: `${P} Slow`,
    createdAt: now,
    updatedAt: now,
    slide: {
      id: `${P}-slow-slide`,
      kind: 'text',
      background: { type: 'none', value: '' },
      transition: { kind: 'none', duration: 0 },
      layers: [text]
    }
  }
}

/**
 * Where a prop's ticker stands, in canvas units from the edge of the screen:
 * the track's left edge against the painted stage, scaled back to 1920 wide.
 */
const tickerAt = (win: Page, propId: string): Promise<number | null> =>
  win.evaluate((id) => {
    const holder = document.querySelector(`[data-program-prop="${id}"]:not([data-leaving])`) as HTMLElement | null
    const track = holder?.querySelector('[data-scroll-track]') as HTMLElement | null
    if (!holder || !track) return null
    const stage = holder.getBoundingClientRect()
    return ((track.getBoundingClientRect().left - stage.left) / stage.width) * 1920
  }, propId)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-94-'))
  h = await launch({ userData })
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-94-media-'))
  const file = join(dir, '94-backdrop.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('94')]))
  ;[asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])

  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  A = await invoke<Output>(h.page, 'program:addOutput', `${P} A`, null, { windowed: true })
  B = await invoke<Output>(h.page, 'program:addOutput', `${P} B`, null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(A.id)
  await awaitWindow(B.id)
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
  }
  await h?.close()
})

test('a new profile opens with the sample props', async () => {
  const props = await invoke<Prop[]>(h.page, 'props:list')
  expect(props.map((p) => p.id)).toEqual([
    'prop-announcements',
    'prop-lower-third',
    'prop-corner-text',
    'prop-countdown',
    'prop-website',
    'prop-title-card'
  ])
  expect(props.map((p) => p.name)).toEqual(['Announcement ticker', 'Lower third', 'Corner tag', 'Countdown', 'Website', 'Title card'])
  // And the pane lists them.
  await expect(h.page.locator('[data-rail-pane] [data-prop-tile]')).toHaveCount(6)
})

test('a click in the pane puts a prop up, marks it live, and a second click takes it down', async () => {
  const win = await awaitWindow(A.id)
  const tile = h.page.locator('[data-prop-tile="prop-corner-text"]')
  await tile.click()
  await expect.poll(upIds).toEqual(['prop-corner-text'])
  await expect(tile).toHaveAttribute('data-prop-live', 'true')
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Your church')

  await tile.click()
  await expect.poll(upIds).toEqual([])
  await expect(tile).not.toHaveAttribute('data-prop-live', 'true')
  // It fades out, then it is gone.
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain('Your church')
})

test('a long name is cut to its own tile', async () => {
  const id = `${P}-long`
  await invoke(h.page, 'props:save', { ...slowTicker(), id, name: `${P} Welcome and announcements ticker, along the bottom of the screen` })
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
  const tile = h.page.locator(`[data-prop-tile="${id}"]:visible`)
  await expect(tile).toBeVisible()
  // It ran on under the next tile's name, and the pane scrolled sideways.
  const cut = await tile.evaluate((el) => {
    const name = el.lastElementChild as HTMLElement
    const pane = el.parentElement!.parentElement!
    return { past: name.getBoundingClientRect().right - el.getBoundingClientRect().right, long: name.scrollWidth > name.clientWidth, sideways: pane.scrollWidth - pane.clientWidth }
  })
  expect(cut.long).toBe(true)
  expect(cut.past).toBeLessThanOrEqual(0.5)
  expect(cut.sideways).toBeLessThanOrEqual(0)
  await invoke(h.page, 'props:delete', id)
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
})

test('a prop paints above the slide', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'program:show', message(`${P} UNDER THE PROP`))
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  await expect.poll(() => propsOn(win), { timeout: 10_000 }).toEqual(['prop-lower-third'])

  const order = await win.evaluate(() => {
    const content = document.querySelector('[data-program-content]')
    const prop = document.querySelector('[data-program-prop]')
    if (!content || !prop) return 'missing'
    // Paint order is document order here: nothing sets a z-index.
    return content.compareDocumentPosition(prop) & Node.DOCUMENT_POSITION_FOLLOWING ? 'content < prop' : 'wrong order'
  })
  expect(order).toBe('content < prop')

  await invoke(h.page, 'program:clear')
})

test('several props stack in the order they went up', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  await expect.poll(() => propsOn(win), { timeout: 10_000 }).toEqual(['prop-corner-text', 'prop-lower-third'])

  // Showing one that is up leaves it where it is.
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  expect(await upIds()).toEqual(['prop-corner-text', 'prop-lower-third'])

  // Taken down and put up again, it goes on top.
  await invoke(h.page, 'program:toggleProp', 'prop-corner-text')
  await invoke(h.page, 'program:toggleProp', 'prop-corner-text')
  await expect.poll(() => propsOn(win), { timeout: 10_000 }).toEqual(['prop-lower-third', 'prop-corner-text'])
  await invoke(h.page, 'program:clear')
})

test('a blackout hides the props, marks them held, and they come back as they were', async () => {
  const win = await awaitWindow(A.id)
  const tile = h.page.locator('[data-prop-tile="prop-corner-text"]')
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Your church')

  await invoke(h.page, 'program:blackout', true)
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain('Your church')
  await expect(tile).toHaveAttribute('data-prop-held', 'true')
  expect(await upIds(), 'a blackout hides props; it does not take them down').toEqual(['prop-corner-text'])

  await invoke(h.page, 'program:blackout', false)
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Your church')
  await expect(tile).toHaveAttribute('data-prop-live', 'true')
  await invoke(h.page, 'program:clear')
})

test('Clear takes every layer down; the Props button takes only the props', async () => {
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', message(`${P} CLEAR`))
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:clear')
  let st = await program()
  expect(st.content).toBeNull()
  expect(st.media).toBeNull()
  expect(st.props).toEqual([])

  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', message(`${P} CLEAR ONE`))
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await goTo(h.page, 'service')
  const strip = h.page.locator('[role="toolbar"][aria-label="Clear"]').first()
  // Top to bottom, as the layers stack; lit where something is up.
  await expect(strip.locator('button[data-layer]')).toHaveCount(6)
  expect(await strip.locator('button[data-layer]').evaluateAll((bs) => bs.map((b) => b.getAttribute('data-layer')))).toEqual([
    'audio',
    'messages',
    'props',
    'slide',
    'media',
    'videoInput'
  ])
  await expect(strip.locator('button[data-layer="props"]')).toHaveAttribute('data-up', 'true')
  await expect(strip.locator('button[data-layer="messages"]')).toHaveAttribute('aria-disabled', 'true')
  await strip.locator('button[data-layer="props"]').click()
  await expect.poll(upIds).toEqual([])
  await expect(strip.locator('button[data-layer="props"]')).not.toHaveAttribute('data-up', 'true')
  st = await program()
  expect(st.content, 'Clear props took the slide down too').not.toBeNull()
  expect(st.media?.assetId, 'Clear props took the media down too').toBe(asset.id)
  await invoke(h.page, 'program:clear')
})

test('nothing the app does by itself takes a prop down', async () => {
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:show', message(`${P} AUTO`))
  await invoke(h.page, 'program:clearSlide')
  expect(await upIds()).toEqual(['prop-corner-text'])

  // A verse the app put up, cleared by its own timer.
  await invoke(h.page, 'program:show', message(`${P} HELD`), { holdMs: 400, rank: 'verse' })
  await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  expect(await upIds()).toEqual(['prop-corner-text'])
  await invoke(h.page, 'program:clear')
})

test('F4 clears the props, as ProPresenter’s Clear Props', async () => {
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:show', message(`${P} STAYS`))
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await h.page.keyboard.press('F4')
  await expect.poll(upIds).toEqual([])
  expect((await program()).content, 'F4 is the props layer alone').not.toBeNull()
  await invoke(h.page, 'program:clear')
})

test('each screen paints only the layers it is given', async () => {
  const winA = await awaitWindow(A.id)
  const winB = await awaitWindow(B.id)
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', message(`${P} ROUTED SLIDE`))
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  for (const win of [winA, winB]) await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Your church')

  // Props off on B, from the Layers matrix in Settings › Outputs.
  await h.page.keyboard.press('ControlOrMeta+Comma')
  await h.page.locator('nav[aria-label="Settings sections"] button', { hasText: 'Outputs' }).click()
  const box = h.page.locator(`input[aria-label="Props on ${P} B"]`)
  await expect(box).toBeChecked()
  await box.click()
  await expect.poll(async () => (await program()).outputs.find((o) => o.id === B.id)?.layers.props).toBe(false)
  await expect.poll(() => propsOn(winB), { timeout: 10_000 }).toEqual([])
  expect(await propsOn(winA), 'the other screen lost its prop too').toEqual(['prop-corner-text'])
  await box.click()
  await expect.poll(() => propsOn(winB), { timeout: 10_000 }).toEqual(['prop-corner-text'])

  // Media off on B.
  await invoke(h.page, 'program:updateOutput', B.id, { layers: { media: false } })
  await expect.poll(() => winB.locator('[data-program-media]').count(), { timeout: 10_000 }).toBe(0)
  expect(await winA.locator('[data-program-media]').count()).toBe(1)
  // Only that layer: the patch named one, and the others kept what they were.
  expect((await program()).outputs.find((o) => o.id === B.id)?.layers).toEqual({
    videoInput: true,
    media: false,
    slides: true,
    props: true,
    messages: true
  })

  // Slides off on B.
  await invoke(h.page, 'program:updateOutput', B.id, { layers: { media: true, slides: false } })
  await expect.poll(() => painted(winB), { timeout: 10_000 }).not.toContain(`${P} ROUTED SLIDE`)
  expect(await painted(winA)).toContain(`${P} ROUTED SLIDE`)
  expect(await painted(winB), 'the prop is not on the slide layer').toContain('Your church')

  await invoke(h.page, 'program:updateOutput', B.id, { layers: { slides: true } })
  await invoke(h.page, 'program:clear')
  await goTo(h.page, 'service')
})

test('an animated HTML layer stands still in its card, as it looks once it has come in, and moves on the screens', async () => {
  const win = await awaitWindow(A.id)
  const id = `${P}-badge`
  // It comes in after a second, and a dot goes across it every two.
  const badge: HtmlLayer = {
    id: `${id}-layer`,
    kind: 'html',
    name: 'Badge',
    rect: { x: 100, y: 100, w: 600, h: 300 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    html: '<div class="badge"></div><b class="dot"></b>',
    css: `.badge{width:100%;height:100%;background:#c01030;animation:come .5s linear 1s 1 both}
      .dot{position:absolute;left:0;top:0;width:40px;height:40px;background:#fff;animation:go 2s linear infinite}
      @keyframes come{from{opacity:0}to{opacity:1}}
      @keyframes go{from{transform:translateX(0)}to{transform:translateX(500px)}}`
  }
  const base = slowTicker()
  await invoke(h.page, 'props:save', { ...base, id, name: `${P} Badge`, slide: { ...base.slide, id: `${id}-slide`, layers: [badge] } })
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
  const tile = h.page.locator(`[data-prop-tile="${id}"]:visible`)
  await expect(tile).toBeVisible()
  const look = (page: Page, within: string): Promise<{ playing: number; opacity: string; x: number } | null> =>
    page.evaluate((sel) => {
      const root = Array.from(document.querySelectorAll(`${sel} [data-html-layer]`)).find((el) => el.getClientRects().length > 0)?.shadowRoot
      if (!root) return null
      return {
        playing: root.getAnimations().filter((a) => a.playState === 'running').length,
        opacity: getComputedStyle(root.querySelector('.badge')!).opacity,
        x: Math.round(new DOMMatrix(getComputedStyle(root.querySelector('.dot')!).transform).e)
      }
    }, within)
  // Come in (1.5 s), and nine tenths of a second on: the dot is a fifth of the way across its second round.
  const still = { playing: 0, opacity: '1', x: 100 }
  const card = `[data-prop-tile="${id}"]`
  await expect.poll(() => look(h.page, card)).toEqual(still)
  await h.page.waitForTimeout(700)
  expect(await look(h.page, card)).toEqual(still)
  // Shown again after another tab, its animations start over: held again.
  const rail = h.page.getByRole('tablist', { name: 'Rail' }).filter({ visible: true }).first()
  await rail.getByRole('tab', { name: 'Stage', exact: true }).click()
  await expect(tile).toHaveCount(0)
  await rail.getByRole('tab', { name: 'Props', exact: true }).click()
  await expect.poll(() => look(h.page, card)).toEqual(still)

  await invoke(h.page, 'program:showProp', id)
  const up = `[data-program-prop="${id}"]:not([data-leaving])`
  await expect.poll(async () => (await look(win, up))?.opacity, { timeout: 10_000 }).toBe('1')
  const first = (await look(win, up))!.x
  await expect.poll(async () => (await look(win, up))!.x, { message: 'the layer stands still on the screen' }).not.toBe(first)
  expect((await look(h.page, card))!.playing).toBe(0)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'props:delete', id)
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
})

test('scrolling text moves on the screens, in step on every one', async () => {
  const winA = await awaitWindow(A.id)
  const winB = await awaitWindow(B.id)
  await invoke(h.page, 'program:showProp', 'prop-announcements')
  await expect.poll(() => tickerAt(winA, 'prop-announcements'), { timeout: 10_000 }).not.toBeNull()

  const first = (await tickerAt(winA, 'prop-announcements'))!
  await winA.waitForTimeout(800)
  const later = (await tickerAt(winA, 'prop-announcements'))!
  expect(Math.abs(later - first), 'the ticker stood still').toBeGreaterThan(20)

  // Two screens, read back to back, show the same place in it.
  const [a, b] = await Promise.all([tickerAt(winA, 'prop-announcements'), tickerAt(winB, 'prop-announcements')])
  expect(Math.abs(a! - b!), 'the screens are out of step').toBeLessThan(30)
  await invoke(h.page, 'program:clear')
})

test('a ticker does not start again when the slide changes or the program updates', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'props:save', slowTicker())
  await invoke(h.page, 'program:showProp', `${P}-slow`)
  const at = (await program()).props.find((p) => p.id === `${P}-slow`)!.at
  await expect.poll(() => tickerAt(win, `${P}-slow`), { timeout: 10_000 }).not.toBeNull()
  await win.waitForTimeout(1500)
  const before = (await tickerAt(win, `${P}-slow`))!

  // Everything else changes underneath it.
  await invoke(h.page, 'program:show', message(`${P} NEW SLIDE`))
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:updateOutput', A.id, { background: '#101820' })
  await invoke(h.page, 'timer:start')
  await win.waitForTimeout(1500)
  const after = (await tickerAt(win, `${P}-slow`))!

  // Still going left, from where it was, not from where it began.
  expect(after, 'the ticker went back to its start').toBeLessThan(before - 20)
  // Where the clock it went up on says it should be: 40 canvas px a second.
  const expected = -((Date.now() - at) / 1000) * 40
  expect(Math.abs(after - expected)).toBeLessThan(40)

  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'program:updateOutput', A.id, { background: null })
  await invoke(h.page, 'program:clear')
})

test('the Props editor makes, edits and saves a prop', async () => {
  await h.page.locator('[data-rail-pane] button[aria-label="New prop"]').click()
  const editor = h.page.locator('[data-screen-label="Props editor"]')
  await expect(editor).toBeVisible()
  await expect(editor.locator('header')).toContainText('Props editor')

  await editor.getByRole('button', { name: 'Slide', exact: true }).click()
  await editor.locator('input[aria-label="Prop name"]').fill(`${P} Edited`)

  // The text box scrolls: selecting it opens the Text inspector, with Scrolling at its foot.
  await editor.locator('aside').getByText('Text', { exact: true }).first().click()
  await expect(editor.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await editor.locator('input[aria-label="Scrolling"]').check()
  await editor.getByRole('button', { name: 'Up', exact: true }).click()

  await saveNow(h.page)
  await expect
    .poll(async () => {
      const saved = (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.name === `${P} Edited`)
      const text = saved?.slide.layers.find((l) => l.kind === 'text') as TextLayer | undefined
      return text?.scroll ? `${text.scroll.enabled}:${text.scroll.direction}` : null
    })
    .toBe('true:up')

  await doneButton(editor).click()
  await expect(editor).toHaveCount(0)
  await expect(h.page.locator('[data-rail-pane]')).toContainText(`${P} Edited`)
})

test('the Bible screen has the same pane, and the right column is one size on both screens', async () => {
  const { page } = h
  await goTo(page, 'bible')
  const tile = page.locator('[data-panel-group="bible"] [data-prop-tile="prop-corner-text"]')
  await tile.click()
  await expect.poll(upIds).toEqual(['prop-corner-text'])
  await tile.click()
  await expect.poll(upIds).toEqual([])

  const width = (group: string): Promise<number> =>
    page.locator(`[data-panel-group="${group}"] > [data-panel="rail"]`).evaluate((el) => el.getBoundingClientRect().width)
  // The column's split: the program above (the panel whose height is kept), the props pane below.
  const paneHeight = (): Promise<number> =>
    page.locator('[data-panel-group="railSplit"] > [data-panel="program"]').evaluate((el) => el.getBoundingClientRect().height)

  // Widen the column and deepen the program on the Bible screen, from the keyboard.
  const before = await width('bible')
  const edge = page.locator('[data-panel-group="bible"] > [role="separator"][aria-label="Resize rail panel"]')
  await edge.focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
  await expect.poll(() => width('bible')).toBeCloseTo(before + 40, 0)
  // The handle under the program; the media controls have their own under them.
  const split = page.locator('[data-panel-group="railSplit"] > [role="separator"][aria-label="Resize program panel"]')
  const paneBefore = await paneHeight()
  await split.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect.poll(paneHeight).toBeCloseTo(paneBefore + 30, 0)
  const bibleWidth = await width('bible')
  const bibleHeight = await paneHeight()

  // The Presentation screen shows the same column.
  await goTo(page, 'service')
  await expect.poll(() => width('service')).toBeCloseTo(bibleWidth, 0)
  await expect.poll(paneHeight).toBeCloseTo(bibleHeight, 0)
  const panels = (await invoke<{ panels: Record<string, number[]> }>(page, 'settings:get')).panels
  expect(panels.railWidth?.[0]).toBeCloseTo(bibleWidth, 0)

  // And back the other way.
  const edgeHere = page.locator('[data-panel-group="service"] > [role="separator"][aria-label="Resize rail panel"]')
  await edgeHere.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const serviceWidth = await width('service')
  await goTo(page, 'bible')
  await expect.poll(() => width('bible')).toBeCloseTo(serviceWidth, 0)
  await goTo(page, 'service')
})

test('props are in a backup, come back from it, and survive a restart', async () => {
  const keep = { ...slowTicker(), id: `${P}-keep`, name: `${P} Keep` }
  await invoke(h.page, 'props:save', keep)
  const backup = await invoke<{ canceled: boolean; path: string | null }>(h.page, 'doc:backup')
  expect(backup.path).toBeTruthy()

  await invoke(h.page, 'props:delete', keep.id)
  expect((await invoke<Prop[]>(h.page, 'props:list')).some((p) => p.id === keep.id)).toBe(false)
  await invoke(h.page, 'doc:restore', backup.path)
  expect((await invoke<Prop[]>(h.page, 'props:list')).some((p) => p.id === keep.id), 'the restore left the prop out').toBe(true)

  // A sample the church deletes stays deleted.
  await invoke(h.page, 'props:delete', 'prop-lower-third')

  // Restart on the same profile.
  await invoke(h.page, 'program:setLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })
  const after = await invoke<Prop[]>(h.page, 'props:list')
  expect(after.some((p) => p.id === keep.id && p.name === `${P} Keep`)).toBe(true)
  // The samples came once, and were not laid down again over the church's own.
  expect(after.filter((p) => p.id === 'prop-announcements')).toHaveLength(1)
  expect(after.some((p) => p.id === 'prop-lower-third'), 'a deleted sample came back').toBe(false)
})
