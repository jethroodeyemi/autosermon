/**
 * A clip put up with its sound on is heard once: from the audience's screen.
 *
 * Every place that draws the program draws the clip, and a clip that is not
 * muted made its sound wherever it was drawn: the preview on the desk, and the
 * pictures inside a stage screen, each a beat apart from the real one.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { recordClip } from './media-clip'
import type { MediaAsset, Output } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'program:setDisplay', null)
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clearMedia').catch(() => undefined)
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs.filter((x) => x.windowed)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
})

async function awaitWindow(id: string): Promise<Page> {
  const needle = `output=${encodeURIComponent(id)}`
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      return win
    }
    await h.page.waitForTimeout(100)
  }
  throw new Error('the window never opened')
}

interface Clips {
  count: number
  unmuted: number
  playing: number
}

/** The clips a page draws: how many, how many are not muted, and how many are running. */
const clips = (page: Page): Promise<Clips> =>
  page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('video'))
    return {
      count: all.length,
      unmuted: all.filter((v) => !v.muted).length,
      playing: all.filter((v) => !v.paused && v.readyState >= 2).length
    }
  })

test('a clip with its sound on is silent in the previews and the stage screen, and sounds on the audience screen', async () => {
  test.setTimeout(120_000)
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-sound-')), 'loud.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  const audience = await invoke<Output>(h.page, 'program:addOutput', 'Sound room', null, { windowed: true })
  const made = await invoke<Output[]>(h.page, 'program:setupScreens')
  const stage = made.find((o) => o.name === 'Stage')!
  // The layout with the current slide as a picture: that is where a clip is drawn on a stage screen.
  await invoke(h.page, 'program:updateOutput', stage.id, { stageLayoutId: 'stage-pictures' })
  const room = await awaitWindow(audience.id)
  const band = await awaitWindow(stage.id)

  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })

  // The audience's screen plays it, with its sound.
  await expect.poll(() => clips(room), { timeout: 20_000 }).toMatchObject({ count: 1, unmuted: 1, playing: 1 })

  // The desk's previews show it and say nothing.
  await expect
    .poll(async () => (await clips(h.page)).count, { timeout: 20_000, message: 'the desk shows no preview of the clip' })
    .toBeGreaterThan(0)
  expect((await clips(h.page)).unmuted, 'a preview on the desk plays the clip\'s sound').toBe(0)

  // The stage screen's pictures do too.
  await expect.poll(async () => (await clips(band)).count, { timeout: 20_000, message: 'the stage screen draws no picture of the clip' }).toBeGreaterThan(0)
  expect((await clips(band)).unmuted, 'the stage screen plays the clip\'s sound').toBe(0)

  // Putting it up muted changes nothing on the audience screen but the sound.
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })
  await expect.poll(() => clips(room), { timeout: 20_000 }).toMatchObject({ count: 1, unmuted: 0 })
})
