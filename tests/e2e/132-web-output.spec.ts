/**
 * The browser display, the parts spec 57 and 96 leave out: a playing media
 * video, verses and notes set in the mirrored screen's themes, the timer, the
 * screen colour and a dropped connection.
 *
 * The page is client code in a template string, so it is opened the way a phone
 * or a smart TV opens it: a plain Chromium on the server's address.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { recordClip as recordClipIn } from './media-clip'
import type { MediaAsset, Output, ServerStatus, Theme } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
let mirrored: Output
const PORT = 20_195
const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-web-'))

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-web-profile-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec132web@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  await invoke(h.page, 'settings:patch', { network: { port: PORT } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)

  // The browser mirrors a placeholder of its own, so a test can change its look.
  mirrored = await invoke<Output>(h.page, 'program:addOutput', '132 Browser', null, { windowed: true })
  await invoke(h.page, 'settings:patch', { display: { web: { enabled: true, outputId: mirrored.id } } })
  await invoke(h.page, 'program:setLive', true)

  browser = await chromium.launch()
  display = await browser.newPage()
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  await display.waitForTimeout(800)
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:clearMedia').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } }).catch(() => undefined)
    if (mirrored) await invoke(h.page, 'program:removeOutput', mirrored.id).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

/* ------------------------------------------------------- the media video */

const recordClip = (): Promise<Buffer> => recordClipIn(h.page)

interface MediaLayer {
  videos: number
  playing: boolean
  marked: boolean
  fit: string
  dim: string
}

const mediaLayer = (): Promise<MediaLayer> =>
  display.evaluate(() => {
    const el = document.getElementById('medial')!
    const video = el.querySelector('video') as (HTMLVideoElement & { __mark?: string }) | null
    const dim = el.querySelector(':scope > .dim') as HTMLElement | null
    return {
      videos: el.querySelectorAll('video').length,
      playing: Boolean(video && !video.paused && video.readyState >= 2),
      marked: video?.__mark === 'first',
      fit: video?.style.objectFit ?? '',
      dim: dim?.style.backgroundColor ?? ''
    }
  })

test('a media video keeps playing when its dim or fit is changed', async () => {
  test.setTimeout(120_000)
  const file = join(SCRATCH, 'loop.webm')
  writeFileSync(file, await recordClip())
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  const background = (extra: Record<string, unknown>): Record<string, unknown> => ({
    type: 'video',
    value: '',
    assetId: clip.id,
    fit: 'fill',
    loop: true,
    muted: true,
    ...extra
  })

  await invoke(h.page, 'program:showMedia', background({ dim: 0.2 }))
  await expect.poll(mediaLayer, { timeout: 15_000 }).toMatchObject({ videos: 1, playing: true, fit: 'fill', dim: 'rgba(0, 0, 0, 0.2)' })
  // Mark this very element: a rebuilt one would not carry it.
  await display.evaluate(() => {
    const video = document.querySelector('#medial video') as HTMLVideoElement & { __mark?: string }
    video.__mark = 'first'
  })

  // The dim slider on the desk.
  for (const dim of [0.4, 0.6, 0.8]) {
    await invoke(h.page, 'program:showMedia', background({ dim }))
    await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ dim: `rgba(0, 0, 0, ${dim})` })
    expect(await mediaLayer(), `the clip started over when the dim became ${dim}`).toMatchObject({ videos: 1, marked: true, playing: true })
  }

  // Taking the dim off removes the layer, still on the same clip.
  await invoke(h.page, 'program:showMedia', background({ dim: 0 }))
  await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ dim: '' })
  expect(await mediaLayer(), 'the clip started over when the dim was taken off').toMatchObject({ videos: 1, marked: true, playing: true })

  // A plain fit change restyles the same element.
  await invoke(h.page, 'program:showMedia', background({ dim: 0, fit: 'contain' }))
  await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ fit: 'contain' })
  expect(await mediaLayer(), 'the clip started over when the fit changed').toMatchObject({ videos: 1, marked: true, playing: true })

  // Scale + Blur draws the clip in a frame of its own, so that one is a new element, and it plays.
  await invoke(h.page, 'program:showMedia', background({ dim: 0, fit: 'blur' }))
  await expect.poll(() => display.evaluate(() => document.querySelectorAll('#medial [data-media-fit="blur"] video').length), { timeout: 10_000 }).toBe(1)
  await expect
    .poll(() => display.evaluate(() => Array.from(document.querySelectorAll<HTMLVideoElement>('#medial video')).some((v) => !v.paused && v.readyState >= 2)), {
      timeout: 15_000
    })
    .toBe(true)

  // Clearing the media layer takes the clip away.
  await invoke(h.page, 'program:clearMedia')
  await expect.poll(() => display.evaluate(() => document.querySelectorAll('#medial video').length), { timeout: 10_000 }).toBe(0)
})

/* ------------------------------------------------ verses and notes */

const twoVerses = {
  type: 'scripture',
  ref: 'John 3:16-17',
  translation: 'KJV',
  verses: [
    { ref: 'John 3:16', bookIndex: 43, book: 'John', chapter: 3, verse: 16, text: 'For God so loved the world', translation: 'KJV' },
    { ref: 'John 3:17', bookIndex: 43, book: 'John', chapter: 3, verse: 17, text: 'For God sent not his Son', translation: 'KJV' }
  ]
}

/** A copy of the scripture or AI notes theme that ships, saved under a new id and handed to the mirrored screen. */
async function useTheme(target: 'scripture' | 'notes', id: string, change: (base: Theme) => Partial<Theme> = () => ({})): Promise<void> {
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === (target === 'scripture' ? 'layout-scripture' : 'layout-notes'))!
  await invoke(h.page, 'library:saveTheme', { ...base, id, name: id, system: false, ...change(base) })
  await invoke(h.page, 'program:updateOutput', mirrored.id, target === 'scripture' ? { scriptureLayoutId: id } : { notesLayoutId: id })
}

/** How verses read on every screen: Settings › Bible & AI › General. */
const verseFormat = (verseNumbers: 'superscript' | 'inline' | 'hidden', showTranslation = true): Promise<unknown> =>
  invoke(h.page, 'settings:patch', { bible: { general: { verseNumbers, showTranslation } } })

/** The words of each text box the page shows now, in the scene faded in last. */
const shownBoxes = (): Promise<string[]> =>
  display.evaluate(() => {
    const scene = Array.from(document.querySelectorAll<HTMLElement>('.scene')).find((s) => s.style.opacity === '1')
    return Array.from(scene?.querySelectorAll<HTMLElement>('.tx') ?? []).map((t) => t.innerText.trim())
  })

// The verse is set in the screen's theme, as on the screens: the verses in one box, the reference in another.
const verseMarks = (): Promise<{ words: string; reference: string; fill: string }> =>
  display.evaluate(() => {
    const scene = Array.from(document.querySelectorAll<HTMLElement>('.scene')).find((s) => s.style.opacity === '1')
    const texts = Array.from(scene?.querySelectorAll<HTMLElement>('.tx') ?? []).map((t) => t.innerText.trim())
    const bg = scene?.querySelector<HTMLElement>('.bg')
    return {
      words: (texts.find((t) => t.includes('For God so loved')) ?? '').replace(/\s+/g, ' '),
      reference: texts.find((t) => t.startsWith('John 3:16')) ?? '',
      fill: bg ? getComputedStyle(bg).backgroundColor : ''
    }
  })
const NO_FILL = 'rgba(0, 0, 0, 0)'

test('the browser numbers the verses and names the translation as Settings says, and paints a fill as the screen’s scripture theme says', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:clear')
  // Two verses on the screen at once: a passage goes up whole only with one verse at a time off.
  await invoke(h.page, 'settings:patch', { bible: { general: { followReading: false } } })
  await invoke(h.page, 'program:show', twoVerses)
  // Numbered small and raised, the translation named, and no fill in the shipped theme, so the media layer shows through.
  await expect
    .poll(verseMarks, { timeout: 10_000 })
    .toEqual({ words: '¹⁶ For God so loved the world ¹⁷ For God sent not his Son', reference: 'John 3:16-17 (KJV)', fill: NO_FILL })

  await verseFormat('inline')
  await expect.poll(verseMarks, { timeout: 10_000 }).toMatchObject({ words: '16 For God so loved the world 17 For God sent not his Son' })

  await verseFormat('hidden')
  await expect.poll(verseMarks, { timeout: 10_000 }).toMatchObject({ words: 'For God so loved the world For God sent not his Son' })

  await verseFormat('superscript', false)
  await expect
    .poll(verseMarks, { timeout: 10_000 })
    .toMatchObject({ words: '¹⁶ For God so loved the world ¹⁷ For God sent not his Son', reference: 'John 3:16-17' })

  // A theme with a fill covers the media layer under it; one with none lets it show.
  await verseFormat('superscript', true)
  await useTheme('scripture', '132-fill', () => ({ background: { type: 'solid', value: '#102030' } }))
  await expect.poll(verseMarks, { timeout: 10_000 }).toMatchObject({ reference: 'John 3:16-17 (KJV)', fill: 'rgb(16, 32, 48)' })
  await useTheme('scripture', '132-no-fill', () => ({ background: { type: 'none', value: '' } }))
  await expect.poll(verseMarks, { timeout: 10_000 }).toMatchObject({ reference: 'John 3:16-17 (KJV)', fill: NO_FILL })

  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: null })
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'settings:patch', { bible: { general: { followReading: true } } })
  for (const id of ['132-fill', '132-no-fill']) {
    await invoke(h.page, 'library:deleteTheme', id).catch(() => undefined)
  }
})

test('the browser names the kind of a note only when the screen’s notes theme has a box for it', async () => {
  const note = { id: '132-note', text: 'Grace is not earned', type: 'point', at: Date.now(), starred: false, shared: false }
  const noteText = async (): Promise<{ text: string; kind: string }> => {
    const boxes = await shownBoxes()
    return { text: boxes.find((t) => t.includes('Grace')) ?? '', kind: boxes.filter((t) => t && !t.includes('Grace')).join('|') }
  }

  await invoke(h.page, 'program:show', { type: 'note', note })
  await expect.poll(noteText, { timeout: 10_000 }).toEqual({ text: 'Grace is not earned', kind: '' })

  // A Title box in the theme: what the note is goes in it (ProPresenter's mapping, by name when the look maps nothing).
  await useTheme('notes', '132-note-kind', (base) => ({
    textSlots: [
      ...(base.textSlots ?? []),
      { id: '132-note-kind-title', name: 'Title', style: base.textStyle, rect: { x: 120, y: 640, w: 1680, h: 80 }, sampleText: 'Key point' }
    ]
  }))
  await expect.poll(noteText, { timeout: 10_000 }).toEqual({ text: 'Grace is not earned', kind: 'Key point' })

  await invoke(h.page, 'program:updateOutput', mirrored.id, { notesLayoutId: null })
  await expect.poll(noteText, { timeout: 10_000 }).toMatchObject({ kind: '' })
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'library:deleteTheme', '132-note-kind').catch(() => undefined)
})

test('the browser paints a slide in the mirrored screen’s theme, and verses in its lower third, and follows an edit to either', async () => {
  const slide = {
    id: '132-themed-slide',
    kind: 'text',
    title: 'Themed',
    background: { type: 'solid', value: '#400000' },
    layers: [
      {
        id: '132-themed-words',
        kind: 'text',
        name: 'Text',
        rect: { x: 160, y: 140, w: 1600, h: 800 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text: '132 THEMED WORDS',
        style: { fontFamily: 'Geist', fontSize: 96, color: '#ffffff', align: 'center' }
      }
    ],
    transition: { kind: 'none', duration: 0 }
  }
  const snap = await invoke<{ themes: Array<Record<string, unknown>> }>(h.page, 'library:snapshot')
  const base = snap.themes[0]!
  const theme = { ...base, id: '132-stream-theme', name: '132 Stream', system: false, layers: [], background: { type: 'solid', value: '#00ff00' } }
  await invoke(h.page, 'library:saveTheme', theme)
  await invoke(h.page, 'program:updateOutput', mirrored.id, { themeId: theme.id })

  const painted = (): Promise<{ words: boolean; green: boolean; red: boolean }> =>
    display.evaluate(() => {
      const shown = Array.from(document.querySelectorAll<HTMLElement>('.scene')).find((s) => s.style.opacity === '1')
      const html = shown?.innerHTML ?? ''
      return { words: html.includes('132 THEMED WORDS'), green: html.includes('#00ff00'), red: html.includes('#400000') }
    })
  await invoke(h.page, 'program:show', { type: 'slide', itemId: '132-themed-item', slideIndex: 0, slide })
  await expect.poll(painted, { timeout: 10_000 }).toEqual({ words: true, green: true, red: false })

  // An edit to the theme reaches the page without another slide going up.
  await invoke(h.page, 'library:saveTheme', { ...theme, background: { type: 'solid', value: '#0000ff' } })
  await expect
    .poll(() => display.evaluate(() => Array.from(document.querySelectorAll('.scene')).some((s) => s.innerHTML.includes('#0000ff'))), { timeout: 10_000 })
    .toBe(true)

  // With no theme the slide is as designed.
  await invoke(h.page, 'program:updateOutput', mirrored.id, { themeId: null })
  await expect.poll(painted, { timeout: 10_000 }).toEqual({ words: true, green: false, red: true })

  // The lower third look: the verse in its bar along the bottom, not a full-screen box.
  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: 'layout-scripture-lower-third' })
  await invoke(h.page, 'program:show', twoVerses)
  const bar = (): Promise<string> =>
    display.evaluate(() => {
      const scene = Array.from(document.querySelectorAll<HTMLElement>('.scene')).find((x) => x.style.opacity === '1')
      const words = Array.from(scene?.querySelectorAll<HTMLElement>('.ly') ?? []).find((l) => (l.textContent ?? '').includes('For God so loved'))
      return words?.style.top ?? ''
    })
  // 67% of the way down, in the canvas the theme's boxes are placed on.
  await expect.poll(bar, { timeout: 10_000 }).toBe('723.6px')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: null })
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'library:deleteTheme', theme.id).catch(() => undefined)
})

/* --------------------------------------------------------------- the timer */

const tbar = (): Promise<{ shown: boolean; text: string; over: boolean; size: string }> =>
  display.evaluate(() => {
    const el = document.getElementById('tbar')!
    return {
      shown: getComputedStyle(el).opacity === '1',
      text: el.textContent ?? '',
      over: el.classList.contains('over'),
      size: el.style.fontSize
    }
  })

const timerLayer = (): Promise<{ text: string; hidden: boolean; color: string }> =>
  display.evaluate(() => {
    const el = document.querySelector('.scene .timerly') as HTMLElement | null
    return { text: el?.textContent ?? '', hidden: !el || el.style.visibility === 'hidden', color: el?.style.color ?? '' }
  })

const timerSlide = {
  id: '132-timer-slide',
  kind: 'text',
  title: 'Timer slide',
  background: { type: 'solid', value: '#101820' },
  layers: [
    {
      id: '132-timer-layer',
      kind: 'timer',
      name: 'Timer',
      rect: { x: 200, y: 200, w: 1500, h: 600 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      format: 'ms',
      showSessionName: false,
      hideWhenInactive: false,
      onEnd: 'zero',
      onOverrun: 'color',
      style: { fontFamily: 'Geist', fontSize: 160, color: '#ffffff', align: 'center' }
    }
  ],
  transition: { kind: 'none', duration: 0 }
}

test('the timer bar follows the clock, the font size and the Show timer setting', async () => {
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'settings:patch', { display: { timer: { show: true, fontSize: 200 } } })
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90 })
  await invoke(h.page, 'timer:reset')
  await expect.poll(tbar, { timeout: 10_000 }).toEqual({ shown: true, text: '1:30', over: false, size: '200px' })

  await invoke(h.page, 'timer:start')
  await expect.poll(async () => (await tbar()).text, { timeout: 10_000 }).not.toBe('1:30')
  await invoke(h.page, 'timer:pause')
  const stopped = (await tbar()).text
  await display.waitForTimeout(1500)
  expect((await tbar()).text, 'the bar kept counting after Pause').toBe(stopped)

  await invoke(h.page, 'settings:patch', { display: { timer: { show: false } } })
  await expect.poll(async () => (await tbar()).shown, { timeout: 10_000 }).toBe(false)
  await invoke(h.page, 'settings:patch', { display: { timer: { show: true } } })

  // Past zero the bar turns red.
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 1, allowOverrun: true })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:start')
  await expect.poll(async () => (await tbar()).over, { timeout: 15_000 }).toBe(true)
  expect((await tbar()).text).toMatch(/^-0:0\d$/)
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:reset')
})

test('a timer on a slide and the Timer in a message are kept by the browser', async () => {
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90, allowOverrun: false })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:show', { type: 'slide', slide: timerSlide })
  await expect.poll(timerLayer, { timeout: 10_000 }).toMatchObject({ text: '1:30', hidden: false })

  await invoke(h.page, 'program:showMessage', 'msg-starting')
  const banner = (): Promise<string> => display.evaluate(() => (document.getElementById('msgl')?.textContent ?? '').trim())
  await expect.poll(banner, { timeout: 10_000 }).toBe('The service begins in 1:30')

  await invoke(h.page, 'timer:start')
  await expect.poll(timerLayer, { timeout: 10_000 }).not.toMatchObject({ text: '1:30' })
  await expect.poll(banner, { timeout: 10_000 }).not.toBe('The service begins in 1:30')
  expect(await banner()).toMatch(/^The service begins in 1:\d\d$|^The service begins in 0:\d\d$/)
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:hideMessage', 'msg-starting')

  // Past zero, with overrun allowed, the layer's colour goes red.
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 1, allowOverrun: true })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:start')
  await expect.poll(timerLayer, { timeout: 15_000 }).toMatchObject({ color: 'rgb(248, 113, 113)' })
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90, allowOverrun: false })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:clear')
})

/* ----------------------------------------------- screen colour, looks */

test('the browser takes the colour of the screen it mirrors, wherever nothing covers it', async () => {
  const colours = (): Promise<{ body: string; stage: string; black: string }> =>
    display.evaluate(() => ({
      body: getComputedStyle(document.body).backgroundColor,
      stage: getComputedStyle(document.getElementById('stage')!).backgroundColor,
      black: getComputedStyle(document.getElementById('black')!).backgroundColor
    }))
  const black = 'rgb(0, 0, 0)'
  await expect.poll(colours, { timeout: 10_000 }).toEqual({ body: black, stage: black, black })

  await invoke(h.page, 'program:updateOutput', mirrored.id, { background: '#00b140' })
  const green = 'rgb(0, 177, 64)'
  await expect.poll(colours, { timeout: 10_000 }).toEqual({ body: green, stage: green, black: green })

  // Off air the same colour, not black, is what shows.
  await invoke(h.page, 'program:updateOutput', mirrored.id, { background: null })
  await expect.poll(colours, { timeout: 10_000 }).toEqual({ body: black, stage: black, black })
})

test('switching a look repaints the browser and the screen’s own window', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', { type: 'message', text: '132 LOOK SWITCH' })
  const scenes = (): Promise<string> => display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => (s as HTMLElement).innerText).join(' '))
  await expect.poll(scenes, { timeout: 10_000 }).toContain('132 LOOK SWITCH')

  const needle = `output=${encodeURIComponent(mirrored.id)}`
  await expect.poll(() => h.app.windows().some((w) => w.url().includes('projection.html') && w.url().includes(needle)), { timeout: 20_000 }).toBe(true)
  const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))!
  const windowText = (): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim())
  await expect.poll(windowText, { timeout: 15_000 }).toContain('132 LOOK SWITCH')

  type LookState = { looks: Array<{ id: string; name: string; screens: Record<string, { layers: Record<string, boolean> }> }>; liveLookId: string }
  const before = await invoke<LookState>(h.page, 'program:looks')
  const created = await invoke<{ id: string; name: string; screens: Record<string, { layers: Record<string, boolean> }> }>(h.page, 'program:newLook', '132 no slides')
  const screen = created.screens[mirrored.id]
  expect(screen, 'the new look has no entry for the mirrored screen').toBeTruthy()
  await invoke(h.page, 'program:saveLook', { ...created, screens: { ...created.screens, [mirrored.id]: { ...screen, layers: { ...screen.layers, slides: false } } } })

  await invoke(h.page, 'program:applyLook', created.id)
  await expect.poll(scenes, { timeout: 10_000 }).not.toContain('132 LOOK SWITCH')
  await expect.poll(windowText, { timeout: 10_000 }).not.toContain('132 LOOK SWITCH')

  await invoke(h.page, 'program:applyLook', before.liveLookId)
  await expect.poll(scenes, { timeout: 10_000 }).toContain('132 LOOK SWITCH')
  await expect.poll(windowText, { timeout: 10_000 }).toContain('132 LOOK SWITCH')
  await invoke(h.page, 'program:removeLook', created.id)
  await invoke(h.page, 'program:clear')
})

/* ---------------------------------------------------------- the connection */

test('the page says it is reconnecting when the server goes, and picks the program back up when it returns', async () => {
  const note = (): Promise<string> => display.evaluate(() => getComputedStyle(document.getElementById('net')!).opacity)
  await expect.poll(note, { timeout: 10_000 }).toBe('0')

  await invoke(h.page, 'server:stop')
  await expect.poll(note, { timeout: 20_000 }).toBe('1')

  // Changed while it was away: the page has not heard.
  await invoke(h.page, 'program:show', { type: 'message', text: '132 WHILE AWAY' })
  const scenes = (): Promise<string> => display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => (s as HTMLElement).innerText).join(' '))
  expect(await scenes()).not.toContain('132 WHILE AWAY')

  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running).toBe(true)
  await expect.poll(note, { timeout: 40_000 }).toBe('0')
  await expect.poll(scenes, { timeout: 10_000 }).toContain('132 WHILE AWAY')
  await invoke(h.page, 'program:clear')
})

/* ------------------------------------------------------------- at start-up */

test('the server is up after a restart when Auto-start is on, or the web display was left on, and not otherwise', async () => {
  test.setTimeout(180_000)
  await browser.close()
  await invoke(h.page, 'server:stop')
  await h.close()

  let desk: Harness | null = null
  const running = async (): Promise<boolean> => (await invoke<ServerStatus>(desk!.page, 'server:status')).running
  const reopen = async (userData: string): Promise<void> => {
    desk = await launch({ userData })
    // The start-up hook runs after the window is up: give it its moment.
    await desk.page.waitForTimeout(2000)
  }
  const restart = async (): Promise<string> => {
    const dir = desk!.userData
    await desk!.app.close()
    return dir
  }

  try {
    // Neither switch on: nothing listens.
    desk = await launch({ userData: standardProfile() })
    await invoke(desk.page, 'settings:patch', { network: { port: PORT + 1, autoStart: false }, display: { web: { enabled: false } } })
    await desk.page.waitForTimeout(500)
    await reopen(await restart())
    expect(await running(), 'the server started with both switches off').toBe(false)

    // Auto-start on.
    await invoke(desk!.page, 'settings:patch', { network: { port: PORT + 1, autoStart: true } })
    await reopen(await restart())
    expect(await running(), 'Auto-start was on and nothing was serving after the restart').toBe(true)

    // Only the web display left on.
    await invoke(desk!.page, 'server:stop')
    await invoke(desk!.page, 'settings:patch', { network: { autoStart: false }, display: { web: { enabled: true } } })
    await reopen(await restart())
    expect(await running(), 'the web display was left on and nothing was serving after the restart').toBe(true)
  } finally {
    if (desk) {
      await invoke(desk.page, 'server:stop').catch(() => undefined)
      await (desk as Harness).close()
    }
  }
  // The shared desk is closed: afterAll has nothing left to do.
  h = undefined as unknown as Harness
})
