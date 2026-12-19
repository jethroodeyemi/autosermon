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

const SCREENS = ['Stage', 'Confidence monitor', 'Livestream', 'Audience'] as const
/** The platform's two: stage screens, on a stage layout. */
const STAGE_SCREENS = ['Stage', 'Confidence monitor'] as const
/** The room's and the camera's: audience screens, each with its own themes. */
const AUDIENCE_SCREENS = ['Livestream', 'Audience'] as const

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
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
    // The frame itself too: a screen's own colour (the livestream's green) is painted on it.
    return [frame, ...frame.querySelectorAll('*')]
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

test('sets up the sample screens in one action', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:setupScreens')

  for (const name of SCREENS) {
    const output = outputs.find((o) => o.name === name)
    expect(output, `${name} was not created`).toBeTruthy()
    // Placeholders: the machine setting this up is rarely the one with four
    // monitors on it.
    expect(output!.windowed).toBe(true)
    expect(output!.enabled).toBe(true)
  }

  // The platform's screens are stage screens, on the layout with the slide now and next, and wear no theme.
  for (const name of STAGE_SCREENS) {
    const output = outputs.find((o) => o.name === name)!
    expect(output.role, `${name} is not a stage screen`).toBe('stage')
    expect(output.stageLayoutId).toBe('stage-current-next')
    expect(output.themeId).toBeNull()
  }
  // The room's and the camera's are audience screens, each with its own looks.
  for (const name of AUDIENCE_SCREENS) {
    const output = outputs.find((o) => o.name === name)!
    expect(output.role ?? 'audience', `${name} is not an audience screen`).toBe('audience')
    expect(output.themeId, `${name} has no theme`).toBeTruthy()
    expect(output.scriptureLayoutId, `${name} has no scripture layout`).toBeTruthy()
    expect(output.notesLayoutId, `${name} has no notes layout`).toBeTruthy()
  }
  // The looks are the standard ones; the livestream's green is the screen's, not a theme's.
  const livestream = outputs.find((o) => o.name === 'Livestream')!
  const audience = outputs.find((o) => o.name === 'Audience')!
  expect(livestream.themeId).toBe('theme-lower-third')
  expect(livestream.scriptureLayoutId).toBe('layout-scripture-lower-third')
  expect(livestream.background).toBe('#00b140')
  expect(audience.themeId).toBe('theme-clean')
  expect(audience.scriptureLayoutId).toBe('layout-scripture-upper-half')
  expect(audience.background ?? null).toBeNull()

  // The countdown belongs where somebody is being timed, not in front of the
  // congregation or the camera.
  expect(outputs.find((o) => o.name === 'Stage')!.showTimer).toBe(true)
  expect(outputs.find((o) => o.name === 'Confidence monitor')!.showTimer).toBe(true)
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

test('every screen has a theme, and scripture and AI notes themes, that exist', async () => {
  const snapshot = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const outputs = (await program()).outputs

  for (const name of AUDIENCE_SCREENS) {
    const output = outputs.find((o) => o.name === name)!
    const theme = snapshot.themes.find((t) => t.id === output.themeId)
    expect(theme, `${name} points at a theme that does not exist`).toBeTruthy()

    // Verses and notes are set in themes too, the ones that ship filed in Scripture and AI notes.
    const scripture = snapshot.themes.find((t) => t.id === output.scriptureLayoutId)
    const notes = snapshot.themes.find((t) => t.id === output.notesLayoutId)
    expect(scripture?.categoryId, `${name} scripture theme`).toBe('category-scripture')
    expect(notes?.categoryId, `${name} AI notes theme`).toBe('category-notes')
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
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: saved.id,
    slideIndex: 0,
    slide: saved.slides[0]
  })

  const boxes: Record<string, { top: number; bottom: number; left: number; height: number }> = {}
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })

  // The stage screens paint their stage layout: the words now, in the box for them.
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  for (const name of STAGE_SCREENS) {
    const stageWin = await awaitWindow((await named(name)).id, name)
    await expect
      .poll(() => stageWin.evaluate(() => document.querySelector('[data-stage-object="current-text"]')?.textContent ?? ''))
      .toContain('Sing hallelujah oh my soul will sing')
    if (SHOTS) writeFileSync(join(SHOTS, `${name.toLowerCase().replace(/\s+/g, '-')}.png`), await stageWin.screenshot())
  }

  for (const name of AUDIENCE_SCREENS) {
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

  // Audience wears Clean, which leaves the words where the slide put them: here, the middle.
  expect(Math.abs((boxes.Audience.top + boxes.Audience.bottom) / 2 - 0.5), 'Clean moved the words').toBeLessThan(0.08)

  // Livestream: a lower third, so the camera keeps the rest of the frame.
  expect(boxes.Livestream.top, 'livestream words are not in the lower third').toBeGreaterThan(0.6)
  expect(boxes.Livestream.bottom).toBeLessThan(0.96)
  // And left-aligned, as a lower third is.
  expect(boxes.Livestream.left).toBeLessThan(0.25)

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
   * Everything drawn on the green is in the lower third: the bar, and the
   * theme's gold edge inside it.
   *
   * Anything above it would be keyed away along with the background, so a
   * painted box up the frame means the design has leaked out of its bar —
   * the failure that turns a livestream into a green rectangle.
   */
  const drawn = boxes.filter((b) => b.bg !== 'rgb(0, 177, 64)')
  expect(drawn.length).toBeGreaterThan(0)
  for (const b of drawn) {
    expect(b.top, 'something is drawn above the lower third').toBeGreaterThan(0.6)
    expect(b.bottom).toBeLessThan(0.97)
  }
  const bars = drawn.filter((b) => b.bg.startsWith('rgba(10, 12, 18'))
  expect(bars, 'the lower third has no bar').toHaveLength(1)

  /*
   * The words themselves are opaque.
   *
   * Box opacity fades the glyphs with the bar, and at 72% the green field
   * showed straight through the lyrics: a mint lower third that survives no
   * key at all. The transparency belongs in the bar's colour, not the box.
   */
  expect(bars[0].opacity).toBe(1)
})

test('the green is the screen’s: it stays through a clear and a blackout', async () => {
  const win = await awaitWindow((await named('Livestream')).id, 'Livestream')
  const frameBg = (): Promise<string> =>
    win.evaluate(() => {
      const root = document.querySelector('[data-program-content]')?.parentElement as HTMLElement | null
      return root ? getComputedStyle(root).backgroundColor : ''
    })
  await invoke(h.page, 'program:clear')
  await expect.poll(frameBg).toBe('rgb(0, 177, 64)')
  await invoke(h.page, 'program:blackout', true)
  await expect.poll(frameBg).toBe('rgb(0, 177, 64)')
  await invoke(h.page, 'program:blackout', false)
  // And the audience screen, with no colour of its own, is black.
  const aud = await awaitWindow((await named('Audience')).id, 'Audience')
  expect(
    await aud.evaluate(() => {
      const root = document.querySelector('[data-program-content]')?.parentElement as HTMLElement | null
      return root ? getComputedStyle(root).backgroundColor : ''
    })
  ).toBe('rgb(0, 0, 0)')
})

test('running it again renames an older Back screen rather than adding a fifth screen', async () => {
  const monitor = await named('Confidence monitor')
  await invoke(h.page, 'program:updateOutput', monitor.id, { name: 'Back screen' })
  const outputs = await invoke<Output[]>(h.page, 'program:setupScreens')
  expect(outputs.filter((o) => o.name === 'Back screen')).toHaveLength(0)
  const renamed = outputs.filter((o) => o.name === 'Confidence monitor')
  expect(renamed).toHaveLength(1)
  expect(renamed[0].id, 'the same screen, renamed').toBe(monitor.id)
})

test('only the stage and confidence monitor count down', async () => {
  await invoke(h.page, 'timer:set', { duration: 600 })
  await invoke(h.page, 'timer:start')
  await h.page.waitForTimeout(600)

  // A stage screen's clock reads like a countdown too, so there it is the timer object that is asked.
  const counting = async (name: string): Promise<boolean> => {
    const win = await awaitWindow((await named(name)).id, name)
    return win.evaluate(() => {
      const timer = document.querySelector('[data-stage-timer]')
      return /\d+:\d\d/.test((timer ?? document.body).textContent ?? '')
    })
  }

  expect(await counting('Stage'), 'the stage screen has no countdown').toBe(true)
  expect(await counting('Confidence monitor'), 'the confidence monitor has no countdown').toBe(true)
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

test('a screen still wearing the old Stage theme becomes a stage screen on the next launch', async () => {
  /*
   * The sample setup used to make Stage and Back screen audience screens with
   * a slide theme each. Those themes are gone; a church's screens made that
   * way come back as stage screens, once, and stay that way.
   */
  const old = await invoke<Output>(h.page, 'program:addOutput', '67 Old back screen', null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', old.id, {
    role: 'audience',
    themeId: 'theme-back-screen',
    scriptureLayoutId: 'layout-back-scripture',
    notesLayoutId: 'layout-back-notes',
    enabled: false
  })
  await expect
    .poll(async () => (await invoke<{ display: { outputs: Output[] } }>(h.page, 'settings:get')).display.outputs.find((o) => o.id === old.id)?.themeId)
    .toBe('theme-back-screen')

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })

  const back = (await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.id === old.id)!
  expect(back.role).toBe('stage')
  expect(back.stageLayoutId).toBe('stage-current-next')
  expect(back.themeId).toBeNull()
  expect(back.scriptureLayoutId).toBeNull()
  // Written back, so it is not done again and not undone by the next settings change.
  await expect
    .poll(async () => (await invoke<{ display: { outputs: Output[] } }>(h.page, 'settings:get')).display.outputs.find((o) => o.id === old.id)?.role)
    .toBe('stage')
})
