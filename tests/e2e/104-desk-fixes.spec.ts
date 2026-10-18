/**
 * Four things an operator met on a fresh install, each driven the way they met it.
 *
 * - A screen's blackout came back on the next launch, and nothing outside
 *   Settings said so: the header read "Output on" over a black screen.
 * - Videos played in every slide thumbnail.
 * - The Program preview's output choice went back to All outputs whenever
 *   the screen changed.
 * - Editing a slide's words made them jump to the top of their box.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { MediaAsset, Output, ProgramState, ServiceItem, Slide, TextLayer } from '../../src/shared/types'

let h: Harness

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const chip = () => h.page.locator('header [data-blackout-chip]')

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------ blackout */

test.describe('blackout', () => {
  test('the program’s own blackout shows in the header, and one click ends it', async () => {
    await expect(chip()).toHaveCount(0)
    await invoke(h.page, 'program:blackout', true)
    await expect(chip()).toHaveText('Blacked out')
    await chip().click()
    await expect.poll(async () => (await program()).blackout).toBe(false)
    await expect(chip()).toHaveCount(0)
  })

  test('one screen’s blackout is named in the header and the Program panel', async () => {
    const [first] = await invoke<Output[]>(h.page, 'program:outputs')
    expect(first, 'the harness has no output to black out').toBeTruthy()
    await invoke(h.page, 'program:updateOutput', first.id, { enabled: true, blackout: true })
    await expect(chip()).toHaveText(`${first.name} blacked out`)

    // Live, the status line must not call that screen live.
    await invoke(h.page, 'program:setLive', true)
    const status = h.page.locator('[data-right-rail]').getByText(new RegExp(`${first.name} blacked out`))
    await expect(status.first()).toBeVisible()
    await invoke(h.page, 'program:setLive', false)

    await chip().click()
    await expect
      .poll(async () => (await program()).outputs.find((o) => o.id === first.id)?.blackout)
      .toBe(false)
  })

  test('a screen left blacked out at closing is not blacked out on the next launch', async () => {
    const [first] = await invoke<Output[]>(h.page, 'program:outputs')
    await invoke(h.page, 'program:updateOutput', first.id, { blackout: true })
    // Saved as it is: the setting really reached the file before closing.
    await expect
      .poll(async () => {
        const s = await invoke<{ display: { outputs: Output[] } }>(h.page, 'settings:get')
        return s.display.outputs.find((o) => o.id === first.id)?.blackout
      })
      .toBe(true)

    const profile = h.userData
    await h.app.close()
    h = await launch({ userData: profile })
    await goTo(h.page, 'service')

    const st = await program()
    expect(st.outputs.find((o) => o.id === first.id), 'the screen itself must come back').toBeTruthy()
    expect(st.outputs.filter((o) => o.blackout).map((o) => o.name), 'no screen may start blacked out').toEqual([])
    expect(st.blackout).toBe(false)
    await expect(chip()).toHaveCount(0)

    // An unrelated settings change must not bring the stored blackout back.
    await invoke(h.page, 'settings:patch', { panels: { e2e104: [1] } })
    await h.page.waitForTimeout(600)
    expect((await program()).outputs.filter((o) => o.blackout)).toEqual([])
  })
})

/* ---------------------------------------------------------- thumbnails */

test('a video in a slide thumbnail holds still, and plays on the program', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-104-'))
  const file = join(dir, '104-loop.mp4')
  writeFileSync(file, Buffer.from('104 loop'))
  const [asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(asset?.kind).toBe('video')

  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const item = items.find((i) => i.slides.length > 0)!
  const slides: Slide[] = item.slides.map((sl, i) =>
    i === 0
      ? { ...sl, background: { type: 'video', value: '', assetId: asset.id, fit: 'cover', loop: true, autoplay: true, muted: true } }
      : sl
  )
  await invoke(h.page, 'library:saveItem', { ...item, slides })
  await h.page.evaluate((id) => window.__STORE__.getState().refreshLibrary().then(() => window.__STORE__.getState().setActiveItem(id)), item.id)

  // Drawn from its poster frame, or, for a file with none (this one is not a real clip), from a video that holds its first frame.
  const card = h.page.locator('[data-slide-index="0"]').first()
  await expect(card.locator('video, img[data-media-poster]').first()).toBeAttached({ timeout: 10_000 })
  const videos = await card.evaluate((el) =>
    Array.from(el.querySelectorAll('video')).map((v) => ({ autoplay: v.autoplay, paused: v.paused }))
  )
  expect(videos.every((v) => !v.autoplay), 'a thumbnail must not autoplay').toBe(true)
  expect(videos.every((v) => v.paused)).toBe(true)

  // The program preview is the live picture: there, it plays as authored.
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: slides[0] })
  const live = h.page.locator('[data-right-rail] video').first()
  await expect(live).toBeAttached({ timeout: 10_000 })
  expect(await live.evaluate((v: HTMLVideoElement) => v.autoplay)).toBe(true)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
})

/* ------------------------------------------------- the preview's choice */

test('the Program preview keeps the output chosen when the screen changes', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  const target = outputs[0]
  await goTo(h.page, 'service')
  const picker = h.page.locator('button[title="Output to preview"]').first()
  await picker.click()
  await h.page
    .locator('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')
    .filter({ hasText: new RegExp(`^${target.name}`) })
    .first()
    .click()
  await expect(picker).toContainText(target.name)

  await goTo(h.page, 'bible')
  await goTo(h.page, 'timer')
  await goTo(h.page, 'service')
  await expect(h.page.locator('button[title="Output to preview"]').first()).toContainText(target.name)

  // And the Bible screen's copy of the rail shows the same choice.
  await goTo(h.page, 'bible')
  await expect(h.page.locator('button[title="Output to preview"]').first()).toContainText(target.name)
  await goTo(h.page, 'service')
})

/* ------------------------------------------------------- editing words */

test.describe('editing a slide’s words', () => {
  let itemId = ''
  const words = 'Our Year of Abundance\n2026'

  test.beforeAll(async () => {
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const item = items.find((i) => i.slides.some((s) => s.layers.some((l) => l.kind === 'text')))!
    itemId = item.id
    const slides = item.slides.map((sl, i) => {
      if (i !== 0) return sl
      return {
        ...sl,
        layers: sl.layers.map((l) =>
          l.kind === 'text'
            ? ({
                ...l,
                text: words,
                rect: { x: 100, y: 100, w: 1720, h: 880 },
                style: { ...l.style, verticalAlign: 'middle', align: 'center', autofit: 'shrink', fontSize: 120 }
              } as TextLayer)
            : l
        )
      }
    })
    await invoke(h.page, 'library:saveItem', { ...item, slides })
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
  })

  /** Where the words are drawn on the editor canvas, measured from the glyphs themselves. */
  const measure = (selector: string) =>
    h.page.evaluate((sel) => {
      const frame = document.querySelector('[class*="frame"]') as HTMLElement
      const el = (sel
        ? frame.querySelector(sel)
        : [...frame.querySelectorAll<HTMLElement>('div')].find(
            (d) => d.style.whiteSpace === 'pre-wrap' && d.textContent?.startsWith('Our Year')
          )) as HTMLElement | null
      if (!el) return null
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = range.getBoundingClientRect()
      return { top: r.top, left: r.left, width: r.width, height: r.height, size: getComputedStyle(el).fontSize }
    }, selector)

  test('the words stay where they are when editing starts', async () => {
    await h.page.evaluate((id) => window.__STORE__.getState().setOverlay({ editorOpen: true, editorItemId: id }), itemId)
    await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
    await h.page.waitForTimeout(400)

    const before = await measure('')
    expect(before, 'the words are not on the canvas').not.toBeNull()

    // A double-click on the words, as an operator starts typing.
    await h.page.mouse.dblclick(before!.left + before!.width / 2, before!.top + before!.height / 2)
    const editable = h.page.locator('[data-editing-text]')
    await expect(editable).toBeVisible()
    await expect(editable).toBeFocused()
    const during = await measure('[data-editing-text]')

    expect(during!.size, 'the size must not change').toBe(before!.size)
    expect(Math.abs(during!.top - before!.top), 'the words jumped vertically').toBeLessThan(2)
    expect(Math.abs(during!.left - before!.left), 'the words jumped sideways').toBeLessThan(2)
    expect(Math.abs(during!.height - before!.height)).toBeLessThan(2)
  })

  test('what is typed, line breaks included, is what is saved', async () => {
    const editable = h.page.locator('[data-editing-text]')
    await editable.press('End')
    await h.page.keyboard.press('ControlOrMeta+End')
    await h.page.keyboard.type(' Amen')
    await h.page.keyboard.press('Enter')
    await h.page.keyboard.type('Hallelujah')

    // Typing reached the editor's document, not just the screen.
    await expect(editable).toHaveText(/Amen\s*Hallelujah$/)

    // Leave editing by clicking the empty canvas, then save.
    const frame = h.page.locator('[class*="frame"]').first()
    const box = (await frame.boundingBox())!
    await h.page.mouse.click(box.x + 6, box.y + 6)
    await expect(editable).toHaveCount(0)
    await h.page.locator('button[title^="Save ("]').click()
    await h.page.waitForTimeout(400)

    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const layer = items.find((i) => i.id === itemId)!.slides[0].layers.find((l) => l.kind === 'text') as TextLayer
    expect(layer.text).toBe(`${words} Amen\nHallelujah`)

    await h.page.keyboard.press('Escape')
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ editorOpen: false }))
  })
})

/* ------------------------------------------ the transcript dragged up */

test('the transcript dragged all the way up leaves the list above its header, at any window height', async () => {
  const { page } = h
  await goTo(page, 'bible')
  const group = '[data-panel-group="leftColumn"]:visible'
  const list = page.locator(`${group} > [data-panel="list"]`)
  const transcript = page.locator(`${group} > [data-panel="transcript"]`)
  const header = list.getByText('Paraphrase', { exact: true })
  const box = async (l: typeof list) => (await l.boundingBox())!

  // A real drag, past the top of the window.
  const handle = await box(page.locator(`${group} > [role="separator"]`))
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  for (const y of [400, 200, 60, 0]) await page.mouse.move(handle.x + handle.width / 2, y, { steps: 4 })
  await page.mouse.up()

  const clear = async (): Promise<void> => {
    expect((await box(list)).height).toBeGreaterThanOrEqual(159)
    // The Detected header used to run under the transcript's.
    const words = await box(header)
    expect(words.y + words.height).toBeLessThanOrEqual((await box(transcript)).y)
  }
  await clear()

  // A smaller window takes its height from the transcript, not from the list.
  const resize = (w: number, ht: number): Promise<void> =>
    h.app.evaluate(({ BrowserWindow }, [width, height]) => {
      BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.isVisible())?.setSize(width, height)
    }, [w, ht])
  const [w0, h0] = await h.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.isVisible())!.getSize()
  )
  await resize(w0, 640)
  await page.waitForTimeout(250)
  await clear()
  expect((await box(transcript)).height).toBeGreaterThanOrEqual(149)

  await resize(w0, h0)
  await page.locator(`${group} > [role="separator"]`).dblclick()
  await goTo(page, 'service')
})
