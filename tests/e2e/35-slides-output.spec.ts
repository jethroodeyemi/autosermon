/**
 * Slides and the audience output.
 *
 * The editor already has three specs (13, 16, 21) and the scripture output has
 * one (22). What none of them touch is the rest of what the congregation sees:
 * the other three ProgramContent types, blackout, clear, the four transitions,
 * whether the DisplayLayout the operator *chose* is the one that gets painted,
 * and whether a slide's own text stays inside its box on the projector.
 *
 * So this file works almost entirely against the real projection window — a
 * second Electron BrowserWindow, full size, rendering through the same
 * ProgramView the congregation gets — rather than the operator's preview. Where
 * it asserts "not clipped" it measures painted glyph rectangles against the box
 * that clips them, on all four edges: a check on height alone is what let the
 * scripture-clipping bug ship in the first place (see 22-bible-surface).
 *
 * The editor sections cover the two gestures the other specs skip because they
 * are awkward to drive: HTML5 drag reorder of slides and of layers.
 */
import { expect, test, type Page } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { CANVAS, defaultTextStyle } from '../../src/shared/defaults'
import type {
  DisplayLayout,
  Layer,
  ProgramContent,
  ProgramState,
  ServiceItem,
  Settings,
  Slide,
  TextStyle,
  Theme,
  Verse,
  VerseRef
} from '../../src/shared/types'

let h: Harness
/** The real audience window. Opened once; every output test drives it. */
let out: Page

/** Everything this spec writes to the library carries this prefix (rule 6). */
const P = '35'

/** This spec's own scratch directory, so nothing it reads is shared. */
const SCRATCH = join(tmpdir(), 'autosermon-e2e-35')

test.beforeAll(async () => {
  mkdirSync(SCRATCH, { recursive: true })
  h = await launch()
  out = await openOutput()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    // Remove everything this spec seeded, so a rerun starts clean and no other
    // agent's spec ever sees it.
    const snap = await invoke<{ items: ServiceItem[]; themes: Theme[]; layouts: DisplayLayout[] }>(
      h.page,
      'library:snapshot'
    ).catch(() => null)
    for (const item of snap?.items ?? []) {
      if (item.id.startsWith(P) || item.name.startsWith(P)) {
        await invoke(h.page, 'library:deleteItem', item.id).catch(() => undefined)
        await invoke(h.page, 'library:purgeDeleted', item.id).catch(() => undefined)
      }
    }
    for (const theme of snap?.themes ?? []) {
      if (theme.id.startsWith(P)) await invoke(h.page, 'library:deleteTheme', theme.id).catch(() => undefined)
    }
    for (const layout of snap?.layouts ?? []) {
      if (layout.id.startsWith(P)) await invoke(h.page, 'library:deleteLayout', layout.id).catch(() => undefined)
    }
  }
  await h?.close()
  rmSync(SCRATCH, { recursive: true, force: true })
})

/* ------------------------------------------------------------- harness */

/**
 * Turns the audience output on and hands back its window.
 *
 * `program:setDisplay(null)` first: another spec may have pinned a display id
 * into the same settings file, and a pinned id that has gone opens nothing.
 */
async function openOutput(): Promise<Page> {
  await invoke(h.page, 'program:setDisplay', null)
  await invoke(h.page, 'program:setLive', true)
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = h.app.windows().find((w) => w.url().includes('projection.html'))
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(200)
  }
  throw new Error('the audience output window never opened')
}

/**
 * Puts content on the program and waits for the audience window to settle.
 *
 * `marker` is a string that must appear in the painted text, which is a far
 * better signal than a sleep: it proves the IPC round trip landed *and* that
 * React has committed, before anything is measured.
 */
async function show(content: ProgramContent, marker: string): Promise<void> {
  await invoke(h.page, 'program:show', content)
  await settle(marker)
}

async function settle(marker: string | null): Promise<void> {
  await out.waitForFunction(
    (want) => {
      const root = document.querySelector('[data-program-content]')
      if (!root) return false
      // Nothing painted: a blackout hides what is up rather than taking it down, so it is what is seen that counts.
      const text = (want === null ? (root as HTMLElement).innerText : root.textContent) ?? ''
      if (want === null ? text.trim() !== '' : !text.includes(want)) return false
      // FitText publishes its own state; measuring mid-fit reads a size that
      // was never painted.
      // And the last slide has finished fading out under this one (components/slide/handover.ts).
      if (root.hasAttribute('data-changing')) return false
      return Array.from(document.querySelectorAll('[data-fit]')).every(
        (el) => (el as HTMLElement).dataset.fit === 'settled'
      )
    },
    marker,
    { timeout: 20_000 }
  )
  // Two frames, so the autofit layout effect on slide text layers has committed.
  await out.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  )
}

interface ClipReport {
  box: string
  over: number
  top: number
  right: number
  bottom: number
  left: number
}

/**
 * How far painted text escapes every box that clips it, on all four edges.
 *
 * Anything with `overflow: hidden` inside the program is a clip box: the frame
 * itself, the SlideView, a text layer, a layout region, a FitText. Ink is read
 * from Range rectangles rather than from scrollHeight, because scrollHeight
 * counts line boxes and glyphs escape them — a superscript verse number sits
 * above its line and a descender hangs below.
 */
async function clipOverflow(page: Page): Promise<ClipReport[]> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-program-content]')
    if (!root) return []
    const all = [root, ...Array.from(root.querySelectorAll('*'))]
    const range = document.createRange()
    const found: Array<{
      box: string
      over: number
      top: number
      right: number
      bottom: number
      left: number
    }> = []
    for (const clip of all) {
      const cs = getComputedStyle(clip)
      if (cs.overflowX !== 'hidden' && cs.overflowY !== 'hidden') continue
      const box = clip.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      let top = 0
      let right = 0
      let bottom = 0
      let left = 0
      let seen = 0
      const walk = document.createTreeWalker(clip, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue
        // Words: the space a pre-wrap line breaks at hangs past it and paints nothing.
        for (const word of n.nodeValue.matchAll(/\S+/g)) {
          range.setStart(n, word.index ?? 0)
          range.setEnd(n, (word.index ?? 0) + word[0].length)
          for (const r of Array.from(range.getClientRects())) {
            if (!r.width && !r.height) continue
            seen += 1
            top = Math.max(top, box.top - r.top)
            left = Math.max(left, box.left - r.left)
            right = Math.max(right, r.right - box.right)
            bottom = Math.max(bottom, r.bottom - box.bottom)
          }
        }
      }
      if (!seen) continue
      found.push({
        box: `${clip.tagName}[${Math.round(box.width)}x${Math.round(box.height)}] "${(clip.textContent ?? '')
          .trim()
          .slice(0, 24)}"`,
        over: Math.max(top, right, bottom, left),
        top,
        right,
        bottom,
        left
      })
    }
    return found
  })
}

/** Sub-pixel layout noise, well under the tens of pixels a lost line costs. */
const INK_TOLERANCE = 0.75

async function expectNothingClipped(label: string, tolerance = INK_TOLERANCE): Promise<void> {
  const boxes = await clipOverflow(out)
  expect(boxes.length, `${label}: no painted text was found in the audience window`).toBeGreaterThan(0)
  const worst = boxes.reduce((a, b) => (b.over > a.over ? b : a))
  expect(
    worst.over,
    `${label}: ink escapes ${worst.box} by top ${worst.top.toFixed(1)} right ${worst.right.toFixed(
      1
    )} bottom ${worst.bottom.toFixed(1)} left ${worst.left.toFixed(1)}px`
  ).toBeLessThanOrEqual(tolerance)
}

/** The painted text of the audience window, whitespace-normalised. */
const painted = async (): Promise<string> =>
  (await out.locator('[data-program-content]').innerText()).replace(/\s+/g, ' ').trim()

/* ------------------------------------------------------- test fixtures */

const style = (over: Partial<TextStyle> = {}): TextStyle => defaultTextStyle(over)

const textLayer = (id: string, text: string, over: Record<string, unknown> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: id,
    rect: { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text,
    style: style(),
    highlights: [],
    linkedKey: null,
    ...over
  }) as Layer

const slide = (id: string, layers: Layer[], over: Partial<Slide> = {}): Slide => ({
  id,
  kind: 'text',
  background: { type: 'solid', value: '#101010' },
  transition: { kind: 'fade', duration: 220 },
  layers,
  ...over
})

async function saveItem(id: string, name: string, slides: Slide[]): Promise<ServiceItem> {
  const now = Date.now()
  return invoke<ServiceItem>(h.page, 'library:saveItem', {
    id,
    kind: 'presentation',
    name,
    color: '#8b9cf5',
    slides,
    tags: [],
    createdAt: now,
    updatedAt: now
  } satisfies ServiceItem)
}

const asSlide = (item: ServiceItem, index: number): ProgramContent => ({
  type: 'slide',
  itemId: item.id,
  slideIndex: index,
  slide: item.slides[index]
})

/* ================================================== the four content types */

test.describe('the audience window paints every ProgramContent type', () => {
  test('a slide paints its own layers', async () => {
    const item = await saveItem(`${P}-content`, `${P} content`, [
      slide(`${P}-s0`, [textLayer(`${P}-l0`, 'Come thou fount of every blessing')])
    ])
    await show(asSlide(item, 0), 'Come thou fount')
    expect(await painted()).toBe('Come thou fount of every blessing')
  })

  test('scripture paints the verse, the reference and the translation', async () => {
    const refs = await invoke<VerseRef[]>(h.page, 'bible:parseRef', 'John 3:16')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
    await show({ type: 'scripture', verses, ref: 'John 3:16', translation: 'KJV' }, 'God so loved')

    const text = await painted()
    expect(text).toContain('For God so loved the world')
    expect(text).toContain('John 3:16')
    // showTranslationName is on in the shipped layout, so the abbreviation is
    // painted with the reference rather than dropped.
    expect(text).toContain('(KJV)')
  })

  test('an AI note paints its text, and its type only when the layout asks', async () => {
    const note = {
      id: `${P}-note`,
      text: 'Grace is not earned',
      type: 'point' as const,
      at: Date.now(),
      starred: false,
      shared: false
    }
    await show({ type: 'note', note }, 'Grace is not earned')
    // showNoteType is false on the shipped notes layout.
    expect(await painted()).toBe('Grace is not earned')

    const snap = await invoke<{ layouts: DisplayLayout[] }>(h.page, 'library:snapshot')
    const notes = snap.layouts.find((l) => l.target === 'notes')!
    await invoke(h.page, 'library:saveLayout', { ...notes, showNoteType: true })
    try {
      await out.waitForFunction(
        () => (document.querySelector('[data-program-content]')?.textContent ?? '').includes('point'),
        undefined,
        { timeout: 10_000 }
      )
      // The layout paints the type in upper case, so match the word, not the case.
      expect(await painted()).toMatch(/point/i)
    } finally {
      await invoke(h.page, 'library:saveLayout', notes)
    }
  })

  test('a plain message paints its text', async () => {
    await show({ type: 'message', text: 'The service starts in five minutes' }, 'five minutes')
    expect(await painted()).toBe('The service starts in five minutes')
  })

  test('switching content leaves nothing of the last one behind', async () => {
    await show({ type: 'message', text: 'First message' }, 'First message')
    await show({ type: 'message', text: 'Second message' }, 'Second message')
    const text = await painted()
    expect(text).toBe('Second message')
    expect(text).not.toContain('First')
  })
})

/* ===================================================== a slide's timer layer */

test.describe('a slide’s own timer layer', () => {
  test.afterEach(async () => {
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 0 }).catch(() => undefined)
  })

  test('hh:mm:ss divides out the hours rather than wrapping at a day, and keeps the minus sign past zero', async () => {
    // new Date(seconds*1000).toISOString().slice(11,19) used to read this off a
    // Date, which wraps at 24h (90000s showed as 01:00:00) and has no sign.
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90_000 })
    const item = await saveItem(`${P}-timerhms`, `${P} timer hms`, [
      slide(`${P}-th0`, [
        {
          id: `${P}-th-layer`,
          kind: 'timer',
          name: 'Timer',
          rect: { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          format: 'hms',
          showSessionName: false,
          hideWhenInactive: false,
          onEnd: 'zero',
          onOverrun: 'color',
          style: style()
        } as Layer
      ])
    ])
    await show(asSlide(item, 0), '25:00:00')
    expect(await painted()).toBe('25:00:00')

    // Overrun: a duration already spent, with overrun allowed, reads negative.
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 2, allowOverrun: true })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    await out.waitForFunction(() => (document.querySelector('[data-program-content]')?.textContent ?? '').startsWith('-'), {
      timeout: 15_000
    })
    expect(await painted()).toMatch(/^-00:00:\d{2}$/)
  })

  test('the Timer screen’s "Hide from display" takes a slide’s own timer layer off too', async () => {
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
    const item = await saveItem(`${P}-timerhide`, `${P} timer hide`, [
      slide(`${P}-thd0`, [
        {
          id: `${P}-thd-layer`,
          kind: 'timer',
          name: 'Timer',
          rect: { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          format: 'ms',
          showSessionName: false,
          hideWhenInactive: false,
          onEnd: 'zero',
          onOverrun: 'color',
          style: style()
        } as Layer
      ])
    ])
    await show(asSlide(item, 0), '5:00')
    expect(await painted()).toBe('5:00')

    await invoke(h.page, 'timer:hide', true)
    await expect.poll(painted, { timeout: 10_000 }).toBe('')
    await invoke(h.page, 'timer:hide', false)
    await expect.poll(painted, { timeout: 10_000 }).toBe('5:00')
  })
})

/* ============================================== nothing is ever clipped */

test.describe('nothing painted on the projector is clipped', () => {
  test('a note far longer than its region shrinks instead of overflowing', async () => {
    // The notes region is a lower third: 88% x 18% of the canvas. A paragraph
    // there has to be fitted or it walks straight out of the box.
    const long =
      'The whole point of the sermon this morning is that grace arrives before we have done anything at all to deserve it, and it keeps arriving long after we have done a great deal to deserve the opposite.'
    await show(
      {
        type: 'note',
        note: { id: `${P}-long`, text: long, type: 'summary', at: Date.now(), starred: false, shared: false }
      },
      'grace arrives'
    )
    await expectNothingClipped('a long AI note')
  })

  test('a message far longer than its box shrinks instead of overflowing', async () => {
    const long = Array.from(
      { length: 14 },
      (_, i) => `Announcement line number ${i + 1} of the morning notices`
    ).join(' — ')
    await show({ type: 'message', text: long }, 'Announcement line number 14')
    await expectNothingClipped('a long message')
  })

  /*
   * The slide cases below run with `padding: 0`.
   *
   * Padding has its own defect, isolated in the last test of this block, and
   * leaving it switched on here would make every one of these fail for the
   * same reason and hide whatever else is wrong.
   */
  const noPad = (over: Partial<TextStyle> = {}): TextStyle => style({ padding: 0, ...over })

  test('a slide whose text overruns its box keeps every glyph inside it', async () => {
    // Slide text is fitted by SlideView's own autofit, which is a different
    // implementation from the one scripture uses — and one nothing measured.
    const long = Array.from(
      { length: 22 },
      (_, i) => `Line ${i + 1}: and he spake also this parable unto them`
    ).join('\n')
    const item = await saveItem(`${P}-longslide`, `${P} long slide`, [
      slide(`${P}-ls0`, [textLayer(`${P}-ll0`, long, { style: noPad({ autofit: 'shrink' }) })])
    ])
    await show(asSlide(item, 0), 'Line 22:')
    // 3px, not the usual sub-pixel: centred text spreads the fit's small ink
    // error evenly, and the sharp version of that error is the bottom-aligned
    // case below. What this test is for is the 22 lines, which must shrink
    // rather than run off the bottom of the slide.
    await expectNothingClipped('a slide with 22 lines of text', 3)
  })

  test('a slide with a long unbreakable word keeps it inside the box', async () => {
    /*
     * A single word wider than its box cannot wrap, so only the fit can save
     * it. Scripture's fitter does (22-bible-surface); a slide's has to as
     * well, or the operator sees the word whole in the editor and the
     * congregation sees it cut off.
     *
     * This is the horizontal twin of the bug ProgramView's FitText comment
     * describes: shrinking by `transform: scale()` never reflows, so the run
     * keeps its unscaled layout position at the box's start edge while the
     * scale pulls it towards the box's centre. The painted run ends up exactly
     * as wide as the box and 121px to the right of it.
     */
    const item = await saveItem(`${P}-longword`, `${P} long word`, [
      slide(`${P}-lw0`, [
        textLayer(`${P}-lw1`, 'Antidisestablishmentarianismandthensomemoreofit', { style: noPad() })
      ])
    ])
    await show(asSlide(item, 0), 'Antidisestablishment')
    await expectNothingClipped('an unbreakable word')
  })

  test('a bottom-aligned text layer fits without riding off the top', async () => {
    // Vertical alignment changes the transform origin the fit scales about,
    // which is exactly where the scripture bug lived.
    const long = Array.from({ length: 16 }, (_, i) => `Bottom aligned line ${i + 1}`).join('\n')
    const item = await saveItem(`${P}-bottom`, `${P} bottom aligned`, [
      slide(`${P}-b0`, [
        textLayer(`${P}-b1`, long, {
          style: noPad({ verticalAlign: 'bottom', align: 'right', autofit: 'shrink' })
        })
      ])
    ])
    await show(asSlide(item, 0), 'Bottom aligned line 16')
    /*
     * 2px again, for a reason worth naming: SlideView's fit measures
     * `scrollHeight`, which counts line boxes, and ascenders paint above the
     * first one. Bottom alignment pins the block to the bottom, so that error
     * lands entirely on the top edge — it measures 1.7px here. That is the
     * same mistake as the scripture bug, three orders of magnitude smaller;
     * the version of it that costs whole glyphs is the unbreakable word and
     * the padding, both above. It measures 1.7px when the projector window is
     * 1032px tall and 2.1px when it is 1080 — the error scales with the font —
     * so the allowance is 3px, still nothing anyone could see.
     */
    await expectNothingClipped('a bottom-right aligned block', 3)
  })

  test('padding inside a text box is left empty rather than filled with text', async () => {
    // Padding is the operator's margin: the text is meant to stop short of the
    // edge by that much. It must not be treated as extra room to grow into,
    // because the box clips at its padding edge — anything the fit puts out
    // there is painted straight off the slide.
    const long = Array.from({ length: 16 }, (_, i) => `Padded line ${i + 1}`).join('\n')
    const item = await saveItem(`${P}-padded`, `${P} padded`, [
      slide(`${P}-p0`, [
        textLayer(`${P}-p1`, long, {
          style: style({ padding: 40, verticalAlign: 'bottom', autofit: 'shrink' })
        })
      ])
    ])
    await show(asSlide(item, 0), 'Padded line 16')
    await expectNothingClipped('a text box with 40px of padding')
  })
})

/* ==================================================== autofit modes */

test.describe('the autofit modes the editor offers', () => {
  /**
   * The width of the painted glyphs in the audience window.
   *
   * Measured off the leaf element that actually holds the text, not off the
   * program container: the container is the full width of the window whatever
   * size the text is, so measuring it would report 1920 for everything and
   * compare nothing.
   */
  const inkWidth = async (): Promise<number> =>
    out.evaluate(() => {
      const root = document.querySelector('[data-program-content]')
      if (!root) return 0
      const leaf = Array.from(root.querySelectorAll<HTMLElement>('*')).find(
        (el) => el.children.length === 0 && (el.textContent ?? '').trim().length > 0
      )
      if (!leaf) return 0
      const range = document.createRange()
      range.selectNodeContents(leaf)
      let left = Infinity
      let right = -Infinity
      for (const r of range.getClientRects()) {
        if (!r.width && !r.height) continue
        left = Math.min(left, r.left)
        right = Math.max(right, r.right)
      }
      return right > left ? right - left : 0
    })

  test('"Scale to fit (both)" grows short text; "Shrink only" leaves it alone', async () => {
    // The inspector offers Off / Scale to fit (both) / Shrink only. "Off" is
    // already the do-nothing mode, so "both" has to mean up as well as down or
    // it is "shrink" wearing a second label.
    const item = await saveItem(`${P}-autofit`, `${P} autofit`, [
      slide(`${P}-af0`, [textLayer(`${P}-af1`, 'Grace', { style: style({ autofit: 'shrink' }) })]),
      slide(`${P}-af2`, [textLayer(`${P}-af3`, 'Grace', { style: style({ autofit: 'both' }) })])
    ])

    await show(asSlide(item, 0), 'Grace')
    const shrink = await inkWidth()
    await show(asSlide(item, 1), 'Grace')
    const both = await inkWidth()

    expect(shrink, 'the shrink-only word should paint at its natural size').toBeGreaterThan(0)
    expect(
      both,
      `"Scale to fit (both)" painted "Grace" ${Math.round(both)}px wide — the same as "Shrink only" ` +
        `(${Math.round(shrink)}px) inside a 1728px box, so it never scales up`
    ).toBeGreaterThan(shrink * 1.5)
  })

  test('"Off" really does leave the size fixed', async () => {
    const long = Array.from({ length: 20 }, (_, i) => `Fixed line ${i + 1}`).join('\n')
    const item = await saveItem(`${P}-fixed`, `${P} fixed`, [
      slide(`${P}-fx0`, [textLayer(`${P}-fx1`, long, { style: style({ autofit: 'off', fontSize: 80 }) })])
    ])
    await show(asSlide(item, 0), 'Fixed line 1')
    /*
     * 80 canvas px, painted at whatever scale this screen needs.
     *
     * The canvas is 1920 wide and the window is whatever monitor it landed
     * on, so the expected size is derived rather than assumed — this used to
     * hard-code 80 and passed only while the output happened to open on a
     * 1920-wide screen.
     */
    const { size, scale } = await out.evaluate(() => {
      // The leaf div is the one carrying the font size; its ancestors merely
      // contain the same text and inherit the app's 13px UI size.
      const divs = Array.from(document.querySelectorAll('[data-program-content] div'))
      const hit = divs.find(
        (el) => el.children.length === 0 && (el.textContent ?? '').startsWith('Fixed line 1')
      )
      /*
       * The canvas as painted, not the window: the output fits a 16:9 canvas
       * inside whatever window it has, so on a screen of any other shape the
       * canvas is narrower than the window and this read 76 for 80.
       */
      const canvas = document.querySelector('[data-program-content]')?.getBoundingClientRect().width ?? 0
      return {
        size: hit ? parseFloat(getComputedStyle(hit).fontSize) : 0,
        scale: canvas / 1920
      }
    })
    expect(scale, 'the audience window has no width to scale by').toBeGreaterThan(0)
    expect(size / scale, '"Off" changed the size the slide was authored at').toBeCloseTo(80, 0)
  })
})

/* ==================================================== blackout and clear */

test.describe('blackout and clear', () => {
  test.afterEach(async () => {
    await invoke(h.page, 'program:blackout', false)
  })

  test('blackout blanks the projector but keeps the slide loaded', async () => {
    const item = await saveItem(`${P}-blackout`, `${P} blackout`, [
      slide(`${P}-bo0`, [textLayer(`${P}-bo1`, 'Still loaded behind the black')])
    ])
    await show(asSlide(item, 0), 'Still loaded')

    await invoke(h.page, 'program:blackout', true)
    await settle(null)
    expect(await painted()).toBe('')

    // The content is retained, which is the whole difference from clear.
    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.blackout).toBe(true)
    expect(state.content?.type).toBe('slide')

    // And it comes back without the operator re-sending anything.
    await invoke(h.page, 'program:blackout', false)
    await settle('Still loaded')
    expect(await painted()).toBe('Still loaded behind the black')
  })

  test('blackout hides the timer overlay too', async () => {
    const settings = await invoke<Settings>(h.page, 'settings:patch', {
      display: { timer: { show: true } }
    })
    expect(settings.display.timer.show).toBe(true)
    try {
      await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 754 })
      await show({ type: 'message', text: 'Timer overlay check' }, 'Timer overlay')
      await out.waitForFunction(() => /\d+:\d\d/.test(document.body.innerText), undefined, {
        timeout: 10_000
      })

      await invoke(h.page, 'program:blackout', true)
      await out.waitForFunction(() => !/\d+:\d\d/.test(document.body.innerText), undefined, {
        timeout: 10_000
      })
      expect(await out.evaluate(() => document.body.innerText)).not.toMatch(/\d+:\d\d/)
    } finally {
      await invoke(h.page, 'settings:patch', { display: { timer: { show: false } } })
    }
  })

  test('clear empties the projector and resets the transition', async () => {
    const item = await saveItem(`${P}-clear`, `${P} clear`, [
      slide(`${P}-c0`, [textLayer(`${P}-c1`, 'About to be cleared')], {
        transition: { kind: 'zoom', duration: 900 }
      })
    ])
    await show(asSlide(item, 0), 'About to be cleared')
    expect((await invoke<ProgramState>(h.page, 'program:state')).transition).toEqual({
      kind: 'zoom',
      duration: 900
    })

    await invoke(h.page, 'program:clear')
    await settle(null)

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content).toBeNull()
    // A cleared program must not carry the last slide's 900ms zoom into
    // whatever is sent next.
    expect(state.transition).toEqual({ kind: 'fade', duration: 220 })
  })
})

/* ======================================================== transitions */

test.describe('all four transitions reach the projector', () => {
  const KINDS = [
    { kind: 'none', animation: 'none' },
    { kind: 'fade', animation: 'programFade' },
    { kind: 'slide', animation: 'programSlide' },
    { kind: 'zoom', animation: 'programZoom' }
  ] as const

  test('each kind applies its own animation, at the slide’s own duration', async () => {
    const item = await saveItem(
      `${P}-trans`,
      `${P} transitions`,
      KINDS.map((k, i) =>
        slide(`${P}-t${i}`, [textLayer(`${P}-tl${i}`, `Transition ${k.kind}`)], {
          transition: { kind: k.kind, duration: 480 }
        })
      )
    )

    for (const [i, k] of KINDS.entries()) {
      /*
       * From a clear screen, so there is something to bring in: one slide to
       * the next with only new words carries the box on and animates nothing
       * (components/slide/handover.ts). Slide and Zoom move the whole slide; a
       * Fade fades in its layers. What is read is the first animation to start.
       */
      await invoke(h.page, 'program:clear')
      await out.evaluate(() => {
        const w = window as unknown as { __started?: Array<{ name: string; duration: string }>; __listening?: boolean }
        w.__started = []
        if (w.__listening) return
        w.__listening = true
        document.addEventListener(
          'animationstart',
          (e) => {
            const t = e.target as HTMLElement
            if (!t.closest('[data-program-content]') || e.animationName === 'programFadeOut') return
            w.__started?.push({ name: e.animationName, duration: getComputedStyle(t).animationDuration })
          },
          true
        )
      })
      await show(asSlide(item, i), `Transition ${k.kind}`)
      const css = await out.evaluate(
        () => (window as unknown as { __started?: Array<{ name: string; duration: string }> }).__started?.[0] ?? { name: 'none', duration: '0s' }
      )
      expect(css.name, `${k.kind} should animate with ${k.animation}`).toBe(k.animation)
      if (k.kind !== 'none') expect(css.duration, `${k.kind} duration`).toBe('0.48s')

      // The state the rest of the app reads has to agree with the pixels.
      const state = await invoke<ProgramState>(h.page, 'program:state')
      expect(state.transition).toEqual({ kind: k.kind, duration: 480 })
    }
  })

  test('a zero-length fade schedules no animation at all', async () => {
    const item = await saveItem(`${P}-zero`, `${P} zero`, [
      slide(`${P}-z0`, [textLayer(`${P}-z1`, 'Instant cut')], { transition: { kind: 'fade', duration: 0 } })
    ])
    await show(asSlide(item, 0), 'Instant cut')
    const name = await out.evaluate(
      () => getComputedStyle(document.querySelector('[data-program-content]') as HTMLElement).animationName
    )
    expect(name).toBe('none')
  })
})

/* ============================================ the display layout drives it */

test.describe('the display layout drives the output', () => {
  let shipped: DisplayLayout

  test.beforeAll(async () => {
    const snap = await invoke<{ layouts: DisplayLayout[] }>(h.page, 'library:snapshot')
    shipped = snap.layouts.find((l) => l.target === 'scripture')!
  })

  test.afterEach(async () => {
    await invoke(h.page, 'library:saveLayout', shipped)
    await invoke(h.page, 'settings:patch', { bible: { general: { followReading: true } } })
  })

  /**
   * Where the region holding `text` sits, as a fraction of the canvas.
   *
   * The projector letterboxes the 16:9 canvas inside whatever the display
   * actually is — here a 1920x1032 window, so the canvas is 1834px wide and
   * offset 43px from the left. Absolute pixels would only be asserting the
   * screen this ran on; fractions assert the layout.
   */
  async function regionFraction(text: string): Promise<{ x: number; y: number; w: number }> {
    return out.evaluate((want) => {
      const frame = document.querySelector('[data-program-content]')?.parentElement
      const hit = Array.from(document.querySelectorAll('[data-fit]')).find((el) =>
        (el.textContent ?? '').includes(want)
      )
      if (!frame || !hit) return { x: -1, y: -1, w: -1 }
      const f = frame.getBoundingClientRect()
      const r = hit.getBoundingClientRect()
      return { x: (r.x - f.x) / f.width, y: (r.y - f.y) / f.height, w: r.width / f.width }
    }, text)
  }

  async function showJohn(): Promise<void> {
    const refs = await invoke<VerseRef[]>(h.page, 'bible:parseRef', 'John 3:16')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
    await show({ type: 'scripture', verses, ref: 'John 3:16', translation: 'KJV' }, 'God so loved')
  }

  test('moving a region moves the painted text on the projector', async () => {
    await showJohn()

    await invoke(h.page, 'library:saveLayout', {
      ...shipped,
      regions: shipped.regions.map((r) =>
        r.kind === 'scripture' ? { ...r, rect: { x: 40, y: 4, w: 55, h: 24 } } : r
      )
    })

    // The projection window refetches the library on its own event, so poll
    // rather than read once: a single read races the refetch.
    await expect
      .poll(async () => Math.round((await regionFraction('God so loved')).x * 100), { timeout: 10_000 })
      .toBe(40)
    const box = await regionFraction('God so loved')
    expect(Math.round(box.y * 100), 'the region should be 4% from the top').toBe(4)
    expect(Math.round(box.w * 100), 'the region should be 55% wide').toBe(55)

    // And it still fits inside the smaller box it was just given.
    await settle('God so loved')
    await expectNothingClipped('scripture in a re-positioned region')
  })

  test('a region’s vertical align holds a short verse at its top or its bottom', async () => {
    const verses: Verse[] = [
      { ref: 'Test 1:1', bookIndex: 0, book: 'Test', chapter: 1, verse: 1, text: 'line one of verse A', translation: 'KJV' }
    ]
    await show({ type: 'scripture', verses, ref: 'Test 1:1', translation: 'KJV' }, 'line one of verse A')

    /** Where the verse's words sit in their region: empty space above and below, as fractions of its height. */
    const where = (): Promise<string> =>
      out.evaluate(() => {
        const fit = Array.from(document.querySelectorAll<HTMLElement>('[data-fit]')).find((el) =>
          (el.textContent ?? '').includes('line one of verse A')
        )
        const words = fit?.firstElementChild
        if (!fit || !words || fit.dataset.fit !== 'settled') return 'unsettled'
        const f = fit.getBoundingClientRect()
        const w = words.getBoundingClientRect()
        const above = (w.top - f.top) / f.height
        const below = (f.bottom - w.bottom) / f.height
        if (above < 0.06 && below > 0.5) return 'top'
        if (below < 0.06 && above > 0.5) return 'bottom'
        if (Math.abs(above - below) < 0.06) return 'middle'
        return `above ${above.toFixed(2)}, below ${below.toFixed(2)}`
      })

    // A tall region, as the shipped Left aligned layout's scripture is, and a one-line verse in it.
    for (const verticalAlign of ['top', 'bottom', 'middle'] as const) {
      await invoke(h.page, 'library:saveLayout', {
        ...shipped,
        regions: shipped.regions.map((r) =>
          r.kind === 'scripture'
            ? { ...r, rect: { x: 10, y: 10, w: 80, h: 70 }, style: { ...r.style, verticalAlign } }
            : r
        )
      })
      await expect.poll(where, { timeout: 10_000, message: `Vertical align ${verticalAlign}` }).toBe(verticalAlign)
    }
    await expectNothingClipped('a short verse held at its region’s edge')
  })

  test('hiding a region takes it off the output', async () => {
    await showJohn()
    expect(await painted()).toContain('John 3:16')

    await invoke(h.page, 'library:saveLayout', {
      ...shipped,
      regions: shipped.regions.map((r) => (r.kind === 'reference' ? { ...r, visible: false } : r))
    })
    // `painted()` reads innerText, so a region hidden with display:none really
    // is gone; textContent would still report it.
    await expect.poll(painted, { timeout: 10_000 }).not.toContain('John 3:16')
    expect(await painted(), 'only the reference was hidden').toContain('For God so loved')
  })

  test('every verse-number style is honoured', async () => {
    const refs = await invoke<VerseRef[]>(h.page, 'bible:parseRef', 'John 3:16-17')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
    expect(verses.length).toBe(2)
    // Two verses on the screen at once: a passage goes up whole only with one verse at a time off.
    await invoke(h.page, 'settings:patch', { bible: { general: { followReading: false } } })

    /** Superscript numbers get their own element; inline ones do not. */
    const marks = (): Promise<{ sup: number; text: string }> =>
      out.evaluate(() => ({
        sup: document.querySelectorAll('[data-program-content] sup').length,
        text: (document.querySelector('[data-program-content]') as HTMLElement)?.innerText ?? ''
      }))

    for (const [kind, numbered] of [
      ['superscript', true],
      ['inline', true],
      ['hidden', false]
    ] as const) {
      await invoke(h.page, 'library:saveLayout', {
        ...shipped,
        verseNumberStyle: kind,
        showVerseNumber: true
      })
      await invoke(h.page, 'program:clear')
      await show({ type: 'scripture', verses, ref: 'John 3:16-17', translation: 'KJV' }, 'God so loved')

      // Two verses, so 17 is numbered whenever numbering is on. The reference
      // "John 3:16-17" is painted in its own region, so match the number where
      // the verse text is rather than anywhere on screen. Both facts are polled
      // together: the projector refetches the layout on its own event, and
      // reading one of them early would pass against the previous style.
      await expect
        .poll(
          async () => {
            const m = await marks()
            return { superscript: m.sup > 0, numbered: /(^|[^\d:-])17\s*For God sent/.test(m.text) }
          },
          { timeout: 10_000 }
        )
        .toEqual({ superscript: kind === 'superscript', numbered })
    }
  })

  test('turning the translation name off takes it off the output', async () => {
    await invoke(h.page, 'library:saveLayout', { ...shipped, showTranslationName: false })
    await invoke(h.page, 'program:clear')
    await showJohn()
    await expect.poll(painted, { timeout: 10_000 }).not.toContain('(KJV)')
    expect(await painted()).toContain('John 3:16')
  })

  test('the scripture layout chosen in Settings is the one the projector uses', async () => {
    // The browser display theme picks between saved
    // scripture layouts, and the LAN browser display honours it. The projector
    // has to agree, or the operator's choice only reaches half the audience.
    const alt: DisplayLayout = {
      ...shipped,
      id: `${P}-alt-scripture`,
      name: `${P} alternate scripture`,
      regions: shipped.regions.map((r) =>
        r.kind === 'scripture' ? { ...r, rect: { x: 50, y: 6, w: 45, h: 20 } } : { ...r, visible: false }
      )
    }
    await invoke(h.page, 'library:saveLayout', alt)
    const before = await invoke<Settings>(h.page, 'settings:get')
    await invoke(h.page, 'settings:patch', { display: { scriptureLayoutId: alt.id } })

    try {
      await invoke(h.page, 'program:clear')
      await showJohn()
      await expect
        .poll(async () => Math.round((await regionFraction('God so loved')).x * 100), { timeout: 10_000 })
        .toBe(50)
    } finally {
      await invoke(h.page, 'settings:patch', {
        display: { scriptureLayoutId: before.display.scriptureLayoutId }
      })
      await invoke(h.page, 'library:deleteLayout', alt.id)
    }
  })
})

/* ==================================================== editor: drag reorder */

test.describe('drag reorder', () => {
  test.beforeEach(async () => {
    await h.page.evaluate(() => window.__STORE__.getState().closeOverlays())
    await h.page.waitForTimeout(150)
  })

  test.afterEach(async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ editorOpen: false }))
    await h.page.waitForTimeout(150)
  })

  /** Opens the editor on the seeded item whose slides all have distinct labels. */
  async function openEditor(): Promise<void> {
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const target = items.find((i) => i.slides.length >= 3 && i.slides.some((s) => s.title))!
    await h.page.evaluate(
      (id) => window.__STORE__.getState().setOverlay({ editorOpen: true, editorItemId: id }),
      target.id
    )
    await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
  }

  /**
   * Drives an HTML5 drag with real DragEvents.
   *
   * Playwright's mouse cannot start a native drag here, and the rows read
   * `dataTransfer` and `clientY` in their handlers, so the events have to carry
   * both. `after` picks which half of the target row is aimed at, which is what
   * the drop indicator keys on.
   */
  async function dragRow(rows: string, from: number, to: number, after: boolean): Promise<void> {
    const list = h.page.locator(rows)
    const dt = await h.page.evaluateHandle(() => new DataTransfer())
    await list.nth(from).dispatchEvent('dragstart', { dataTransfer: dt })
    const box = (await list.nth(to).boundingBox())!
    await list.nth(to).dispatchEvent('dragover', {
      dataTransfer: dt,
      clientX: box.x + box.width / 2,
      clientY: box.y + (after ? box.height - 2 : 2)
    })
    await list.nth(to).dispatchEvent('drop', { dataTransfer: dt })
    await h.page.waitForTimeout(250)
  }

  /** Slide rows carry their own title, so no hashed class name is needed. */
  const SLIDE_ROWS = 'div[class*="_slideRow_"]'
  const slideLabels = (): Promise<string[]> =>
    h.page.locator(`${SLIDE_ROWS} [class*="slideRowLabel"]`).allInnerTexts()

  test('dragging a slide row rewrites the deck order, and undo puts it back', async () => {
    await openEditor()
    const before = await slideLabels()
    expect(before.length).toBeGreaterThanOrEqual(3)

    // First slide to the very bottom.
    await dragRow(SLIDE_ROWS, 0, before.length - 1, true)
    const after = await slideLabels()
    expect(after, 'the dragged slide should be last now').toEqual([...before.slice(1), before[0]])

    await h.page.keyboard.press('ControlOrMeta+z')
    await h.page.waitForTimeout(300)
    expect(await slideLabels(), 'undo should restore the original order').toEqual(before)
  })

  test('dragging a layer row rewrites the z-order', async () => {
    await openEditor()
    // Two layers of different kinds, so the names alone identify the order.
    await h.page.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()
    await h.page.waitForTimeout(200)
    await h.page.locator('[class*="toolGroup"] button[aria-label="Timer"]').click()
    await h.page.waitForTimeout(300)

    const names = (): Promise<string[]> => h.page.locator('[class*="layerName"]').allInnerTexts()
    const before = await names()
    expect(before.length).toBeGreaterThanOrEqual(2)

    // The layer list is back-to-front, so dragging the last row to the top
    // sends the front-most layer behind everything.
    await dragRow('[class*="layerRow"]', before.length - 1, 0, false)
    const after = await names()
    expect(after, 'the front layer should now be at the back').toEqual([
      before[before.length - 1],
      ...before.slice(0, -1)
    ])
  })
})

/* =============================================== the AutoSermon documents */

test.describe('item and theme documents round-trip', () => {
  /** Drives the export IPC directly: the save dialog is OS chrome, not app behaviour. */
  const exportDoc = (kind: string, id: string): Promise<{ canceled: boolean; path: string | null }> =>
    h.page.evaluate(
      ([k, i]) =>
        (
          window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }
        ).autosermon['doc:export'](k, [i]) as Promise<{ canceled: boolean; path: string | null }>,
      [kind, id] as const
    )

  /**
   * The export path is a fixed name in a temp folder every spec shares, so the
   * file can be rewritten between the export and the import. Copy it here and
   * import the copy, so what comes back is what this test exported.
   */
  const privateCopy = (from: string, name: string): string => {
    const to = join(SCRATCH, name)
    copyFileSync(from, to)
    return to
  }

  test('an exported item comes back with every layer kind intact', async () => {
    const layers: Layer[] = [
      textLayer(`${P}-fl-text`, 'Round trip text', {
        rect: { x: 10, y: 20, w: 900, h: 300 },
        rotation: 7,
        opacity: 0.8,
        style: style({
          align: 'right',
          verticalAlign: 'top',
          letterSpacing: 0.05,
          stroke: { width: 3, color: '#ff0000' }
        })
      }),
      {
        id: `${P}-fl-shape`,
        kind: 'shape',
        name: 'Star',
        rect: { x: 100, y: 400, w: 200, h: 200 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        shape: 'star',
        fill: '#22c55e',
        stroke: { width: 4, color: '#000000' },
        radius: 12
      },
      {
        id: `${P}-fl-icon`,
        kind: 'icon',
        name: 'Arrow right',
        rect: { x: 400, y: 400, w: 120, h: 120 },
        rotation: 0,
        opacity: 1,
        visible: false,
        locked: true,
        glyph: '→',
        color: '#f0a24b'
      },
      {
        id: `${P}-fl-html`,
        kind: 'html',
        name: 'HTML',
        rect: { x: 600, y: 600, w: 400, h: 200 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        html: '<b>hello</b>',
        css: 'b { color: red }'
      },
      {
        id: `${P}-fl-timer`,
        kind: 'timer',
        name: 'Timer',
        rect: { x: 1200, y: 200, w: 500, h: 300 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        format: 'hms',
        showSessionName: true,
        hideWhenInactive: true,
        onEnd: 'hide',
        onOverrun: 'blink',
        style: style({ fontFamily: 'Geist Mono', fontSize: 180 })
      }
    ]
    const original = await saveItem(`${P}-formats`, `${P} formats`, [
      slide(`${P}-f0`, layers, {
        group: 'Chorus',
        title: 'Everything',
        notes: 'speaker notes survive too',
        transition: { kind: 'slide', duration: 640 },
        background: { type: 'gradient', value: 'linear-gradient(90deg,#000,#fff)', dim: 0.4 }
      })
    ])

    const saved = await exportDoc('item', original.id)
    expect(saved.canceled, 'the E2E save dialog should answer with a path').toBe(false)
    expect(existsSync(saved.path!)).toBe(true)
    expect(saved.path!.endsWith('.asitem'), `exported as ${saved.path}`).toBe(true)

    const result = await invoke<{ ok: boolean; created: { items: string[] }; error?: string }>(
      h.page,
      'doc:import',
      [privateCopy(saved.path!, `${P}-round-trip.asitem`)]
    )
    expect(result.error ?? '').toBe('')
    expect(result.ok).toBe(true)
    expect(result.created.items.length).toBe(1)

    const snap = await invoke<{ items: ServiceItem[] }>(h.page, 'library:snapshot')
    const copy = snap.items.find((i) => i.id === result.created.items[0])!
    try {
      // Ids are deliberately regenerated on import so one file can be imported
      // twice; everything else has to survive unchanged.
      const strip = (s: Slide): unknown => ({
        ...s,
        id: undefined,
        layers: s.layers.map((l) => ({ ...l, id: undefined }))
      })
      expect(copy.slides.map(strip)).toEqual(original.slides.map(strip))
      expect(copy.id).not.toBe(original.id)
    } finally {
      await invoke(h.page, 'library:deleteItem', copy.id).catch(() => undefined)
      await invoke(h.page, 'library:purgeDeleted', copy.id).catch(() => undefined)
    }
  })

  test('an exported theme comes back with its background, style and extra layers', async () => {
    const theme: Theme = {
      id: `${P}-theme`,
      name: `${P} exported theme`,
      system: false,
      active: true,
      background: { type: 'gradient', value: 'linear-gradient(180deg,#123,#456)', dim: 0.25 },
      textStyle: style({
        fontFamily: 'Anton',
        color: '#ff00ff',
        align: 'left',
        shadow: { x: 2, y: 4, blur: 8, color: '#000000' }
      }),
      layers: [
        {
          id: `${P}-theme-logo`,
          kind: 'shape',
          name: 'Bar',
          rect: { x: 0, y: 1000, w: 1920, h: 80 },
          rotation: 0,
          opacity: 0.9,
          visible: true,
          locked: false,
          shape: 'rectangle',
          fill: '#101010',
          stroke: null,
          radius: 0
        }
      ],
      sampleText: 'A line of sample text',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:saveTheme', theme)

    const saved = await exportDoc('theme', theme.id)
    expect(saved.canceled).toBe(false)
    // Delete it first: this is the journey the format exists for — a theme
    // carried to another machine. (Re-importing while the same id is still in
    // the library is a no-op by design; see reidThemes.)
    await invoke(h.page, 'library:deleteTheme', theme.id)
    expect(saved.path!.endsWith('.astheme')).toBe(true)

    const result = await invoke<{ ok: boolean; created: { themes: string[] }; error?: string }>(
      h.page,
      'doc:import',
      [privateCopy(saved.path!, `${P}-round-trip.astheme`)]
    )
    expect(result.error ?? '').toBe('')
    expect(result.created.themes.length).toBe(1)

    const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
    const copy = snap.themes.find((t) => t.id === result.created.themes[0])!
    try {
      // Import normalises a background: a gradient comes back with the `fit`
      // field an image would need. Compare what a gradient actually carries.
      expect(copy.background.type).toBe(theme.background.type)
      expect(copy.background.value).toBe(theme.background.value)
      expect(copy.background.dim).toBe(theme.background.dim)
      expect(copy.textStyle).toEqual(theme.textStyle)
      expect(copy.sampleText).toBe(theme.sampleText)
      expect(copy.layers.map((l) => ({ ...l, id: undefined }))).toEqual(
        theme.layers.map((l) => ({ ...l, id: undefined }))
      )
    } finally {
      await invoke(h.page, 'library:deleteTheme', copy.id).catch(() => undefined)
    }
  })
})
