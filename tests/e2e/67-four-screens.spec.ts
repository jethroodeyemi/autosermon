/**
 * The four screens a church actually runs.
 *
 * Stage, back screen, livestream and audience show the same moment of the
 * service and none of them show it the same way. That is a render-time
 * transform, so this drives four real projection windows and asserts on painted
 * pixels — the geometry of the text, the colour behind it, whether a countdown
 * is there. State would prove nothing about what is on the wall.
 *
 * The things it exists to catch:
 *   - the livestream's green field being painted over, which would key the
 *     whole picture away;
 *   - words drifting below the midline on the audience screen, where a standing
 *     congregation cannot read them;
 *   - the countdown appearing on the screens the congregation and the camera
 *     are looking at.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { Output, ProgramState, ServiceItem, Theme } from '../../src/shared/types'

let h: Harness

const SHOTS = process.env.SHOTS ?? ''

const SCREENS = ['Stage', 'Back screen', 'Livestream', 'Audience'] as const

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs) {
      if (o.windowed) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    await invoke(h.page, 'library:deleteItem', '67-song').catch(() => undefined)
  }
  await h?.close()
})

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

const named = async (name: string): Promise<Output> => {
  const found = (await program()).outputs.find((o) => o.name === name)
  if (!found) throw new Error(`no output named ${name}`)
  return found
}

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string, name: string): Promise<Page> {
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
  throw new Error(`the window for ${name} never opened`)
}

/** The painted box of the slide's words, as a fraction of the canvas. */
async function textBox(
  win: Page
): Promise<{ top: number; bottom: number; left: number; height: number } | null> {
  return win.evaluate(() => {
    const root = document.querySelector('[data-program-content]') as HTMLElement | null
    const frame = root?.parentElement as HTMLElement | null
    if (!root || !frame) return null
    const box = frame.getBoundingClientRect()
    // The deepest element actually holding the words.
    const spans = [...root.querySelectorAll('*')].filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim().length > 3
    )
    if (!spans.length) return null
    const rects = spans.map((el) => el.getBoundingClientRect())
    const top = Math.min(...rects.map((r) => r.top))
    const bottom = Math.max(...rects.map((r) => r.bottom))
    const left = Math.min(...rects.map((r) => r.left))
    return {
      top: (top - box.top) / box.height,
      bottom: (bottom - box.top) / box.height,
      left: (left - box.left) / box.width,
      height: (bottom - top) / box.height
    }
  })
}

/**
 * Every painted box inside the frame, with its colour and where it sits.
 *
 * Read from the elements rather than probed with `elementFromPoint`, which
 * answers about whatever happens to be topmost — an invisible full-frame
 * wrapper, the transition layer — and says nothing about what was painted
 * underneath it.
 */
async function painted(
  win: Page
): Promise<Array<{ bg: string; opacity: number; top: number; bottom: number; left: number; right: number }>> {
  return win.evaluate(() => {
    const root = document.querySelector('[data-program-content]') as HTMLElement | null
    const frame = root?.parentElement as HTMLElement | null
    if (!frame) return []
    const box = frame.getBoundingClientRect()
    return [...frame.querySelectorAll('*')]
      .map((el) => {
        const cs = getComputedStyle(el as HTMLElement)
        const r = el.getBoundingClientRect()
        return {
          bg: cs.backgroundColor,
          opacity: Number(cs.opacity),
          top: (r.top - box.top) / box.height,
          bottom: (r.bottom - box.top) / box.height,
          left: (r.left - box.left) / box.width,
          right: (r.right - box.left) / box.width
        }
      })
      .filter((p) => p.bg && p.bg !== 'rgba(0, 0, 0, 0)' && p.bg !== 'transparent')
  })
}

test.describe.configure({ mode: 'serial' })

test('sets up the four screens in one action', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:setupScreens')

  for (const name of SCREENS) {
    const output = outputs.find((o) => o.name === name)
    expect(output, `${name} was not created`).toBeTruthy()
    // Placeholders: the machine setting this up is rarely the one with four
    // monitors on it.
    expect(output!.windowed).toBe(true)
    expect(output!.enabled).toBe(true)
    expect(output!.themeId, `${name} has no theme`).toBeTruthy()
    expect(output!.scriptureLayoutId, `${name} has no scripture layout`).toBeTruthy()
    expect(output!.notesLayoutId, `${name} has no notes layout`).toBeTruthy()
  }

  // The countdown belongs where somebody is being timed, not in front of the
  // congregation or the camera.
  expect(outputs.find((o) => o.name === 'Stage')!.showTimer).toBe(true)
  expect(outputs.find((o) => o.name === 'Back screen')!.showTimer).toBe(true)
  expect(outputs.find((o) => o.name === 'Livestream')!.showTimer).toBe(false)
  expect(outputs.find((o) => o.name === 'Audience')!.showTimer).toBe(false)
})

test('running it twice does not make eight screens', async () => {
  await invoke(h.page, 'program:setupScreens')
  const outputs = await invoke<Output[]>(h.page, 'program:setupScreens')
  for (const name of SCREENS) {
    expect(outputs.filter((o) => o.name === name)).toHaveLength(1)
  }
})

test('every screen has a theme and layouts that exist', async () => {
  const snapshot = await invoke<{ themes: Theme[]; layouts: Array<{ id: string; target: string }> }>(
    h.page,
    'library:snapshot'
  )
  const outputs = (await program()).outputs

  for (const name of SCREENS) {
    const output = outputs.find((o) => o.name === name)!
    const theme = snapshot.themes.find((t) => t.id === output.themeId)
    expect(theme, `${name} points at a theme that does not exist`).toBeTruthy()

    const scripture = snapshot.layouts.find((l) => l.id === output.scriptureLayoutId)
    const notes = snapshot.layouts.find((l) => l.id === output.notesLayoutId)
    expect(scripture?.target, `${name} scripture layout`).toBe('scripture')
    expect(notes?.target, `${name} notes layout`).toBe('notes')
  }
})

test('each screen paints the same slide in its own place', async () => {
  // A song slide of the shape the choir sheets produce: two lines.
  const slide = textSlide('Sing hallelujah oh my soul will sing\nHallelujah oh my soul will sing')
  const saved = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: '67-song',
    kind: 'song',
    name: '67 Four screens song',
    color: '#e0407a',
    slides: [slide],
    arrangement: null,
    folderId: null,
    themeId: null,
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })

  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: saved.id,
    slideIndex: 0,
    slide: saved.slides[0]
  })

  const boxes: Record<string, { top: number; bottom: number; left: number; height: number }> = {}
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })

  for (const name of SCREENS) {
    const output = await named(name)
    const win = await awaitWindow(output.id, name)
    // Give the fit-to-box pass a frame to settle before measuring.
    await win.waitForTimeout(700)
    const box = await textBox(win)
    expect(box, `${name} painted no words`).toBeTruthy()
    boxes[name] = box!
    if (SHOTS) {
      writeFileSync(
        join(SHOTS, `${name.toLowerCase().replace(/\s+/g, '-')}.png`),
        await win.screenshot()
      )
    }
  }

  // Stage and back screen look alike: that is what the church asked for, and
  // it is the one relationship between two of these screens.
  expect(Math.abs(boxes.Stage.top - boxes['Back screen'].top)).toBeLessThan(0.03)
  expect(Math.abs(boxes.Stage.height - boxes['Back screen'].height)).toBeLessThan(0.03)

  // Audience: entirely above the midline, where a standing congregation can
  // see over the heads in front of them.
  expect(boxes.Audience.bottom, 'audience words fell below the midline').toBeLessThan(0.52)

  // Livestream: a lower third, so the camera keeps the rest of the frame.
  expect(boxes.Livestream.top, 'livestream words are not in the lower third').toBeGreaterThan(0.6)
  expect(boxes.Livestream.bottom).toBeLessThan(0.96)
  // And left-aligned, as a lower third is.
  expect(boxes.Livestream.left).toBeLessThan(0.25)

  // Stage uses more of the frame than either.
  expect(boxes.Stage.height).toBeGreaterThan(boxes.Livestream.height)
})

test('the livestream is a green field with one bar on it', async () => {
  const win = await awaitWindow((await named('Livestream')).id, 'Livestream')
  const boxes = await painted(win)

  // The broadcast chroma green, not pure #00FF00 — cameras oversaturate that
  // and keyers tear holes in it.
  const green = boxes.filter((b) => b.bg === 'rgb(0, 177, 64)')
  expect(green.length, 'the livestream is not painting chroma green').toBeGreaterThan(0)
  // It covers the frame: anything less and the keyer has edges to catch on.
  expect(green.some((b) => b.top <= 0.01 && b.bottom >= 0.99)).toBe(true)

  /*
   * Exactly one thing is drawn on the green, and it is in the lower third.
   *
   * Anything above it would be keyed away along with the background, so a
   * second painted box up the frame means the design has leaked out of its
   * bar — the failure that turns a livestream into a green rectangle.
   */
  const bars = boxes.filter((b) => b.bg !== 'rgb(0, 177, 64)')
  expect(bars).toHaveLength(1)
  expect(bars[0].top).toBeGreaterThan(0.6)
  expect(bars[0].bottom).toBeLessThan(0.97)

  /*
   * The words themselves are opaque.
   *
   * Box opacity fades the glyphs with the bar, and at 72% the green field
   * showed straight through the lyrics: a mint lower third that survives no
   * key at all. The transparency belongs in the bar's colour, not the box.
   */
  expect(bars[0].opacity).toBe(1)
  expect(bars[0].bg).toContain('rgba(8, 12, 20')
})

test('only the stage and back screen count down', async () => {
  await invoke(h.page, 'timer:set', { duration: 600 })
  await invoke(h.page, 'timer:start')
  await h.page.waitForTimeout(600)

  const counting = async (name: string): Promise<boolean> => {
    const win = await awaitWindow((await named(name)).id, name)
    return win.evaluate(() => /\d+:\d\d/.test(document.body.innerText ?? ''))
  }

  expect(await counting('Stage'), 'the stage screen has no countdown').toBe(true)
  expect(await counting('Back screen'), 'the back screen has no countdown').toBe(true)
  expect(await counting('Livestream'), 'the livestream is showing a countdown').toBe(false)
  expect(await counting('Audience'), 'the congregation is watching a countdown').toBe(false)

  await invoke(h.page, 'timer:pause').catch(() => undefined)
})

test('the countdown says what it is counting down', async () => {
  /*
   * A number alone makes the platform work out what is running out. The app is
   * running the order of service and already knows, so the item's name goes
   * above the time.
   */
  const schedule = await invoke<{ id: string; sessions: Array<{ id: string; name: string }> }>(
    h.page,
    'library:saveSchedule',
    {
      id: '67-schedule',
      name: '67 Order of service',
      sessions: [
        { id: '67-s1', name: 'Praise & Worship', duration: 1200, kind: 'praise', triggered: false },
        { id: '67-s2', name: 'The WORD', duration: 1800, kind: 'word', triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
  )
  await invoke(h.page, 'timer:setSchedule', schedule)
  await invoke(h.page, 'timer:startSession', '67-s2')
  await h.page.waitForTimeout(600)

  const win = await awaitWindow((await named('Stage')).id, 'Stage')
  const text = await win.evaluate(() => document.body.innerText ?? '')
  expect(text).toContain('The WORD')

  await invoke(h.page, 'timer:pause').catch(() => undefined)
  await invoke(h.page, 'library:deleteSchedule', '67-schedule').catch(() => undefined)
})
