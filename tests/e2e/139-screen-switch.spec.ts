/**
 * Switching between the Presentation and Bible screens is still from its
 * first frame.
 *
 * Each screen is built again as it is switched to, and three things settled a
 * frame or two later, so the window visibly moved: the deck outlined slide 1
 * and slid the outline to the selected slide, the program preview was drawn
 * at the wrong size until it was measured, and the left column and the media
 * dock had sizes of their own on each screen, so their seams jumped. Every
 * frame of a switch is read here, from inside the page.
 *
 * The column with the program preview is built once and moved between the
 * two screens: built again, its preview started a new decoder for a clip on
 * the media layer at every switch, and with the graphics card's decoders used
 * up the audience screen's copy of the clip froze. A clip no longer shown is
 * let go of at once.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, nav, type Harness } from './helpers'
import { recordClip } from './media-clip'
import type { MediaAsset } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  // An item of several slides, a later one selected.
  await h.page.evaluate(() => {
    const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> & { items: Array<{ id: string; slides: unknown[] }> } } }).__STORE__.getState()
    const item = st.items.find((i) => i.slides.length >= 4)!
    st.setActiveItem(item.id)
    st.selectSlide(3)
  })
  await expect(h.page.locator('[class*="thumbSelected"]')).toHaveCount(1)
})

test.afterAll(async () => {
  await h?.close()
})

interface Frame {
  t: number
  /** Which thumbnail the deck outlines, by position; -1 for none (or no deck). */
  selected: number
  thumbs: number
  /** The left column, the media dock and the program preview, in pixels. */
  left: number
  dock: number
  preview: string
}

/** Clicks a screen's tab and reads every frame for most of a second. */
const switchTo = (to: 'service' | 'bible'): Promise<Frame[]> =>
  h.page.evaluate(
    (selector) =>
      new Promise<Frame[]>((resolve) => {
        const [, base, text] = /^(.*?):has-text\("(.*)"\)$/.exec(selector) as RegExpExecArray
        const tab = [...document.querySelectorAll(base)].find((b) => b.textContent?.trim().startsWith(text)) as HTMLElement
        const frames: Frame[] = []
        const start = performance.now()
        const read = (): void => {
          // Each slide card's picture, in deck order: the outline is its class.
          const thumbs = Array.from(document.querySelectorAll('[data-slide-index] [data-fit-cell]'))
          const box = (sel: string): DOMRect | null => document.querySelector(sel)?.getBoundingClientRect() ?? null
          const left = box('[data-panel="sidebar"], [data-panel="detected"]')
          const dock = box('[data-panel="mediaDock"]')
          const preview = box('[data-program-preview]')
          frames.push({
            t: Math.round(performance.now() - start),
            selected: thumbs.findIndex((el) => /thumbSelected/.test(el.className)),
            thumbs: thumbs.length,
            left: Math.round(left?.width ?? -1),
            dock: Math.round(dock?.height ?? -1),
            preview: preview ? `${Math.round(preview.x)},${Math.round(preview.width)}x${Math.round(preview.height)}` : ''
          })
          if (performance.now() - start < 800) requestAnimationFrame(read)
          else resolve(frames)
        }
        tab.click()
        requestAnimationFrame(read)
      }),
    nav[to === 'service' ? 'service' : 'bible']
  )

test('a clip on the media layer plays on in the column across a switch, and is let go when the column is', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-139-')), 'loop.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })
  const preview = '[data-rail-host] [data-program-media] video'
  await expect(h.page.locator(preview).first()).toBeAttached()
  await h.page.waitForFunction((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    return !!v && !v.paused && v.readyState >= 2
  }, preview)
  // The element itself, kept by the page to be compared after each switch.
  await h.page.evaluate((sel) => {
    ;(window as unknown as { __clip: Element | null }).__clip = document.querySelector(sel)
  }, preview)
  const same = (): Promise<{ same: boolean; paused: boolean }> =>
    h.page.evaluate((sel) => {
      const kept = (window as unknown as { __clip: HTMLVideoElement }).__clip
      return { same: document.querySelector(sel) === kept, paused: kept.paused }
    }, preview)

  // Bible and back: the very same element, never paused, so no new decoder each time.
  for (const screen of ['bible', 'service', 'bible', 'service'] as const) {
    await goTo(h.page, screen)
    expect(await same(), screen).toEqual({ same: true, paused: false })
  }

  // A screen without the column: the clip is let go at once, not left decoding until it is collected.
  await goTo(h.page, 'timer')
  await expect
    .poll(() =>
      h.page.evaluate(() => {
        const kept = (window as unknown as { __clip: HTMLVideoElement }).__clip
        return { connected: kept.isConnected, src: kept.getAttribute('src'), readyState: kept.readyState }
      })
    )
    .toEqual({ connected: false, src: null, readyState: 0 })
  await goTo(h.page, 'service')
  await expect(h.page.locator(preview).first()).toBeAttached()
  await invoke(h.page, 'program:clearMedia')
})

test('the deck outlines the selected slide from its first frame, and nothing moves as the screens swap', async () => {
  // The panels this reads must be there to be read.
  await expect(h.page.locator('[data-panel="sidebar"]')).toHaveCount(1)
  await expect(h.page.locator('[data-panel="mediaDock"]')).toHaveCount(1)
  // Once there and back first: what is measured is how the two screens look once both have been opened.
  await switchTo('bible')
  const rest = await switchTo('service')
  const settled = rest.at(-1)!
  expect(settled.selected, 'the selected slide is not outlined').toBe(3)

  for (let round = 0; round < 3; round++) {
    const toBible = await switchTo('bible')
    const toDeck = await switchTo('service')
    for (const frames of [toBible, toDeck]) {
      // The same left column and dock on both screens, in every frame.
      expect(new Set(frames.map((f) => f.left)), JSON.stringify(frames)).toEqual(new Set([settled.left]))
      expect(new Set(frames.map((f) => f.dock)), JSON.stringify(frames)).toEqual(new Set([settled.dock]))
      // The program preview is drawn at its size from the first frame it is drawn in.
      expect(new Set(frames.filter((f) => f.preview).map((f) => f.preview)), JSON.stringify(frames)).toEqual(new Set([settled.preview]))
    }
    // Every frame of the deck outlines the selected slide, never the first.
    const deckFrames = toDeck.filter((f) => f.thumbs > 0 && f.selected !== -1)
    expect(deckFrames.length).toBeGreaterThan(0)
    expect(new Set(deckFrames.map((f) => f.selected)), JSON.stringify(toDeck)).toEqual(new Set([3]))
  }
})

test('one screen picked from All outputs fills its space from the first frame', async () => {
  /*
   * Five screens, which All outputs tiles three to a row in two rows: a grid
   * well under one screen's height, in a wide column with a tall pane. The
   * one screen picked then grew three pixels a frame, for a second or more,
   * from the grid's height to its own.
   */
  for (const o of await invoke<Array<{ id: string; windowed?: boolean; enabled: boolean }>>(h.page, 'program:outputs')) {
    if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  }
  const a = await invoke<{ id: string }>(h.page, 'program:addOutput', 'Screen 139 A', null, { windowed: true })
  while ((await invoke<unknown[]>(h.page, 'program:outputs')).length < 5) {
    await invoke(h.page, 'program:addOutput', 'Screen 139 more', null, { windowed: true })
  }
  await h.page.evaluate(() => {
    const panel = document.querySelector('[data-panel="program"]') as HTMLElement
    panel.style.height = '560px'
    panel.style.maxHeight = '560px'
    ;(document.querySelector('[data-panel="rail"]') as HTMLElement).style.width = '560px'
  })
  // The column takes its new width before anything is measured.
  await expect.poll(() => h.page.evaluate(() => Math.round((document.querySelector('[data-program-preview]') as HTMLElement).getBoundingClientRect().width))).toBeGreaterThan(500)
  const pick = (id: string): Promise<number[]> =>
    h.page.evaluate(
      (which) =>
        new Promise<number[]>((resolve) => {
          const st = (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (id: string) => void } } }).__STORE__.getState()
          st.setProgramWatching(which)
          const widths: number[] = []
          const read = (): void => {
            const el = document.querySelector('[data-program-preview]') as HTMLElement | null
            widths.push(el ? Math.round(el.getBoundingClientRect().width) : -1)
            if (widths.length < 45) requestAnimationFrame(read)
            else resolve(widths)
          }
          requestAnimationFrame(read)
        }),
      id
    )
  for (let round = 0; round < 2; round++) {
    const all = await pick('all')
    const one = await pick(a.id)
    // The tiles take the column's width; one screen as wide as the space lets it be, from its first frame.
    expect(new Set(one), JSON.stringify(one)).toEqual(new Set([one[0]]))
    expect(new Set(all), JSON.stringify(all)).toEqual(new Set([all[0]]))
  }
  // As wide as the column, or as tall as the space under the clear buttons: one or the other is full.
  const fit = await h.page.evaluate(() => {
    const pic = (document.querySelector('[data-program-preview]') as HTMLElement).getBoundingClientRect()
    const stack = (document.querySelector('[data-program-preview]') as HTMLElement).parentElement!.parentElement!.getBoundingClientRect()
    const row = (document.querySelector('[data-program-preview]') as HTMLElement).parentElement!.nextElementSibling!.getBoundingClientRect()
    return { widthLeft: Math.round(stack.width - pic.width), heightLeft: Math.round(stack.height - row.height - 8 - pic.height) }
  })
  expect(Math.min(fit.widthLeft, fit.heightLeft), JSON.stringify(fit)).toBeLessThanOrEqual(2)
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (id: string) => void } } }).__STORE__.getState().setProgramWatching('all'))
})
