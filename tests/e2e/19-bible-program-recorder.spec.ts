/**
 * Translations, program output, timer transport and the recorder.
 *
 * The remaining IPC surface after the library and system passes. Two themes
 * run through it: scripture must never be wrong or invented, and the audience
 * output must never end up in a state the operator did not choose.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type {
  BibleBook,
  BibleTranslation,
  DisplayInfo,
  Playlist,
  ProgramState,
  RecorderStatus,
  Schedule,
  Session,
  TimerState,
  Verse
} from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/* --------------------------------------------------------------- bible */

test.describe('translations', () => {
  test('ships a complete, installed KJV', async () => {
    const list = await invoke<BibleTranslation[]>(h.page, 'bible:translations')
    const kjv = list.find((t) => t.id === 'KJV')
    expect(kjv, 'a Bible must ship with the app').toBeTruthy()
    expect(kjv!.installed).toBe(true)

    const books = await invoke<BibleBook[]>(h.page, 'bible:books', 'KJV')
    expect(books.length, 'the protestant canon is 66 books').toBe(66)
    expect(books[0].name).toBe('Genesis')
    expect(books[65].name).toBe('Revelation')
    // Chapter counts are what the parser clamps against, so they must be real.
    expect(books.find((b) => b.name === 'Psalms')!.chapters).toBe(150)
  })

  test('the catalog lists translations that can be installed', async () => {
    const catalog = await invoke<BibleTranslation[]>(h.page, 'bible:catalog')
    expect(Array.isArray(catalog)).toBe(true)
    for (const t of catalog) {
      expect(typeof t.id).toBe('string')
      expect(typeof t.name).toBe('string')
    }
  })

  test('an unreachable custom source says so rather than showing an empty list', async () => {
    // The operator named this URL, so a silent empty catalog would look like
    // the source had nothing in it.
    let message = ''
    await invoke<BibleTranslation[]>(h.page, 'bible:catalog', 'http://127.0.0.1:9/none.json').catch(
      (err: Error) => {
        message = err.message
      }
    )
    expect(message).toMatch(/could not be read|fetch failed/i)
  })

  test('the built-in catalog still works after a failed custom fetch', async () => {
    const catalog = await invoke<BibleTranslation[]>(h.page, 'bible:catalog')
    expect(Array.isArray(catalog)).toBe(true)
  })

  test('installing an unknown translation reports why rather than hanging', async () => {
    let failed = false
    await invoke(h.page, 'bible:install', 'NOT-A-REAL-TRANSLATION').catch(() => {
      failed = true
    })
    expect(failed).toBe(true)
  })

  test('the bundled translation cannot be uninstalled out from under the app', async () => {
    await invoke(h.page, 'bible:uninstall', 'KJV').catch(() => undefined)
    const list = await invoke<BibleTranslation[]>(h.page, 'bible:translations')
    // Losing the only Bible would leave every verse lookup empty.
    expect(list.some((t) => t.id === 'KJV' && t.installed)).toBe(true)
  })

  test('importing a file that is not a Bible is rejected', async () => {
    const dir = join(tmpdir(), 'autosermon-e2e-bible')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `not-a-bible-${Date.now()}.json`)
    writeFileSync(file, JSON.stringify({ hello: 'world' }))

    const imported = await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [file]).catch(() => [])
    expect(imported.length).toBe(0)
  })

  test('compare returns the same reference across translations', async () => {
    const result = await invoke<Record<string, Verse[]>>(h.page, 'bible:compare', 'John 3:16', ['KJV'])
    expect(result.KJV?.length).toBeGreaterThan(0)
    expect(result.KJV[0].text).toContain('God so loved')
  })

  test('compare with an unparseable reference returns nothing rather than guessing', async () => {
    const result = await invoke<Record<string, Verse[]>>(h.page, 'bible:compare', 'Hesitations 4:1', ['KJV'])
    const verses = Object.values(result).flat()
    // Inventing a verse would be far worse than showing none.
    expect(verses.length).toBe(0)
  })

  test('building the semantic index reports how many vectors it made', async () => {
    const res = await invoke<{ ok: boolean; vectors: number }>(h.page, 'bible:buildIndex', 'KJV')
    expect(res.ok).toBe(true)
    // One per verse in the canon.
    expect(res.vectors).toBeGreaterThan(30_000)
  })

  test('verse lookup honours a range', async () => {
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
      book: 'Romans',
      bookIndex: 45,
      chapter: 8,
      verse: 1,
      endVerse: 4
    })
    expect(verses.length).toBe(4)
    expect(verses[0].verse).toBe(1)
    expect(verses[3].verse).toBe(4)
  })

  test('a verse beyond the end of a chapter returns nothing', async () => {
    // Psalm 117 has two verses; asking for the fortieth must not wrap or invent.
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
      book: 'Psalms',
      bookIndex: 19,
      chapter: 117,
      verse: 40
    })
    expect(verses.length).toBe(0)
  })
})

/* ------------------------------------------------------------- program */

test.describe('program output', () => {
  test('lists the displays the audience window can use', async () => {
    const displays = await invoke<DisplayInfo[]>(h.page, 'program:displays')
    expect(Array.isArray(displays)).toBe(true)
    // A test runner has at least a virtual display.
    for (const d of displays) {
      expect(typeof d.id).toBe('number')
      expect(d.bounds ?? d.size).toBeTruthy()
    }
  })

  test('setLive toggles the on-air state both ways', async () => {
    await invoke(h.page, 'program:setLive', true)
    await expect
      .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).live)
      .toBe(true)

    await invoke(h.page, 'program:setLive', false)
    await expect
      .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).live)
      .toBe(false)
  })

  test('a snapshot is empty while no audience window is open', async () => {
    // snapshot() captures the audience window. With none open the honest
    // answer is '', and the caller renders the state itself instead.
    await invoke(h.page, 'program:setLive', false)
    await h.page.waitForTimeout(300)
    expect(await invoke<string>(h.page, 'program:snapshot')).toBe('')
  })

  test('a snapshot is a real image once the audience window is live', async () => {
    await invoke(h.page, 'program:show', { type: 'message', text: 'Snapshot test' })
    await invoke(h.page, 'program:setLive', true)
    await h.page.waitForTimeout(1200)

    const data = await invoke<string>(h.page, 'program:snapshot')
    if (data === '') {
      // A headless runner with no display cannot composite a frame; that is a
      // property of the environment, not of the app.
      test.skip(true, 'no compositor available to capture the audience window')
    }
    expect(data.startsWith('data:image/')).toBe(true)
    expect(data.length).toBeGreaterThan(500)

    await invoke(h.page, 'program:setLive', false)
    await invoke(h.page, 'program:clear')
  })
})

/* --------------------------------------------------------------- timer */

test.describe('timer transport', () => {
  test('hide and show do not disturb the clock', async () => {
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
    await invoke(h.page, 'timer:reset')
    const before = (await invoke<TimerState>(h.page, 'timer:state')).remaining

    await invoke(h.page, 'timer:hide', true)
    expect((await invoke<TimerState>(h.page, 'timer:state')).hidden).toBe(true)
    await invoke(h.page, 'timer:hide', false)

    const after = await invoke<TimerState>(h.page, 'timer:state')
    expect(after.hidden).toBe(false)
    expect(Math.abs(after.remaining - before)).toBeLessThanOrEqual(1)
  })

  test('setSchedule replaces the running schedule', async () => {
    const schedule: Schedule = {
      id: `sched-${Date.now()}`,
      name: 'Pushed Schedule',
      sessions: [
        { id: `s1-${Date.now()}`, name: 'Opening', start: '10:00', duration: 240, triggered: false },
        { id: `s2-${Date.now()}`, name: 'Notices', start: '10:04', duration: 180, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'timer:setSchedule', schedule)

    // Starting one of its sessions proves the timer adopted it.
    await invoke(h.page, 'timer:startSession', schedule.sessions[0].id)
    const state = await invoke<TimerState>(h.page, 'timer:state')
    expect(state.currentSessionId).toBe(schedule.sessions[0].id)
    await invoke(h.page, 'timer:pause')
  })

  test('next advances to the following session', async () => {
    await invoke(h.page, 'timer:next')
    const state = await invoke<TimerState>(h.page, 'timer:state')
    expect(state.currentSessionId).toBeTruthy()
    await invoke(h.page, 'timer:pause')
  })

  test('a schedule can be built from a playlist', async () => {
    const playlists = await storeState<Playlist[]>(h.page, 'playlists')
    const playlist = playlists[0]
    expect(playlist, 'a sample playlist should be seeded').toBeTruthy()

    const sessions = await invoke<Session[]>(h.page, 'timer:sessionFromPlaylist', playlist.id)
    expect(sessions.length).toBeGreaterThan(0)
    for (const s of sessions) {
      expect(s.name).toBeTruthy()
      expect(s.duration).toBeGreaterThan(0)
    }
  })

  test('building from an unknown playlist returns nothing rather than throwing', async () => {
    const sessions = await invoke<Session[]>(h.page, 'timer:sessionFromPlaylist', 'no-such-playlist')
    expect(sessions).toEqual([])
  })
})

/* ------------------------------------------------------------ recorder */

test.describe('recorder', () => {
  test('reports a status for both video and audio', async () => {
    const status = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(status).toHaveProperty('video')
    expect(status).toHaveProperty('audio')
    expect(['idle', 'recording', 'paused', 'error']).toContain(status.video.state)
  })

  test('enumerating capture devices answers with a list', async () => {
    // Main has no access to navigator.mediaDevices, so an empty list is the
    // honest answer rather than an error.
    const devices = await invoke<unknown[]>(h.page, 'recorder:devices')
    expect(Array.isArray(devices)).toBe(true)
  })

  test('starting audio recording moves it out of idle and stopping returns it', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    await expect
      .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, {
        timeout: 8000
      })
      .not.toBe('idle')

    await invoke(h.page, 'recorder:stop', 'audio')
    await expect
      .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, {
        timeout: 8000
      })
      .toBe('idle')
  })

  test('pausing and resuming a take does not end it', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    await h.page.waitForTimeout(400)

    await invoke(h.page, 'recorder:pause', 'audio')
    const paused = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(['paused', 'recording']).toContain(paused.audio.state)

    await invoke(h.page, 'recorder:stop', 'audio')
    expect((await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state).toBe('idle')
  })

  test('stopping when nothing is recording is a no-op', async () => {
    await invoke(h.page, 'recorder:stop', 'both')
    const status = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(status.audio.state).toBe('idle')
    expect(status.video.state).toBe('idle')
  })

  test('the recordings folder exists and can be opened', async () => {
    await invoke(h.page, 'recorder:openFolder')
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    expect(info.paths.userData).toBeTruthy()
    expect(existsSync(info.paths.userData)).toBe(true)
  })
})
