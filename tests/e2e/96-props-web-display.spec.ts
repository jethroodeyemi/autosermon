/**
 * Props and messages in the browser display.
 *
 * The browser is a screen like any other: it paints the props and messages
 * layers over the slide, follows the Layers of the screen it mirrors, keeps a
 * ticker running through every update, and no longer dips the whole picture
 * each time something unrelated changes.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { writePictureDeck } from './pptx-fixture'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Output, ServerStatus } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
let mirrored: Output
const PORT = 19_896

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-96-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec96@church.test',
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
  // A deck is built from the file, not drawn by PowerPoint: quick, and the same on any machine.
  h = await launch({ userData: standardProfile(), env: { AUTOSERMON_NO_POWERPOINT: '1' } })
  await invoke(h.page, 'settings:patch', { network: { port: PORT } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)

  // The browser mirrors a placeholder of its own, so the test can change its Layers.
  mirrored = await invoke<Output>(h.page, 'program:addOutput', '96 Browser', null, { windowed: true })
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
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } }).catch(() => undefined)
    if (mirrored) await invoke(h.page, 'program:removeOutput', mirrored.id).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

const layerText = (id: 'propl' | 'msgl'): Promise<string> =>
  display.evaluate((host) => (document.getElementById(host)?.innerText ?? '').replace(/\s+/g, ' ').trim(), id)

const sceneText = (): Promise<string> =>
  display.evaluate(() =>
    Array.from(document.querySelectorAll('.scene'))
      .map((s) => (s as HTMLElement).innerText)
      .join(' ')
  )

test('a prop reaches the browser, over the slide', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: '96 UNDER' })
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toContain('Your church')
  await expect.poll(sceneText, { timeout: 10_000 }).toContain('96 UNDER')
})

test('the browser follows the Layers of the screen it mirrors', async () => {
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { props: false } })
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toBe('')
  expect(await sceneText(), 'the slide went with the props').toContain('96 UNDER')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { props: true, slides: false } })
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toContain('Your church')
  await expect.poll(sceneText, { timeout: 10_000 }).not.toContain('96 UNDER')
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { slides: true } })
  await expect.poll(sceneText, { timeout: 10_000 }).toContain('96 UNDER')
})

test('a message reaches the browser with its fill-ins, and follows the Messages layer', async () => {
  await invoke(h.page, 'program:showMessage', 'msg-nursery', { Child: 'Noah' })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toContain('Parent of Noah, please come to the nursery')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { messages: false } })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toBe('')
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { messages: true } })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toContain('Parent of Noah')
  await invoke(h.page, 'program:hideMessage', 'msg-nursery')
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toBe('')
})

test('a ticker scrolls in the browser, and keeps going through an unrelated update', async () => {
  await invoke(h.page, 'program:showProp', 'prop-announcements')
  const at = (): Promise<number | null> =>
    display.evaluate(() => {
      const track = document.querySelector('#propl [data-prop="prop-announcements"] .scr-t') as HTMLElement | null
      return track ? track.getBoundingClientRect().left : null
    })
  await expect.poll(at, { timeout: 10_000 }).not.toBeNull()
  const first = (await at())!
  await display.waitForTimeout(700)
  const moved = (await at())!
  expect(Math.abs(moved - first), 'the ticker stood still').toBeGreaterThan(2)

  // The slide scene is not rebuilt for a change that is not its own.
  const scenesBefore = await display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => s.innerHTML))
  const element = await display.evaluate(() => {
    const el = document.querySelector('#propl [data-prop="prop-announcements"]') as HTMLElement & { __mark?: number }
    el.__mark = 96
    return true
  })
  expect(element).toBe(true)
  await invoke(h.page, 'program:updateOutput', mirrored.id, { name: '96 Browser renamed' })
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  await display.waitForTimeout(700)
  const kept = await display.evaluate(
    () => (document.querySelector('#propl [data-prop="prop-announcements"]') as (HTMLElement & { __mark?: number }) | null)?.__mark
  )
  expect(kept, 'the ticker was rebuilt by an update that did not concern it').toBe(96)
  const scenesAfter = await display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => s.innerHTML))
  expect(scenesAfter, 'the slide was rebuilt, and dipped, for a prop going up').toEqual(scenesBefore)
  await invoke(h.page, 'program:clear')
})

test('a timer in a prop counts in the browser, and one that scales to fit fills its box and stays in it', async () => {
  let prop = 'prop-countdown'
  const clock = (): Promise<{ text: string; size: number; inside: boolean } | null> =>
    display.evaluate((id) => {
      const el = document.querySelector(`#propl [data-prop="${id}"] .timerly`) as HTMLElement | null
      if (!el) return null
      const words = document.createRange()
      words.selectNodeContents(el)
      const ink = words.getBoundingClientRect()
      const box = el.parentElement!.getBoundingClientRect()
      return {
        text: el.textContent ?? '',
        size: parseFloat(getComputedStyle(el).fontSize),
        inside: ink.left >= box.left - 1 && ink.right <= box.right + 1
      }
    }, prop)
  const start = async (seconds: number): Promise<void> => {
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: seconds, allowOverrun: false })
    await invoke(h.page, 'timer:reset')
  }
  const at = async (text: string): Promise<{ size: number; inside: boolean }> => {
    await expect.poll(async () => (await clock())?.text, { timeout: 10_000 }).toBe(text)
    return (await clock())!
  }

  await start(90)
  await invoke(h.page, 'program:showProp', prop)
  await at('1:30')
  await invoke(h.page, 'timer:start')
  await expect.poll(async () => (await clock())?.text, { timeout: 10_000 }).toMatch(/^1:2\d$/)
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'program:clearProps')

  const wide = (autofit: string) => ({
    id: '96-fit',
    name: '96 Fit',
    slide: {
      id: '96-fit-s',
      kind: 'text',
      background: { type: 'solid', value: 'transparent' },
      transition: { kind: 'cut', duration: 0 },
      layers: [
        {
          id: '96-fit-l', kind: 'timer', name: 'Timer', rect: { x: 100, y: 100, w: 900, h: 500 }, rotation: 0, opacity: 1, visible: true, locked: false,
          format: 'ms', showSessionName: false, hideWhenInactive: false, onEnd: 'zero', onOverrun: 'color',
          style: { fontFamily: 'Geist', fontSize: 200, fontWeight: 700, color: '#ffffff', align: 'center', verticalAlign: 'middle', lineHeight: 1, letterSpacing: 0, padding: 0, autofit }
        }
      ]
    },
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await invoke(h.page, 'props:save', wide('both'))
  await start(599)
  prop = '96-fit'
  await invoke(h.page, 'program:showProp', prop)
  const short = await at('9:59')
  expect(short.size, 'it did not grow to its box').toBeGreaterThan(220)
  expect(short.inside, 'it runs past the sides of its box').toBe(true)
  // Longer digits are fitted again, and shorter ones after them.
  await start(5400)
  const long = await at('01:30:00')
  expect(long.inside, 'an hour’s digits run past the sides of their box').toBe(true)
  expect(long.size).toBeLessThan(short.size)
  await start(599)
  expect((await at('9:59')).size).toBe(short.size)
  await start(90)
  await invoke(h.page, 'program:clear')
})

test('the control API reports the props and messages up, and puts a prop up and down', async () => {
  const token = 'spec-96-token'
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: true, token } } })
  const api = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return { status: res.status, json: await res.json() }
  }

  let res = await api('POST', '/output/prop', { id: 'prop-corner-text' })
  expect(res.status).toBe(200)
  expect(res.json.on).toBe(true)
  await invoke(h.page, 'program:showMessage', 'msg-announcement')
  res = await api('GET', '/status')
  expect(res.json.output.props).toEqual([{ id: 'prop-corner-text', name: 'Corner tag' }])
  expect(res.json.output.messages.map((m: { id: string }) => m.id)).toEqual(['msg-announcement'])

  // Without `on` it toggles; a prop that is not there is a 404, not a crash.
  res = await api('POST', '/output/prop', { id: 'prop-corner-text' })
  expect(res.json.on).toBe(false)
  expect((await api('POST', '/output/prop', { id: 'no-such-prop' })).status).toBe(404)
  await api('POST', '/output/prop', { id: 'prop-lower-third', on: true })
  await api('POST', '/output/clear-props')
  res = await api('GET', '/status')
  expect(res.json.output.props).toEqual([])
  // Clear on the API means every layer, messages included.
  await api('POST', '/output/clear')
  res = await api('GET', '/status')
  expect(res.json.output.messages).toEqual([])
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } })
})

test('a PowerPoint slide paints in the browser from the picture kept for it, which the API does not list', async () => {
  /*
   * A deck's pictures are left out of every list of media a person browses,
   * the API's included, and the browser still paints the slide from them: it
   * fetches them by id from /asset like any other.
   */
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-96-deck-')), '96-announcements.pptx')
  writePictureDeck(file, 'Faith that moves mountains is faith that speaks to them')
  const result = await invoke<{ created: { items: string[] }; error?: string }>(h.page, 'doc:import', [file])
  expect(result.error ?? null).toBeNull()
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const item = snap.items.find((i) => i.id === result.created.items[0])!
  const bg = item.slides[0]!.background.assetId!
  expect(snap.media.find((a) => a.id === bg)?.internal).toBe(true)

  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
  const painted = (): Promise<string> =>
    display.evaluate(async (id) => {
      const want = '/asset/' + encodeURIComponent(id)
      const scenes = Array.from(document.querySelectorAll('.scene'))
      const hit = [...scenes, ...scenes.flatMap((sc) => Array.from(sc.querySelectorAll('*')))].find((el) =>
        getComputedStyle(el).backgroundImage.includes(want)
      )
      if (!hit) return 'not painted'
      const width = await new Promise<number>((resolve) => {
        const img = new Image()
        img.onload = () => resolve(img.naturalWidth)
        img.onerror = () => resolve(0)
        img.src = want
      })
      return width === 64 ? 'painted' : `did not load (${width})`
    }, bg)
  await expect.poll(painted, { timeout: 10_000 }).toBe('painted')

  const token = 'spec-96-deck-token'
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: true, token } } })
  const res = await fetch(`http://127.0.0.1:${PORT}/api/v1/library`, { headers: { authorization: `Bearer ${token}` } })
  const body = (await res.json()) as { media: Array<{ id: string }> }
  expect(res.status).toBe(200)
  const pictures = new Set(snap.media.filter((a) => a.internal).map((a) => a.id))
  expect(body.media.filter((m) => pictures.has(m.id)), 'the API lists a deck’s pictures as media').toEqual([])
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } })
  await invoke(h.page, 'program:clear')
})

test('a text layer’s style reaches the browser whole, its box fill at its Box opacity and square-cornered', async () => {
  // ff() used to quote a font name with ", and that style attribute is itself
  // double-quoted, so the quote closed it early and everything written after
  // the font family -- colour, alignment, the box fill -- never reached the
  // page. Box opacity fades the fill's own alpha, never the words
  // (shared/box-fill.ts); the LAN page ignored it and rounded every filled
  // box by 14px regardless of the style.
  const slide = {
    id: '96-box',
    kind: 'text',
    background: { type: 'solid', value: '#020617' },
    transition: { kind: 'cut', duration: 0 },
    layers: [
      {
        id: '96-box-l',
        kind: 'text',
        name: 'Box',
        rect: { x: 96, y: 108, w: 1728, h: 400 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text: 'Boxed',
        style: {
          fontFamily: 'Geist', fontSize: 60, fontWeight: 600, italic: false, underline: false,
          strikethrough: false, color: '#ffffff', align: 'center', verticalAlign: 'middle',
          lineHeight: 1.2, letterSpacing: 0, textTransform: 'none', list: 'none', autofit: 'shrink',
          padding: 4, boxBackground: '#101828', boxOpacity: 40, stroke: null, shadow: null,
          highlightColor: '#8b9cf5'
        },
        highlights: [],
        linkedKey: null
      }
    ]
  }
  await invoke(h.page, 'program:show', { type: 'slide', itemId: '96-box-item', slideIndex: 0, slide })

  const boxStyle = (): Promise<{ background: string; radius: string; color: string; weight: string } | null> =>
    display.evaluate(() => {
      const tx = Array.from(document.querySelectorAll('.scene .ly .tx')).find((el) => el.textContent?.includes('Boxed'))
      if (!tx) return null
      const cs = getComputedStyle(tx)
      return { background: cs.backgroundColor, radius: cs.borderRadius, color: cs.color, weight: cs.fontWeight }
    })

  await expect.poll(boxStyle, { timeout: 10_000 }).not.toBeNull()
  const style = (await boxStyle())!
  expect(style.color, 'the font name’s quoting cut the style short before colour').toBe('rgb(255, 255, 255)')
  expect(style.weight, 'the font name’s quoting cut the style short before font-weight').toBe('600')
  expect(style.background, 'the fill is not scaled by Box opacity').toBe('rgba(16, 24, 40, 0.4)')
  expect(style.radius, 'the browser rounds a filled box the app itself draws square').toBe('0px')

  // A box with a corner radius is rounded here as in the app, in slide pixels.
  const rounded = { ...slide, layers: slide.layers.map((l) => ({ ...l, style: { ...l.style, boxRadius: 24 } })) }
  await invoke(h.page, 'program:show', { type: 'slide', itemId: '96-box-item', slideIndex: 0, slide: rounded })
  await expect.poll(async () => (await boxStyle())?.radius, { timeout: 10_000 }).toBe('24px')

  await invoke(h.page, 'program:clear')
})
