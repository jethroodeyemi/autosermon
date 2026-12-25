/**
 * The media dock and the rail doing less work for the same result.
 *
 * A long shelf is put into the page a few rows at a time, and every tile on
 * screen is always there. Fit on a selection reaches every file in one go,
 * and the one on the media layer refits. The volume slider sends a few values
 * a second while it is dragged, not one program broadcast per step, and the
 * last value always arrives. A stage screen's picture in the Stage tab draws
 * a video from its poster rather than opening another player. A Transition
 * length moved just before the tab changes is still saved.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot, MediaPreview } from '../../src/shared/ipc'
import type { Background, MediaAsset, Output, ProgramState, ServiceItem, Settings } from '../../src/shared/types'

const P = '163'
const SCRATCH = mkdtempSync(join(tmpdir(), `autosermon-${P}-`))
/** More than the dock puts into the page whole (lib/mediaBin.ts WINDOW_FROM). */
const MANY = 220

let h: Harness
let pictures: MediaAsset[] = []
let clip: MediaAsset | undefined
const switchedOff: string[] = []

test.describe.configure({ mode: 'serial' })

/** A one-pixel PNG; each file gets its own extra bytes so the importer never dedupes two as one. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** A short clip with a bar crossing it, recorded in the page. */
async function recordClip(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    canvas.style.cssText = 'position:fixed;left:-1000px;top:0'
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')!
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' })
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })
    recorder.start(100)
    const start = performance.now()
    await new Promise<void>((resolve) => {
      const frame = (): void => {
        const t = performance.now() - start
        ctx.fillStyle = '#3e63dd'
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect((t / 10) % 140, 30, 20, 30)
        if (t < 1500) requestAnimationFrame(frame)
        else resolve()
      }
      frame()
    })
    recorder.stop()
    await stopped
    canvas.remove()
    const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  return Buffer.from(base64, 'base64')
}

const motion = (id: string): Background => ({ type: 'video', value: '', assetId: id, fit: 'cover', loop: true, autoplay: true, muted: true })

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
/** The dock's grid, for a locator (the one on screen) and for a script (which picks the one on screen itself). */
const grid = (): string => '[data-media-dock]:visible [data-dock-grid]'
const GRID = '[data-media-dock] [data-dock-grid]'
const tile = (a: MediaAsset): string => `[data-media-dock]:visible button[data-asset-id="${a.id}"]`

test.beforeAll(async () => {
  test.setTimeout(180_000)
  h = await launch({ userData: mkdtempSync(join(tmpdir(), `autosermon-e2e-${P}-`)) })
  // Nothing opens over the operator's own screens: a placeholder is the stage screen under test.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  const paths = Array.from({ length: MANY }, (_, i) => {
    const file = join(SCRATCH, `${P}-picture-${String(i).padStart(3, '0')}.png`)
    writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(i + 1, (i % 250) + 1)]))
    return file
  })
  pictures = await invoke<MediaAsset[]>(h.page, 'media:import', paths)
  expect(pictures.length, 'the pictures did not import as separate files').toBe(MANY)
  await goTo(h.page, 'service')
  await expect(h.page.locator(grid())).toBeVisible({ timeout: 15_000 })
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:clearMedia').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
  }
  await h?.close()
})

test('a long shelf has every tile on screen in the page while it scrolls, and changes the page only every few rows', async () => {
  const result = await h.page.evaluate(async ({ sel, count }) => {
    const el = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((g) => g.offsetParent !== null)
    if (!el) return { error: 'no grid' }
    const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    el.scrollTop = 0
    await frame()
    const tiles = (): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>('[data-asset-id]'))
    const first = tiles()
    const tops = [...new Set(first.map((t) => t.offsetTop))].sort((a, b) => a - b)
    const pitch = tops[1]! - tops[0]!
    const cols = new Set(first.map((t) => t.offsetLeft)).size
    const tileH = first[0]!.offsetHeight
    const total = el.querySelector<HTMLElement>('[data-asset-id]')!.parentElement!.offsetHeight

    let commits = 0
    const watch = new MutationObserver(() => {
      commits += 1
    })
    watch.observe(el, { childList: true, subtree: true })
    const holes: string[] = []
    let most = 0
    let rowsScrolled = 0
    for (let y = 0; y + el.clientHeight < total; y += pitch) {
      el.scrollTop = y
      await frame()
      rowsScrolled += 1
      const inPage = tiles()
      most = Math.max(most, inPage.length)
      const byRow = new Map<number, number>()
      for (const t of inPage) byRow.set(t.offsetTop, (byRow.get(t.offsetTop) ?? 0) + 1)
      // Every row the screen shows any of is in the page, whole.
      for (let r = 0; r * cols < count; r += 1) {
        const top = tops[0]! + r * pitch
        if (top >= el.scrollTop + el.clientHeight) break
        if (top + tileH <= el.scrollTop) continue
        const want = Math.min(cols, count - r * cols)
        const n = byRow.get(top) ?? 0
        if (n !== want) holes.push(`row ${r} at scroll ${el.scrollTop}: ${n} of ${want}`)
      }
    }
    watch.disconnect()
    return { holes, most, commits, rowsScrolled, cols }
  }, { sel: GRID, count: MANY })
  expect(result).not.toHaveProperty('error')
  const r = result as { holes: string[]; most: number; commits: number; rowsScrolled: number; cols: number }
  expect(r.holes, 'rows on screen were missing tiles').toEqual([])
  expect(r.most, 'the long shelf put every file into the page').toBeLessThan(MANY)
  // A row at a time, the page changed at every row; in steps it changes about once in four.
  expect(r.commits, `${r.commits} changes to the page over ${r.rowsScrolled} rows`).toBeLessThanOrEqual(Math.ceil(r.rowsScrolled / 2) + 2)
  await h.page.evaluate((sel) => {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) el.scrollTop = 0
  }, GRID)
})

test('Fit on a selection reaches every file, and the one on the media layer refits', async () => {
  // The first three tiles on the shelf, as it shows them, once the shelf scrolled back to its top has drawn its top rows again.
  await expect
    .poll(() =>
      h.page.locator(`${grid()} button[data-asset-id]`).first().evaluate((el) => {
        // A tile taken out as the shelf redraws has no shelf around it: not there yet.
        const shelf = el.closest('[data-dock-grid]')
        return shelf ? Math.round(el.getBoundingClientRect().top - shelf.getBoundingClientRect().top) : Infinity
      })
    )
    .toBeLessThan(40)
  const firstIds = await h.page
    .locator(`${grid()} button[data-asset-id]`)
    .evaluateAll((els) => els.slice(0, 3).map((el) => el.getAttribute('data-asset-id') ?? ''))
  const [a, b, c] = firstIds.map((id) => pictures.find((p) => p.id === id))
  expect([a, b, c].every(Boolean), 'the first tiles are not the imported pictures').toBe(true)
  await h.page.locator(tile(a!)).click()
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(a!.id)
  await h.page.locator(tile(b!)).click({ modifiers: ['ControlOrMeta'] })
  await h.page.locator(tile(c!)).click({ modifiers: ['ControlOrMeta'] })
  await h.page.locator(tile(b!)).click({ button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 5000 })
  const item = (name: string | RegExp) =>
    h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()
  await item(/^Fit/).hover()
  await item('Scale to Fit').click()
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)

  await expect
    .poll(async () => {
      const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
      return [a, b, c].map((x) => snap.media.find((m) => m.id === x!.id)?.fit ?? null)
    }, { timeout: 8000 })
    .toEqual(['contain', 'contain', 'contain'])
  for (const x of [a, b, c]) await expect(h.page.locator(tile(x!)), `${x!.name} has no Fit badge`).toContainText('Fit')
  await expect.poll(async () => (await program()).media?.fit, { timeout: 6000 }).toBe('contain')
  await invoke(h.page, 'program:clearMedia')
})

test('a file added goes at the end of the shelf, and the long shelf scrolls down to it', async () => {
  // The shelf at its top, where the operator was looking.
  await h.page.evaluate((sel) => {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) el.scrollTop = 0
  }, GRID)
  const name = `${P}-added-last.png`
  const file = join(SCRATCH, name)
  writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(MANY + 9, 9)]))
  await h.app.evaluate((_, paths) => {
    process.env.AUTOSERMON_E2E_OPEN_PATHS = JSON.stringify(paths)
  }, [file])
  try {
    await h.page.locator('[data-media-dock]:visible').getByRole('button', { name: 'Add media' }).click()
    // After every file already there: added files went in at the top left (13 Dec).
    await expect.poll(async () => (await invoke<MediaAsset[]>(h.page, 'media:list')).at(-1)?.name).toBe(name)
    const added = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.name === name)!
    await expect(h.page.locator(tile(added)), 'the shelf did not scroll down to the file added').toBeInViewport()
    expect(await h.page.locator(`${grid()} button[data-asset-id]`).last().getAttribute('data-asset-id')).toBe(added.id)
  } finally {
    await h.app.evaluate(() => {
      delete process.env.AUTOSERMON_E2E_OPEN_PATHS
    })
  }
})

test('the volume slider sends a few values a second while dragged, and the last one', async () => {
  const file = join(SCRATCH, `${P}-loop.webm`)
  writeFileSync(file, await recordClip(h.page))
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')
  await invoke(h.page, 'program:showMedia', motion(clip!.id))
  await invoke(h.page, 'program:mediaTransport', { action: 'sound', on: true })
  const slider = h.page.locator('[data-right-rail]:visible [data-media-transport] input[aria-label="Volume"]')
  await expect(slider).toBeEnabled({ timeout: 8000 })

  const heard = await slider.evaluate(async (el: HTMLInputElement) => {
    let broadcasts = 0
    const off = (window as unknown as { autosermon: { on: (fn: (e: { type: string }) => void) => () => void } }).autosermon.on((e) => {
      if (e.type === 'program:state') broadcasts += 1
    })
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    const started = performance.now()
    // A quick drag from full down to 37, a step every 5 ms.
    for (let v = 100; v >= 37; v -= 1) {
      setValue.call(el, String(v))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    const took = performance.now() - started
    await new Promise((resolve) => setTimeout(resolve, 400))
    off()
    return { broadcasts, took }
  })
  await expect.poll(async () => Math.round(((await program()).media?.volume ?? 1) * 100), { timeout: 6000 }).toBe(37)
  // Sixty-four steps; at most one every 50 ms, plus the first and the last.
  expect(heard.broadcasts, `${heard.broadcasts} broadcasts for a drag of ${Math.round(heard.took)} ms`).toBeLessThanOrEqual(
    Math.ceil(heard.took / 50) + 4
  )
  await expect(slider).toHaveValue('37')
  await invoke(h.page, 'program:clearMedia')
})

test('a stage screen’s picture in the Stage tab draws a video from its poster', async () => {
  test.skip(!clip, 'no clip from the test before')
  await expect
    .poll(async () => Boolean((await invoke<MediaPreview[]>(h.page, 'media:previews', [clip!.id]))[0]?.thumb), { timeout: 30_000 })
    .toBe(true)
  let stage = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  stage = await invoke<Output>(h.page, 'program:updateOutput', stage.id, { role: 'stage', stageLayoutId: 'stage-pictures' })
  const song: ServiceItem = {
    id: `${P}-song`,
    name: `${P} Song`,
    kind: 'song',
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: null,
    tags: [],
    slides: [
      textSlide(`${P} line one`, { id: `${P}-s1`, background: motion(clip!.id), transition: { kind: 'none', duration: 0 } }),
      textSlide(`${P} line two`, { id: `${P}-s2`, background: motion(clip!.id), transition: { kind: 'none', duration: 0 } })
    ],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'library:saveItem', song)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setRailTab: (t: string) => void } } }).__STORE__.getState().setRailTab('stage')
  })
  const row = `[data-right-rail]:visible [data-stage-screen="${stage.id}"]`
  await expect(h.page.locator(row)).toBeVisible({ timeout: 10_000 })
  await expect
    .poll(
      () =>
        // ":visible" is Playwright's, not CSS: the locator resolves it, querySelector would throw.
        h.page.locator(row).evaluate((el) => {
          const posters = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-media-poster]'))
          return {
            poster: posters.some((img) => img.complete && img.naturalWidth > 0),
            videos: el.querySelectorAll('video').length
          }
        }),
      { timeout: 15_000 }
    )
    .toEqual({ poster: true, videos: 0 })
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'library:deleteItem', song.id).catch(() => undefined)
})

test('a Transition length moved just before the tab changes is still saved', async () => {
  const length = async (layer: 'props' | 'messages'): Promise<number> => (await invoke<Settings>(h.page, 'settings:get'))[layer].transition.duration
  const [before, messages] = [await length('props'), await length('messages')]
  const to = before === 1700 ? 1900 : 1700
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setRailTab: (t: string) => void } } }).__STORE__.getState().setRailTab('props')
  })
  const button = h.page.locator('[data-right-rail]:visible').getByRole('button', { name: /^Transition: / })
  await button.click()
  const slider = h.page.locator('input[aria-label="Duration"]')
  await expect(slider).toBeVisible({ timeout: 8000 })
  // The move and the switch to Messages in one go, well inside the moment the slider waits before saving.
  await slider.evaluate((el: HTMLInputElement, ms) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setValue.call(el, String(ms))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    ;(window as unknown as { __STORE__: { getState: () => { setRailTab: (t: string) => void } } }).__STORE__.getState().setRailTab('messages')
  }, to)
  await expect.poll(() => length('props'), { timeout: 4000 }).toBe(to)
  // The props' own: messages have theirs, and the window that set it closed with its tab.
  expect(await length('messages')).toBe(messages)
  await expect(slider).toHaveCount(0)
  await expect(button).toHaveText(`Fade, ${(messages / 1000).toFixed(1)} s`)
  await invoke(h.page, 'settings:patch', { props: { transition: { duration: before } } })
})
