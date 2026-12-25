/**
 * Transition, under the Props tab and under the Messages tab, 24 Dec.
 *
 * There was a slider under both tabs and nothing to say what it was for: it
 * set the length of a fade, the only way a prop or a message could come up,
 * and the two shared it. Each tab has a Transition button now, as in
 * ProPresenter: the types, a preview that plays the one chosen, its length,
 * and the side it comes from.
 *
 * Read off a real output window and a real browser display, because what was
 * chosen is only true once it is drawn there.
 */
import { expect, test, chromium, type Browser, type Locator, type Page } from '@playwright/test'
import { invoke, goTo, launch, type Harness } from './helpers'
import { standardProfile } from './settings-kit'
import { DEFAULT_OVERLAY_TRANSITION, defaultTextStyle } from '../../src/shared/defaults'
import type { Layer, Message, Output, OverlayTransition, ProgramState, Prop, ServerStatus, Settings } from '../../src/shared/types'

let h: Harness
let out: Output
let win: Page
let browser: Browser
const PORT = 20_187
/** Everything this spec writes carries this prefix. */
const P = '187'

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const chosen = async (layer: 'props' | 'messages'): Promise<OverlayTransition> => (await invoke<Settings>(h.page, 'settings:get'))[layer].transition
const choose = (layer: 'props' | 'messages', transition: Partial<OverlayTransition>): Promise<unknown> =>
  invoke(h.page, 'settings:patch', { [layer]: { transition } })

/** A prop in the lower left: 100 to 900 across, 800 to 1000 down. */
const prop = (id: string, more: Partial<Layer> = {}): Prop => ({
  id,
  name: `${P} ${id}`,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  slide: {
    id: `${id}-slide`,
    kind: 'text',
    background: { type: 'none', value: '' },
    transition: { kind: 'none', duration: 0 },
    layers: [
      {
        id: `${id}-words`,
        kind: 'text',
        name: 'Words',
        rect: { x: 100, y: 800, w: 800, h: 200 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text: `${P} words`,
        style: defaultTextStyle({ fontSize: 60, autofit: 'off', align: 'left' }),
        highlights: [],
        linkedKey: null,
        ...more
      } as Layer
    ]
  }
})

const PROP = `${P}-prop`
const MOVES = `${P}-moves`
const MSG = `${P}-msg`

const pane = (): Locator => h.page.locator('[data-right-rail]:visible')
const tab = (name: string): Promise<void> => pane().locator('[role="tab"]', { hasText: name }).click()
const button = (): Locator => pane().getByRole('button', { name: /^Transition: / })
const types = (): Locator => h.page.getByRole('radiogroup', { name: 'Transition' })
const type = (kind: string): Locator => types().locator(`[data-transition="${kind}"]`)
const preview = (): Locator => h.page.locator('[data-transition-preview]')
const slider = (): Locator => h.page.locator('input[aria-label="Duration"]')

/** An entry on the output window: how it is drawn now. */
const entry = (kind: 'prop' | 'message', id: string): Locator => win.locator(`[data-program-${kind}="${id}"]`)
const animation = (el: Locator): Promise<string> => el.evaluate((n) => getComputedStyle(n).animationName)

/** Where the entry's box is, in percent of the picture's width and height, at the start of its move and at the end. The move is over then. */
const travel = (el: Locator): Promise<{ from: { x: number; y: number }; to: { x: number; y: number } }> =>
  el.evaluate((n) => {
    const move = n.getAnimations().find((a) => (a as CSSAnimation).animationName?.startsWith('ov-'))!
    const at = (part: number): { x: number; y: number } => {
      move.pause()
      move.currentTime = Number(move.effect!.getComputedTiming().duration) * part
      const box = n.getBoundingClientRect()
      const picture = n.parentElement!.getBoundingClientRect()
      const percent = (px: number, of: number): number => Math.round((px / of) * 100) || 0
      return { x: percent(box.left - picture.left, picture.width), y: percent(box.top - picture.top, picture.height) }
    }
    const seen = { from: at(0), to: at(1) }
    move.finish()
    return seen
  })

interface Frame {
  name: string
  /** 1 on its way, -1 going back the way it came. */
  rate: number
  /** How far along it is, in ms. */
  at: number
}
/** Films an entry's animation from now on, for something over too soon to be looked at from out here. */
const film = (page: Page, selector: string): Promise<void> =>
  page.evaluate((sel) => {
    const w = window as unknown as { __film?: Frame[]; __filming?: number }
    window.clearInterval(w.__filming)
    const frames: Frame[] = (w.__film = [])
    w.__filming = window.setInterval(() => {
      const move = document.querySelector(sel)?.getAnimations()[0] as CSSAnimation | undefined
      if (move) frames.push({ name: move.animationName, rate: move.playbackRate, at: Number(move.currentTime) })
    }, 10)
  }, selector)
/** It went back by the move it came with, from where it had got to. */
const turnedBack = async (page: Page): Promise<void> => {
  const frames = await page.evaluate(() => (window as unknown as { __film: Frame[] }).__film)
  const on = frames.filter((f) => f.rate === 1)
  const back = frames.filter((f) => f.rate === -1)
  expect([...new Set(frames.map((f) => f.name))], 'the way out starts from its full place, which it never reached').toEqual(['ov-slide-in'])
  expect(back.length, 'it did not turn back').toBeGreaterThan(0)
  const reached = Math.max(0, ...on.map((f) => f.at))
  expect(back[0]!.at, 'it jumped ahead before it went').toBeLessThan(reached + 250)
  expect(back.at(-1)!.at).toBeLessThanOrEqual(back[0]!.at)
}

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  }
  out = await invoke<Output>(h.page, 'program:addOutput', `${P} Hall`, null, { windowed: true })
  await invoke(h.page, 'props:save', prop(PROP))
  await invoke(h.page, 'props:save', prop(MOVES, { motion: { in: [{ effect: 'fade', delay: 0, duration: 300, ease: 'smooth' }], out: [], loop: null } } as never))
  await invoke(h.page, 'messages:save', {
    id: MSG,
    name: `${P} Notice`,
    text: `${P} notice`,
    themeId: 'msgtheme-top-banner',
    dismiss: 'manual',
    values: {},
    createdAt: Date.now(),
    updatedAt: Date.now()
  } satisfies Message)
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => windowFor(out.id) !== null, { timeout: 20_000 }).toBe(true)
  win = windowFor(out.id)!
  await win.waitForLoadState('domcontentloaded')
  await goTo(h.page, 'service')
  await tab('Messages')
})

test.afterEach(async () => {
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await invoke(h.page, 'program:clear').catch(() => undefined)
  await choose('props', DEFAULT_OVERLAY_TRANSITION).catch(() => undefined)
  await choose('messages', DEFAULT_OVERLAY_TRANSITION).catch(() => undefined)
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'server:stop').catch(() => undefined)
    await invoke(h.page, 'program:removeOutput', out.id).catch(() => undefined)
  }
  await h?.close()
})

test('the button says what is chosen, and opens the types with one playing beside them', async () => {
  await expect(button()).toHaveText('Fade, 0.6 s')
  await expect(pane().locator('input[type="range"][aria-label="Transition"]'), 'the old slider').toHaveCount(0)
  await button().click()
  await expect(types().getByRole('radio')).toHaveText(['None', 'Fade', 'Slide', 'Wipe', 'Zoom', 'Blur'])
  await expect(type('fade')).toHaveAttribute('aria-checked', 'true')

  // The preview brings the sample up and takes it away, over and over, the way chosen.
  await expect.poll(() => animation(preview())).toBe('ov-fade-in')
  await expect.poll(() => animation(preview()), { timeout: 5000 }).toBe('ov-fade-out')
  await expect.poll(() => animation(preview()), { timeout: 5000 }).toBe('ov-fade-in')
  // Fade comes from no side.
  await expect(h.page.getByText('From', { exact: true })).toBeHidden()
})

test('a click on a type takes it, for the messages alone, and the list holds still', async () => {
  await button().click()
  const placed = async (): Promise<unknown> => (await type('none').boundingBox())!
  // Where it is once the window has come up.
  await expect.poll(() => types().evaluate((el) => el.closest('[data-popover]')!.getAnimations().length)).toBe(0)
  const before = await placed()
  for (const [kind, label, side] of [
    ['slide', 'Slide', true],
    ['wipe', 'Wipe', true],
    ['zoom', 'Zoom', false],
    ['blur', 'Blur', false]
  ] as const) {
    await type(kind).click()
    await expect.poll(() => chosen('messages').then((t) => t.kind)).toBe(kind)
    await expect(type(kind)).toHaveAttribute('aria-checked', 'true')
    await expect(button()).toHaveText(`${label}, 0.6 s`)
    await expect.poll(() => animation(preview())).toMatch(new RegExp(`^ov-${kind}-(in|out)$`))
    if (side) await expect(h.page.getByText('From', { exact: true })).toBeVisible()
    else await expect(h.page.getByText('From', { exact: true })).toBeHidden()
    expect(await placed(), `the list moved for ${label}`).toEqual(before)
  }
  expect(await chosen('props'), 'the props took the messages’ transition').toEqual(DEFAULT_OVERLAY_TRANSITION)

  // None is a cut: no length to set, and the preview comes and goes at once.
  await type('none').click()
  await expect(button()).toHaveText('None')
  await expect(slider()).toBeHidden()
  await expect.poll(() => animation(preview())).toBe('none')
  expect(await placed(), 'the list moved for None').toEqual(before)

  // The Props tab has its own, still as it was.
  await h.page.keyboard.press('Escape')
  await tab('Props')
  await expect(button()).toHaveText('Fade, 0.6 s')
  await tab('Messages')
  await expect(button()).toHaveText('None')
})

test('its side and its length are kept, and a length is saved once it rests', async () => {
  await button().click()
  await type('slide').click()
  await h.page.getByRole('tab', { name: 'Right', exact: true }).click()
  await expect.poll(() => chosen('messages')).toEqual({ kind: 'slide', side: 'right', duration: 600 })

  await slider().focus()
  for (let i = 0; i < 4; i++) await h.page.keyboard.press('ArrowRight')
  await expect(slider()).toHaveValue('1000')
  await expect(button()).toHaveText('Slide, 1.0 s')
  await expect.poll(() => chosen('messages')).toEqual({ kind: 'slide', side: 'right', duration: 1000 })
})

test('the keys go through the types, Escape closes it, and the next page does not keep it', async () => {
  await button().focus()
  await h.page.keyboard.press('Enter')
  await expect(type('fade'), 'the type chosen has the keys').toBeFocused()
  await h.page.keyboard.press('ArrowDown')
  await expect(type('slide')).toBeFocused()
  await expect.poll(() => chosen('messages').then((t) => t.kind)).toBe('slide')
  await h.page.keyboard.press('ArrowUp')
  await h.page.keyboard.press('ArrowUp')
  await expect.poll(() => chosen('messages').then((t) => t.kind)).toBe('none')
  // At the top there is nowhere further to go.
  await h.page.keyboard.press('ArrowUp')
  await expect(type('none')).toBeFocused()
  await h.page.keyboard.press('Escape')
  await expect(types()).toHaveCount(0)
  await expect(button()).toBeFocused()

  await button().click()
  await expect(types()).toBeVisible()
  await h.page.evaluate(() => window.__STORE__.getState().setScreen('bible'))
  await expect(types(), 'it stayed open over the Bible page').toHaveCount(0)
  await goTo(h.page, 'service')
})

test('a message slides onto the screen from its side, and goes back the same way', async () => {
  await choose('messages', { kind: 'slide', side: 'right', duration: 1500 })
  await invoke(h.page, 'program:showMessage', MSG)
  await expect(entry('message', MSG)).toHaveCount(1, { timeout: 10_000 })
  expect(await animation(entry('message', MSG))).toBe('ov-slide-in')
  expect(await travel(entry('message', MSG)), 'it did not come from the right').toEqual({ from: { x: 100, y: 0 }, to: { x: 0, y: 0 } })

  // Up for longer than it takes to come: it goes by the way out.
  await h.page.waitForTimeout(1600)
  await invoke(h.page, 'program:hideMessage', MSG)
  await expect(entry('message', MSG)).toHaveAttribute('data-leaving', 'true')
  expect(await animation(entry('message', MSG))).toBe('ov-slide-out')
  expect(await travel(entry('message', MSG)), 'it did not go back to the right').toEqual({ from: { x: 0, y: 0 }, to: { x: 100, y: 0 } })
  await expect(entry('message', MSG), 'it was still there after it had gone').toHaveCount(0, { timeout: 6000 })
})

test('one taken down before it is all the way up turns back from where it is', async () => {
  await choose('messages', { kind: 'slide', side: 'right', duration: 5000 })
  await film(win, `[data-program-message="${MSG}"]`)
  await invoke(h.page, 'program:showMessage', MSG)
  await expect(entry('message', MSG)).toHaveCount(1, { timeout: 10_000 })
  await h.page.waitForTimeout(400)
  await invoke(h.page, 'program:hideMessage', MSG)
  await expect(entry('message', MSG)).toHaveCount(0, { timeout: 6000 })
  await turnedBack(win)

  // Taken down at once, before it has moved at all: none of it is seen, let alone all of it.
  await film(win, `[data-program-message="${MSG}"]`)
  await h.page.evaluate((id) => {
    void window.autosermon['program:showMessage'](id)
    void window.autosermon['program:hideMessage'](id)
  }, MSG)
  await h.page.waitForTimeout(1500)
  await expect(entry('message', MSG)).toHaveCount(0)
  const seen = await win.evaluate(() => (window as unknown as { __film: Frame[] }).__film)
  expect(Math.max(0, ...seen.map((f) => f.at)), 'all of it flashed up').toBeLessThan(1500)
})

test('a prop has its own: it comes from just past the edge, while a message is a cut', async () => {
  await choose('props', { kind: 'slide', side: 'bottom', duration: 1500 })
  await choose('messages', { kind: 'none' })
  await invoke(h.page, 'program:showProp', PROP)
  await invoke(h.page, 'program:showMessage', MSG)
  await expect(entry('prop', PROP)).toHaveCount(1, { timeout: 10_000 })
  await expect(entry('message', MSG)).toHaveCount(1, { timeout: 10_000 })
  expect(await animation(entry('message', MSG))).toBe('none')
  // From 760 of 1080 down, with its shadow's room: out of sight after 30% of the screen, not after all of it.
  expect(await travel(entry('prop', PROP))).toEqual({ from: { x: 0, y: 30 }, to: { x: 0, y: 0 } })

  await invoke(h.page, 'program:hideMessage', MSG)
  await expect.poll(async () => (await program()).messages?.length ?? 0).toBe(0)
  await expect(entry('message', MSG), 'a cut left something going').toHaveCount(0, { timeout: 1000 })
})

test('one chosen while a prop is up is not played on it: it goes that way when it comes down', async () => {
  await choose('props', { kind: 'fade', duration: 300 })
  await invoke(h.page, 'program:showProp', PROP)
  const up = entry('prop', PROP)
  await expect(up).toHaveCount(1, { timeout: 10_000 })
  await expect.poll(() => up.evaluate((n) => n.getAnimations()[0]?.playState), { timeout: 5000 }).toBe('finished')

  await choose('props', { kind: 'zoom', duration: 1500 })
  await h.page.waitForTimeout(400)
  expect(await animation(up), 'the prop on screen played the new one').toBe('ov-fade-in')
  expect(await up.evaluate((n) => n.getAnimations()[0]?.playState)).toBe('finished')

  await invoke(h.page, 'program:hideProp', PROP)
  await expect(up).toHaveAttribute('data-leaving', 'true')
  expect(await animation(up)).toBe('ov-zoom-out')
  await expect(up).toHaveCount(0, { timeout: 6000 })
})

test('one whose layers have animations of their own keeps them, and the window says so', async () => {
  await tab('Props')
  await button().click()
  await expect(h.page.getByText('Props with animations use their own')).toBeVisible()
  await type('slide').click()
  await h.page.keyboard.press('Escape')
  await invoke(h.page, 'program:showProp', MOVES)
  await expect(entry('prop', MOVES)).toHaveCount(1, { timeout: 10_000 })
  expect(await animation(entry('prop', MOVES)), 'it slid in as a whole on top of its own animation').toBe('none')
  await tab('Messages')
  await button().click()
  await expect(h.page.getByText('with animations use their own'), 'no message theme has any').toHaveCount(0)
})

test('the browser display brings them up and takes them away the same way', async () => {
  await invoke(h.page, 'settings:patch', { network: { port: PORT }, display: { web: { enabled: true } } })
  expect((await invoke<ServerStatus>(h.page, 'server:start')).running).toBe(true)
  browser = await chromium.launch()
  const display = await browser.newPage({ viewport: { width: 960, height: 540 } })
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const shown = display.locator(`#msgl [data-message="${MSG}"]`)

  await choose('messages', { kind: 'wipe', side: 'left', duration: 1500 })
  await invoke(h.page, 'program:showMessage', MSG)
  await expect(shown).toHaveCount(1, { timeout: 10_000 })
  await expect(shown).toContainText(`${P} notice`)
  expect(await animation(shown)).toBe('ov-wipe-in')

  // Another chosen meanwhile leaves the one that is up alone, and is how it goes.
  await choose('messages', { kind: 'slide', side: 'top', duration: 1500 })
  await h.page.waitForTimeout(600)
  expect(await animation(shown), 'the display played the new one on what is up').toBe('ov-wipe-in')
  await h.page.waitForTimeout(1600)
  await film(display, `#msgl [data-message="${MSG}"]`)
  await invoke(h.page, 'program:hideMessage', MSG)
  await expect(shown).toHaveCount(0, { timeout: 6000 })
  const last = await display.evaluate(() => (window as unknown as { __film: Frame[] }).__film.at(-1))
  expect(last, 'it did not go by the one chosen since').toMatchObject({ name: 'ov-slide-out', rate: 1 })

  // Taken down on its way up, it turns back there too.
  await choose('messages', { kind: 'slide', side: 'top', duration: 5000 })
  await film(display, `#msgl [data-message="${MSG}"]`)
  await invoke(h.page, 'program:showMessage', MSG)
  await expect(shown).toHaveCount(1, { timeout: 10_000 })
  await h.page.waitForTimeout(400)
  await invoke(h.page, 'program:hideMessage', MSG)
  await expect(shown).toHaveCount(0, { timeout: 6000 })
  await turnedBack(display)
})
