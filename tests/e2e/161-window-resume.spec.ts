/**
 * The operator window loaded again mid-service, the chapter browser's
 * settings writes, and the header's shortcut hints.
 *
 *  - A crashed window comes back by Reload (windows.ts reviveOnCrash). It
 *    started as a fresh one: Auto live off, pushed to the director, and the
 *    transcript, the cards and the notes empty for the rest of the sermon,
 *    though the main process still held them.
 *  - Every chapter opened in the browser was a settings write, sent to every
 *    window and phone; following a reading through the chapters wrote on the
 *    live path. It is written once it settles.
 *  - The header said Ctrl+K and Ctrl+, whatever Settings → Hotkeys held.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, NO_AI_KEYS, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { Detection, MainEvent, Settings, TranscriptLine, TranscriptionStatus } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.describe.configure({ mode: 'serial', timeout: 60_000 })

const ready = async (): Promise<void> => {
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await h.page.waitForFunction(() => {
    const s = (window as unknown as { __STORE__?: { getState: () => { ready: boolean } } }).__STORE__
    return s?.getState().ready === true
  })
}

const setAutoLive = (on: boolean): Promise<void> =>
  h.page.evaluate((v) => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } } }).__STORE__.getState().setAutoLive(v)
  }, on)

test.beforeAll(async () => {
  h = await launch({ env: NO_AI_KEYS })
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    bible: { paraphrase: { mode: 'offline' } }
  })
})

test.afterAll(async () => {
  await setAutoLive(false).catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('a window loaded again mid-service keeps Auto live, the transcript and the cards', async () => {
  await invoke(h.page, 'transcribe:start', 'remote')
  await expect.poll(async () => (await storeState<TranscriptionStatus>(h.page, 'transcription')).state, { timeout: 8000 }).toBe('listening')
  await setAutoLive(true)
  await invoke(h.page, 'transcribe:pushText', 'turn with me now to Romans chapter 8 verse 28', true)
  await expect
    .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).some((d) => d.ref.startsWith('Romans 8:28')), { timeout: 8000 })
    .toBe(true)

  await h.page.reload()
  await ready()

  expect(await storeState<boolean>(h.page, 'autoLive'), 'Auto live after the reload').toBe(true)
  expect((await storeState<TranscriptionStatus>(h.page, 'transcription')).state).toBe('listening')
  const lines = await storeState<TranscriptLine[]>(h.page, 'transcript')
  expect(lines.some((l) => /Romans chapter 8/i.test(l.text)), 'the transcript so far').toBe(true)
  const cards = await storeState<Detection[]>(h.page, 'detections')
  expect(cards.filter((d) => d.ref.startsWith('Romans 8:28')), 'the card heard before, once').toHaveLength(1)

  // Turned off and loaded again, it stays off.
  await setAutoLive(false)
  await h.page.reload()
  await ready()
  expect(await storeState<boolean>(h.page, 'autoLive'), 'Auto live off after the reload').toBe(false)

  await invoke(h.page, 'transcribe:stop')
})

test('browsing chapters writes the position once, when it settles', async () => {
  const browsed = ['John 4', 'John 5', 'John 6', 'John 7']
  // Whatever an earlier test left waiting is written first.
  await h.page.waitForTimeout(2000)
  await h.page.evaluate((refs) => {
    const w = window as unknown as { __settingsWrites?: number; autosermon: { on: (fn: (e: MainEvent) => void) => () => void } }
    w.__settingsWrites = 0
    w.autosermon.on((e) => {
      if (e.type === 'settings:changed' && refs.includes(e.settings.bible.lastChapter)) w.__settingsWrites = (w.__settingsWrites ?? 0) + 1
    })
  }, browsed)
  for (const ref of browsed) {
    await h.page.evaluate(
      (r) => (window as unknown as { __STORE__: { getState: () => { loadChapter: (ref: string) => Promise<void> } } }).__STORE__.getState().loadChapter(r),
      ref
    )
  }
  const writes = (): Promise<number> => h.page.evaluate(() => (window as unknown as { __settingsWrites: number }).__settingsWrites)
  expect(await writes(), 'writes while browsing').toBe(0)
  await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).bible.lastChapter, { timeout: 5000 }).toBe('John 7')
  expect(await writes()).toBe(1)
})

test.describe('the header’s shortcut hints', () => {
  const hotkeys = async (): Promise<Settings['hotkeys']> => (await invoke<Settings>(h.page, 'settings:get')).hotkeys
  let before: Settings['hotkeys']

  test.beforeAll(async () => {
    before = await hotkeys()
  })

  test.afterAll(async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: before })
  })

  test('name the key bound in Settings → Hotkeys, and nothing for one switched off', async () => {
    const search = h.page.locator('header [data-tour="search"]')
    await expect(search.locator('kbd')).toHaveText(/K$/)

    await invoke(h.page, 'settings:patch', { hotkeys: { ...before, slideSearch: { key: 'Shift+Alt+F', enabled: true } } })
    await expect(search.locator('kbd')).toHaveText(/F$/)
    await expect(search).toHaveAttribute('title', /\(.*F\)$/)

    await invoke(h.page, 'settings:patch', { hotkeys: { ...before, slideSearch: { key: 'Shift+Alt+F', enabled: false }, openAssistant: { key: 'Shift+A', enabled: false } } })
    await expect(search.locator('kbd')).toHaveCount(0)
    await expect(search).toHaveAttribute('title', 'Search library')
    await expect(h.page.locator('header nav button:has-text("Assistant")')).toHaveAttribute('title', 'AI assistant')
  })
})
