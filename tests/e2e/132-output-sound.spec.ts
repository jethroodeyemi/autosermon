/**
 * A clip put up with its sound on is heard once: from one audience screen.
 *
 * Every place that draws the program draws the clip, and a clip that is not
 * muted made its sound wherever it was drawn: the preview on the desk, the
 * pictures inside a stage screen, and every audience screen (the livestream's
 * and the room's from Set up screens), each a beat apart from the others.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { recordClip } from './media-clip'
import type { MediaAsset, Output, ProgramState } from '../../src/shared/types'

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
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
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

/** The audience windows open now, by output id. */
const audienceWindows = async (): Promise<Map<string, Page>> => {
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  const wins = new Map<string, Page>()
  for (const o of outputs) {
    if (o.role === 'stage' || !o.enabled) continue
    const needle = `output=${encodeURIComponent(o.id)}`
    const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))
    if (win) wins.set(o.id, win)
  }
  return wins
}

/** The audience screens playing a clip with its sound, by output id. */
const sounding = async (): Promise<string[]> => {
  const out: string[] = []
  for (const [id, win] of await audienceWindows()) {
    const c = await clips(win).catch(() => ({ count: 0, unmuted: 0, playing: 0 }))
    if (c.unmuted > 0) out.push(id)
  }
  return out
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
  // Stage screens have their own switch, as the header's Stage button.
  await invoke(h.page, 'program:setStageLive', true)
  const room = await awaitWindow(audience.id)
  const band = await awaitWindow(stage.id)

  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })

  // The audience's screens play it, and one of them, the one the program names, with its sound.
  await expect.poll(() => clips(room), { timeout: 20_000 }).toMatchObject({ count: 1, playing: 1 })
  const named = (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs?.media
  expect(named, 'the program names no screen to sound').toBeTruthy()
  await expect.poll(sounding, { timeout: 20_000, message: 'not exactly one audience screen sounds' }).toEqual([named])
  expect((await audienceWindows()).size, 'the rig has one audience screen open, not several').toBeGreaterThan(1)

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
  await expect.poll(sounding, { timeout: 20_000 }).toEqual([])
})

test('the sound moves to another screen when its screen is cut or switched off, and the clip plays on', async () => {
  test.setTimeout(120_000)
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-move-')), 'loud.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })
  const first = (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs!.media!
  await expect.poll(sounding, { timeout: 20_000 }).toEqual([first])
  // Every screen's video marked, so the one given the sound is known to carry on rather than start again.
  for (const win of (await audienceWindows()).values()) {
    await win.evaluate(() => {
      const v = document.querySelector('[data-program-media] video') as (HTMLVideoElement & { __132?: boolean }) | null
      if (v) v.__132 = true
    })
  }

  // That screen cut on its own: the others still show the clip, so one of them sounds instead.
  await invoke(h.page, 'program:updateOutput', first, { blackout: true })
  await expect.poll(sounding, { timeout: 20_000 }).toHaveLength(1)
  expect(await sounding()).not.toContain(first)
  await invoke(h.page, 'program:updateOutput', first, { blackout: false })
  await expect.poll(sounding, { timeout: 20_000 }).toEqual([first])

  // Switched off: its window closes, and the sound goes to one still open.
  await invoke(h.page, 'program:updateOutput', first, { enabled: false })
  await expect.poll(sounding, { timeout: 20_000 }).toHaveLength(1)
  const next = (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs?.media
  expect(next).not.toBe(first)
  expect(await sounding()).toEqual([next])
  const given = (await audienceWindows()).get(next!)!
  const same = await given.evaluate(() => {
    const v = document.querySelector('[data-program-media] video') as (HTMLVideoElement & { __132?: boolean }) | null
    return { marked: v?.__132 === true, playing: Boolean(v && !v.paused) }
  })
  expect(same, 'the screen given the sound started its video again').toEqual({ marked: true, playing: true })
  await invoke(h.page, 'program:updateOutput', first, { enabled: true })
  await invoke(h.page, 'program:clearMedia')
})

test('a clip on the media layer is heard from a screen that paints the media', async () => {
  test.setTimeout(120_000)
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-layer-')), 'loud.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })
  const first = (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs!.media!
  await expect.poll(sounding, { timeout: 20_000 }).toEqual([first])
  const was = (await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.id === first)!

  // Media off on the screen that sounds, though it still paints the most layers: the clip is heard from one that draws it.
  await invoke(h.page, 'program:updateOutput', first, { layers: { ...was.layers, media: false } })
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs?.media, { timeout: 20_000 }).not.toBe(first)
  const media = (await invoke<ProgramState>(h.page, 'program:state')).soundOutputs?.media
  expect(media, 'no screen that paints the media sounds').toBeTruthy()
  await expect.poll(sounding, { timeout: 20_000, message: 'not exactly one audience screen sounds' }).toEqual([media])

  await invoke(h.page, 'program:updateOutput', first, { layers: was.layers })
  await invoke(h.page, 'program:clearMedia')
})

test('the Stream page draws the clip in its tiles and monitors without its sound', async () => {
  test.setTimeout(120_000)
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-stream-')), 'loud.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  // This computer as the switcher: the slides are a source, drawn in their tile, and on a monitor while on Preview or Program.
  await invoke(h.page, 'settings:patch', { stream: { switcher: 'app', sender: 'app', cameras: [], overlayOutputId: null, auto: { mode: 'off' } } })
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })
  await goTo(h.page, 'stream')

  const drawn = (): Promise<Clips> =>
    h.page.evaluate(() => {
      const all = Array.from(document.querySelectorAll<HTMLVideoElement>('[data-source] video, [data-monitor] video'))
      return {
        count: all.length,
        unmuted: all.filter((v) => !v.muted).length,
        playing: all.filter((v) => !v.paused && v.readyState >= 2).length
      }
    })
  await expect.poll(async () => (await drawn()).count, { timeout: 20_000, message: 'the Stream page draws no picture of the clip' }).toBeGreaterThan(0)
  expect((await drawn()).unmuted, 'a picture on the Stream page plays the clip\'s sound').toBe(0)

  await invoke(h.page, 'program:clearMedia')
  await goTo(h.page, 'service')
})

/** The clips this computer plays itself while no audience screen is open: how many, how many not muted, how many running. */
const heard = (page: Page): Promise<Clips> =>
  page.evaluate(() => {
    // Played in a closed shadow root, out of reach of the page's queries: the app hands them over.
    const all = (window as unknown as { __HEARD__?: () => HTMLAudioElement[] }).__HEARD__?.() ?? []
    return {
      count: all.length,
      unmuted: all.filter((a) => !a.muted).length,
      playing: all.filter((a) => !a.paused && a.readyState >= 2).length
    }
  })

test('with no audience screen open the clip is heard from this computer, and from a screen again once one opens', async () => {
  test.setTimeout(120_000)
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-desk-')), 'loud.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  // Audience off: every audience window closes, and with it the only player of the clip's sound.
  await invoke(h.page, 'program:setLive', false)
  await expect.poll(async () => (await audienceWindows()).size, { timeout: 20_000 }).toBe(0)
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: false })
  expect((await invoke<ProgramState>(h.page, 'program:state')).deskSound, 'the program says a screen plays it').toBe(true)

  // The desk plays it once, with no picture, and its previews still say nothing.
  await expect.poll(() => heard(h.page), { timeout: 20_000, message: 'this computer does not play the clip' }).toEqual({ count: 1, unmuted: 1, playing: 1 })
  expect((await clips(h.page)).unmuted, 'a preview on the desk plays the clip\'s sound').toBe(0)

  // What quiets a clip on a screen quiets it here: the media controls' sound, and a blackout.
  await invoke(h.page, 'program:mediaTransport', { action: 'sound', on: false })
  await expect.poll(async () => (await heard(h.page)).unmuted, { timeout: 20_000 }).toBe(0)
  await invoke(h.page, 'program:mediaTransport', { action: 'sound', on: true })
  await expect.poll(async () => (await heard(h.page)).unmuted, { timeout: 20_000 }).toBe(1)
  await invoke(h.page, 'program:blackout', true)
  await expect.poll(async () => (await heard(h.page)).unmuted, { timeout: 20_000 }).toBe(0)
  await invoke(h.page, 'program:blackout', false)
  await expect.poll(async () => (await heard(h.page)).unmuted, { timeout: 20_000 }).toBe(1)

  // Audience on: one screen plays it, and this computer stops.
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(sounding, { timeout: 20_000, message: 'no audience screen took the sound back' }).toHaveLength(1)
  await expect.poll(async () => (await heard(h.page)).count, { timeout: 20_000, message: 'this computer still plays the clip' }).toBe(0)
  expect((await invoke<ProgramState>(h.page, 'program:state')).deskSound).toBe(false)

  // Taken down with the screens off, it is quiet everywhere.
  await invoke(h.page, 'program:setLive', false)
  await expect.poll(async () => (await heard(h.page)).unmuted, { timeout: 20_000 }).toBe(1)
  await invoke(h.page, 'program:clearMedia')
  await expect.poll(async () => (await heard(h.page)).count, { timeout: 20_000 }).toBe(0)
  await invoke(h.page, 'program:setLive', true)
})
