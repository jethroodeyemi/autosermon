/**
 * Settings: the parts 05, 12 and 15 leave alone.
 *
 * 05 proves a handful of settings change behaviour, 12 proves every leaf
 * round-trips, and 15 covers bible / features / hotkeys / web output / theme.
 * What none of them touch is:
 *
 *  - the validation tables in `sanitize()` as a whole. 12 tests exactly one
 *    clamp (bible.threshold) and one enum (transcription.mode); the other ten
 *    ranges and nine enums have never been exercised, and neither has the
 *    second entry point into sanitize — `settings:import`, which replaces the
 *    whole blob from a file that arrived by email.
 *  - the pages with the thinnest coverage: Songs (section hotkeys), Network
 *    (API token, remote-media PIN), Recorder (file naming), Display (timer),
 *    Account (device name), AI providers (assistant switch).
 *
 * Every behavioural test here drives the setting through the same IPC the
 * settings pages use and then asks whatever consumes it — a keystroke, an HTTP
 * request to the LAN server, the filename the recorder opened — rather than
 * reading the value back.
 *
 * Four tests are written to the contract the product states for itself and
 * currently fail. They are left failing on purpose, not adjusted to match:
 *
 *   - two on validation (`sanitize`'s own promise that "the defaults are the
 *     fallback, so the app is always in a state it can run in"): midi.*,
 *     display.timer.fontSize, transcription.sampleRate, display.ndi.fps and
 *     recorder.naming have no entry in its tables and are stored raw.
 *   - one on Display › Show timer, which does not reach the output until some
 *     unrelated program action republishes the state.
 *   - one on import, which adopts the deviceId out of the imported file — the
 *     identity 12-settings-sweep records as "assigned once at first run".
 */
import { expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { ServerStatus } from '../../src/shared/ipc'
import type { RecorderStatus, Settings } from '../../src/shared/types'

let h: Harness
let scratch: string

test.beforeAll(async () => {
  h = await launch()
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-33-'))
})

test.afterAll(async () => {
  await h?.close()
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

const get = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const patch = (p: unknown): Promise<Settings> => invoke<Settings>(h.page, 'settings:patch', p)

/** Builds a nested patch object from a dotted path. */
const nest = (path: string[], value: unknown): Record<string, unknown> =>
  path.reduceRight<unknown>((acc, key) => ({ [key]: acc }), value) as Record<string, unknown>

const read = (obj: unknown, path: string[]): unknown =>
  path.reduce<unknown>((acc, key) => (acc as Record<string, unknown>)?.[key], obj)

/** A port nothing is listening on — 9876 is often held by a dev instance. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })

/** Starts the LAN server on a free port and returns its loopback origin. */
async function startServerHere(): Promise<string> {
  const port = await freePort()
  await patch({ network: { port }, display: { web: { port } } })
  await invoke(h.page, 'server:start')
  await expect
    .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).running, { timeout: 15_000 })
    .toBe(true)
  const status = await invoke<ServerStatus>(h.page, 'server:status')
  // It binds 0.0.0.0, so loopback reaches it whatever the LAN address is.
  return `http://127.0.0.1:${status.port}`
}

async function stopServerHere(): Promise<void> {
  await invoke(h.page, 'server:stop')
  await expect
    .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).running, { timeout: 15_000 })
    .toBe(false)
}

/* ===================================================================== */
/* validation                                                            */
/* ===================================================================== */

/**
 * Mirrors `RANGES` in src/main/services/settings.ts. Written out as a literal
 * on purpose: importing the product's own table would make this test agree
 * with whatever the product currently says, and the point is to pin the bands.
 */
const RANGES: Array<{ path: string[]; lo: number; hi: number }> = [
  { path: ['bible', 'threshold'], lo: 0, hi: 100 },
  { path: ['bible', 'paraphrase', 'threshold'], lo: 0, hi: 100 },
  { path: ['bible', 'paraphrase', 'minChunkWords'], lo: 0, hi: 100 },
  { path: ['bible', 'paraphrase', 'maxChunkWords'], lo: 0, hi: 200 },
  { path: ['bible', 'paraphrase', 'priorChunks'], lo: 0, hi: 20 },
  { path: ['transcription', 'silenceTimeout'], lo: 0, hi: 120 },
  { path: ['transcription', 'historyDays'], lo: 0, hi: 3650 },
  { path: ['network', 'port'], lo: 1024, hi: 65535 },
  { path: ['display', 'web', 'port'], lo: 1024, hi: 65535 },
  { path: ['recovery', 'retentionDays'], lo: 0, hi: 3650 },
  { path: ['ui', 'thumbWidth'], lo: 120, hi: 640 }
]

const ENUMS: Array<{ path: string[]; values: readonly string[] }> = [
  { path: ['ui', 'theme'], values: ['dark', 'light'] },
  { path: ['ui', 'view'], values: ['grid', 'list'] },
  { path: ['transcription', 'mode'], values: ['cloud', 'local', 'remote'] },
  {
    path: ['transcription', 'cloudProvider'],
    values: ['autosermon', 'deepgram', 'openai', 'groq', 'assemblyai']
  },
  { path: ['bible', 'searchMode'], values: ['online', 'offline'] },
  { path: ['bible', 'paraphrase', 'mode'], values: ['online', 'offline'] },
  { path: ['ai', 'defaultProvider'], values: ['cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama'] },
  { path: ['display', 'ndi', 'resolution'], values: ['720p', '1080p', '4k'] },
  { path: ['network', 'syncMode'], values: ['off', 'master', 'slave', 'peer'] },
  { path: ['version_channel'], values: ['main', 'beta', 'nightly'] }
]

test.describe('validation: numbers', () => {
  test('every declared range clamps both ends and survives junk', async () => {
    // A settings blob reaches sanitize() from the renderer, an imported file,
    // a sync peer and the assistant's settings tool. None of them are trusted
    // to have stayed in band.
    const before = await get()
    const failures: string[] = []

    for (const { path, lo, hi } of RANGES) {
      const key = path.join('.')

      const high = read(await patch(nest(path, hi + 10_000)), path)
      if (typeof high !== 'number' || high > hi) failures.push(`${key}: ${hi + 10_000} kept as ${String(high)}`)

      const low = read(await patch(nest(path, lo - 10_000)), path)
      if (typeof low !== 'number' || low < lo) failures.push(`${key}: ${lo - 10_000} kept as ${String(low)}`)

      // Not a number at all — a hand-edited JSON file can hold anything.
      const junk = read(await patch(nest(path, 'not-a-number')), path)
      if (typeof junk !== 'number' || junk < lo || junk > hi) {
        failures.push(`${key}: "not-a-number" kept as ${JSON.stringify(junk)}`)
      }

      await patch(nest(path, read(before, path)))
    }

    expect(failures, failures.join('\n')).toEqual([])
  })

  test('a clamped port is still a port the server can bind', async () => {
    // The clamp exists so a bad value cannot make the server unstartable:
    // port 0 binds a random port nobody was told about, 99999 throws, and 80
    // needs privileges the app does not have.
    await patch({ network: { port: 99_999 }, display: { web: { port: 99_999 } } })
    const high = (await get()).network.port
    expect(high).toBeLessThanOrEqual(65_535)
    expect(high).toBeGreaterThanOrEqual(1024)

    await patch({ network: { port: 80 }, display: { web: { port: 80 } } })
    expect((await get()).network.port).toBeGreaterThanOrEqual(1024)

    await patch({ network: { port: 9876 }, display: { web: { port: 9876 } } })
  })

  test('numbers the settings pages bound are bounded in the service too', async () => {
    // Every one of these has min/max on its control, so the UI cannot produce
    // an out-of-band value — but the renderer is not the only writer. The
    // assistant's `settings.set` tool takes an arbitrary dotted path and an
    // arbitrary JSON literal (src/main/services/ai/assistant.ts), and an
    // imported or hand-edited settings.json arrives the same way.
    const cases: Array<{ path: string[]; lo: number; hi: number; control: string }> = [
      { path: ['midi', 'channel'], lo: 1, hi: 16, control: 'MIDI › Channel (1–16)' },
      { path: ['midi', 'note'], lo: 0, hi: 127, control: 'MIDI › Note (0–127)' },
      { path: ['midi', 'velocity'], lo: 0, hi: 127, control: 'MIDI › Velocity (0–127)' },
      // sanitize() declares 8..800 for the timer size, but under the path
      // `display.timerFontSize`, which no build has ever written.
      { path: ['display', 'timer', 'fontSize'], lo: 8, hi: 800, control: 'Display › Timer font size' }
    ]

    const before = await get()
    const failures: string[] = []
    for (const { path, lo, hi, control } of cases) {
      const key = path.join('.')
      const high = read(await patch(nest(path, 1_000_000)), path)
      if (typeof high !== 'number' || high > hi) failures.push(`${key} (${control}): 1000000 kept as ${String(high)}`)
      const low = read(await patch(nest(path, -5000)), path)
      if (typeof low !== 'number' || low < lo) failures.push(`${key} (${control}): -5000 kept as ${String(low)}`)
      await patch(nest(path, read(before, path)))
    }

    expect(failures, failures.join('\n')).toEqual([])
  })
})

test.describe('validation: fixed choices', () => {
  test('every declared enum refuses an unknown string and a non-string', async () => {
    const base = await get()
    const failures: string[] = []

    for (const { path, values } of ENUMS) {
      const key = path.join('.')
      const original = read(base, path)

      const unknown = read(await patch(nest(path, '33-not-a-real-value')), path)
      if (typeof unknown !== 'string' || !values.includes(unknown)) {
        failures.push(`${key}: unknown string kept as ${JSON.stringify(unknown)}`)
      }

      // A number is what a sloppy client or a JSON edit sends.
      const numeric = read(await patch(nest(path, 7)), path)
      if (typeof numeric !== 'string' || !values.includes(numeric)) {
        failures.push(`${key}: the number 7 kept as ${JSON.stringify(numeric)}`)
      }

      await patch(nest(path, original))
    }

    expect(failures, failures.join('\n')).toEqual([])
  })

  test('a rejected enum leaves behind something the app can run on', async () => {
    // Rejecting is only half the contract: the value left behind has to be
    // usable. A theme of "chartreuse" must not leave the document themeless.
    await patch({ ui: { theme: 'light' } })
    await patch({ ui: { theme: 'chartreuse' } })
    const theme = (await get()).ui.theme
    expect(['dark', 'light']).toContain(theme)
    await expect.poll(() => h.page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)

    // Same for the search mode, which decides whether a search goes to a
    // provider or to the local index.
    await patch({ bible: { searchMode: 'telepathy' } })
    expect(['online', 'offline']).toContain((await get()).bible.searchMode)

    await patch({ ui: { theme: 'dark' }, bible: { searchMode: 'offline' } })
  })

  test('fixed-choice values the type pins are enforced by the service', async () => {
    // These three are closed unions in src/shared/types.ts and closed selects
    // in the UI, but they have no entry in the ENUMS table, so nothing checks
    // them on the way in. sampleRate is the sharp one: transcription/index.ts
    // resamples every audio frame with `settings.transcription.sampleRate`.
    const cases: Array<{ path: string[]; values: readonly unknown[]; bad: unknown }> = [
      { path: ['transcription', 'sampleRate'], values: [16000, 44100, 48000], bad: 1 },
      { path: ['display', 'ndi', 'fps'], values: [24, 30, 60], bad: 999 },
      { path: ['recorder', 'naming'], values: ['session-timestamp', 'timestamp'], bad: 'whatever' }
    ]

    const before = await get()
    const failures: string[] = []
    for (const { path, values, bad } of cases) {
      const got = read(await patch(nest(path, bad)), path)
      if (!values.includes(got)) {
        failures.push(`${path.join('.')}: ${JSON.stringify(bad)} kept as ${JSON.stringify(got)}`)
      }
      await patch(nest(path, read(before, path)))
    }

    expect(failures, failures.join('\n')).toEqual([])
  })
})

/* ===================================================================== */
/* songs: section hotkeys                                                */
/* ===================================================================== */

const SONG_ITEM_ID = '33-songs-item'

/** A minimal lyric deck slide; `group` is what a section key jumps to. */
const lyricSlide = (name: string, group: string): Record<string, unknown> => ({
  id: `33-slide-${group.toLowerCase().replace(/\s+/g, '-')}`,
  kind: 'text',
  group,
  background: { type: 'solid', value: '#000000' },
  transition: { kind: 'fade', duration: 200 },
  layers: [
    {
      id: `33-layer-${group.toLowerCase().replace(/\s+/g, '-')}`,
      kind: 'text',
      name,
      rect: { x: 96, y: 108, w: 1728, h: 864 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text: name,
      highlights: [],
      linkedKey: null,
      style: {
        fontFamily: 'Geist',
        fontSize: null,
        fontWeight: 600,
        italic: false,
        underline: false,
        strikethrough: false,
        color: '#ffffff',
        align: 'center',
        verticalAlign: 'middle',
        lineHeight: 1.2,
        letterSpacing: 0,
        textTransform: 'none',
        list: 'none',
        autofit: 'shrink',
        padding: 4,
        boxBackground: null,
        boxOpacity: 72,
        stroke: null,
        shadow: null,
        highlightColor: '#8b9cf5'
      }
    }
  ]
})

test.describe('songs: section hotkeys', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'library:saveItem', {
      id: SONG_ITEM_ID,
      kind: 'song',
      name: '33 Section Keys',
      color: '#8b9cf5',
      slides: [
        lyricSlide('Verse one', 'Verse 1'),
        lyricSlide('Bridge line', 'Bridge'),
        lyricSlide('Chorus line', 'Chorus')
      ],
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    // Wait for the library event to reach the renderer, then open the deck.
    await expect
      .poll(
        () =>
          h.page.evaluate(
            (id) => window.__STORE__.getState().items.some((i: { id: string }) => i.id === id),
            SONG_ITEM_ID
          ),
        { timeout: 15_000 }
      )
      .toBe(true)
    await h.page.evaluate((id) => {
      const st = window.__STORE__.getState()
      st.setScreen('service')
      st.setActiveItem(id)
    }, SONG_ITEM_ID)
  })

  test.afterAll(async () => {
    await invoke(h.page, 'library:deleteItem', SONG_ITEM_ID).catch(() => undefined)
    await invoke(h.page, 'library:purgeDeleted', SONG_ITEM_ID).catch(() => undefined)
  })

  /** Which slide of the 33 deck is on the program output, or null. */
  const liveIndex = async (): Promise<number | null> => {
    const state = await invoke<{ content: { type: string; itemId?: string; slideIndex?: number } | null }>(
      h.page,
      'program:state'
    )
    const c = state.content
    if (!c || c.type !== 'slide' || c.itemId !== SONG_ITEM_ID) return null
    return c.slideIndex ?? null
  }

  /** Puts keyboard focus on the page body — the handler ignores inputs. */
  const focusBody = async (): Promise<void> => {
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await h.page.locator('body').press('Escape')
  }

  test('a section key sends that section live, and the master switch stops it', async () => {
    await patch({ songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true } })
    await invoke(h.page, 'program:clear')
    await focusBody()

    await h.page.keyboard.press('c')
    // Chorus is the third slide, so a working key means index 2 — not merely
    // "something went live".
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(2)

    await invoke(h.page, 'program:clear')
    await patch({ songs: { hotkeysEnabled: false } })
    await h.page.waitForTimeout(250)
    await h.page.keyboard.press('c')
    await h.page.waitForTimeout(700)
    expect(await liveIndex(), 'the deck must not move while song hotkeys are off').toBeNull()
  })

  test('the per-group key and its enable flag decide which letter jumps where', async () => {
    const groups = (await get()).songs.groups
    const rebound = groups.map((g) => (g.name === 'Chorus' ? { ...g, key: 'Z', enabled: true } : g))
    await patch({ songs: { hotkeysEnabled: true, groups: rebound } })
    await invoke(h.page, 'program:clear')
    await focusBody()
    await h.page.waitForTimeout(250)

    await h.page.keyboard.press('z')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(2)

    // The old letter has to be dead, or a rebind would just add a second key.
    await invoke(h.page, 'program:clear')
    await h.page.keyboard.press('c')
    await h.page.waitForTimeout(700)
    expect(await liveIndex(), 'the old letter must stop working after a rebind').toBeNull()

    // Clearing the enable flag is not the same as clearing the key: the key
    // stays configured and must still do nothing.
    await patch({ songs: { groups: rebound.map((g) => (g.name === 'Chorus' ? { ...g, enabled: false } : g)) } })
    await h.page.waitForTimeout(250)
    await h.page.keyboard.press('z')
    await h.page.waitForTimeout(700)
    expect(await liveIndex(), 'a disabled group must not fire').toBeNull()

    await patch({ songs: { groups } })
    await invoke(h.page, 'program:clear')
  })
})

/* ===================================================================== */
/* ai providers page                                                     */
/* ===================================================================== */

test.describe('ai: assistant switch', () => {
  test('off refuses the request and offers the way back; on does not', async () => {
    await patch({ ai: { assistantEnabled: false } })
    const off = await invoke<{ text: string; actions: Array<{ name: string; args: Record<string, unknown> }> }>(
      h.page,
      'ai:assistant',
      'What is on the screen?',
      {},
      '33-assistant-off'
    )
    expect(off.text).toMatch(/switched off/i)
    // The refusal has to be actionable, not a dead end.
    expect(off.actions.some((a) => a.name === 'navigate' && a.args.screen === 'settings')).toBe(true)

    await patch({ ai: { assistantEnabled: true } })
    const on = await invoke<{ text: string }>(h.page, 'ai:assistant', 'What is on the screen?', {}, '33-assistant-on')
    // No provider key is configured here, so the call will not succeed — but
    // it must fail for a provider reason, never with the switched-off refusal.
    expect(on.text).not.toMatch(/switched off/i)
  })
})

/* ===================================================================== */
/* network page                                                          */
/* ===================================================================== */

test.describe('network: control API token', () => {
  test('the token is what the API checks, not merely something stored', async () => {
    const origin = await startServerHere()

    // Enabled but tokenless is the state the page warns about ("Generate one
    // so requests can be authorised"), so nothing may be authorised yet.
    await patch({ network: { api: { enabled: true, token: '' } } })
    const tokenless = await fetch(`${origin}/api/v1/status`)
    expect(tokenless.status, 'an API with no token must authorise nobody').toBe(401)

    await patch({ network: { api: { token: '33-api-token-secret' } } })
    await expect
      .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).apiUrl, { timeout: 5000 })
      .toContain('/api/v1')

    const anonymous = await fetch(`${origin}/api/v1/status`)
    expect(anonymous.status, 'no bearer must not be enough once a token is set').toBe(401)

    const wrong = await fetch(`${origin}/api/v1/status`, {
      headers: { Authorization: 'Bearer 33-api-token-WRONG' }
    })
    expect(wrong.status).toBe(401)

    const right = await fetch(`${origin}/api/v1/status`, {
      headers: { Authorization: 'Bearer 33-api-token-secret' }
    })
    expect(right.status).toBe(200)
    expect(((await right.json()) as { ok: boolean }).ok).toBe(true)

    // Rotating the token must invalidate the old one at once — the API reads
    // settings per request precisely so a rotation does not need a restart.
    await patch({ network: { api: { token: '33-api-token-rotated' } } })
    const stale = await fetch(`${origin}/api/v1/status`, {
      headers: { Authorization: 'Bearer 33-api-token-secret' }
    })
    expect(stale.status, 'the previous token must stop working the moment it is rotated').toBe(401)

    await patch({ network: { api: { enabled: false, token: '' } } })
    await stopServerHere()
  })
})

test.describe('network: remote media', () => {
  test('the upload page is absent while off and PIN-gated once a PIN is set', async () => {
    const origin = await startServerHere()

    await patch({ network: { remoteMedia: { enabled: false, pin: '' } } })
    const off = await fetch(`${origin}/media`)
    expect(off.status, 'a disabled feature must be unreachable, not merely unlinked').toBe(404)

    await patch({ network: { remoteMedia: { enabled: true, pin: '' } } })
    const open = await fetch(`${origin}/media`)
    expect(open.status).toBe(200)
    expect(await open.text()).toContain('id="drop"')

    await patch({ network: { remoteMedia: { pin: '3377' } } })
    const gatedBody = await (await fetch(`${origin}/media`)).text()
    expect(gatedBody, 'setting a PIN must put the PIN form in front of the uploader').toContain(
      'action="/media/pin"'
    )
    expect(gatedBody).not.toContain('id="drop"')

    const badPin = await fetch(`${origin}/media/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=0000',
      redirect: 'manual'
    })
    expect(badPin.status).toBe(401)
    expect(badPin.headers.get('set-cookie'), 'a wrong PIN must not hand out a session').toBeNull()

    const goodPin = await fetch(`${origin}/media/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'pin=3377',
      redirect: 'manual'
    })
    expect(goodPin.status).toBe(303)
    expect(goodPin.headers.get('set-cookie') ?? '').toContain('as_media=')

    await patch({ network: { remoteMedia: { enabled: false, pin: '' } } })
    await stopServerHere()
  })
})

/* ===================================================================== */
/* account page                                                          */
/* ===================================================================== */

test.describe('account: device name', () => {
  test('is the name the LAN server announces to other machines', async () => {
    const origin = await startServerHere()
    await patch({ account: { deviceName: '33 Sound Desk' } })

    const health = (await (await fetch(`${origin}/healthz`)).json()) as { name: string }
    expect(health.name, 'the device name is how an operator picks the right machine').toBe('33 Sound Desk')

    await patch({ account: { deviceName: '33 Balcony Laptop' } })
    const renamed = (await (await fetch(`${origin}/healthz`)).json()) as { name: string }
    expect(renamed.name).toBe('33 Balcony Laptop')

    await patch({ account: { deviceName: 'This computer' } })
    await stopServerHere()
  })
})

/* ===================================================================== */
/* display page                                                          */
/* ===================================================================== */

test.describe('display: timer on the audience output', () => {
  const showTimer = async (): Promise<boolean> =>
    (await invoke<{ showTimer: boolean }>(h.page, 'program:state')).showTimer

  test('the show-timer switch takes effect when it is flipped', async () => {
    // `showTimer` is not an IPC key: program.ts refreshes it from settings
    // inside publish(), and publish() only runs on a program mutation. So the
    // question is whether flipping the switch alone moves the output, or
    // whether the operator has to go and touch something else first.
    await patch({ display: { timer: { show: true } } })
    await h.page.waitForTimeout(800)
    const onImmediately = await showTimer()
    // Any unrelated program action; this one changes nothing else.
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(300)
    const onAfterAnAction = await showTimer()

    await patch({ display: { timer: { show: false } } })
    await h.page.waitForTimeout(800)
    const offImmediately = await showTimer()
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(300)
    const offAfterAnAction = await showTimer()

    expect(
      { onImmediately, offImmediately },
      `the switch only reached the output after an unrelated program action ` +
        `(on: ${onImmediately} -> ${onAfterAnAction}, off: ${offImmediately} -> ${offAfterAnAction})`
    ).toEqual({ onImmediately: true, offImmediately: false })
  })

  test('the switch reaches a network client once the output republishes', async () => {
    // The browser display and any control client read `showTimer` off the
    // program state they are served, so this is the path the room sees. The
    // program:clear is the workaround for the sync gap above; without it this
    // test would be measuring that bug instead of the network path.
    const origin = await startServerHere()
    await patch({ network: { api: { enabled: true, token: '33-timer-token' } } })

    const apiShowTimer = async (): Promise<boolean | undefined> => {
      const res = await fetch(`${origin}/api/v1/status`, {
        headers: { Authorization: 'Bearer 33-timer-token' }
      })
      const body = (await res.json()) as { output: { showTimer: boolean } | null }
      return body.output?.showTimer
    }

    await patch({ display: { timer: { show: true } } })
    await invoke(h.page, 'program:clear')
    await expect.poll(apiShowTimer, { timeout: 5000 }).toBe(true)

    await patch({ display: { timer: { show: false } } })
    await invoke(h.page, 'program:clear')
    await expect.poll(apiShowTimer, { timeout: 5000 }).toBe(false)

    await patch({ network: { api: { enabled: false, token: '' } } })
    await stopServerHere()
  })
})

/* ===================================================================== */
/* features page                                                         */
/* ===================================================================== */

test.describe('features: the workspaces 05 and 15 do not cover', () => {
  test('Slides and Timer each hide their tab and block their screen', async () => {
    // The Slides workspace is the "Service" tab, so the tab label and the
    // workspace name are not the same string.
    for (const [key, tab, workspace, screen] of [
      ['slides', 'Service', 'Slides', 'service'],
      ['timer', 'Timer', 'Timer', 'timer']
    ] as const) {
      await patch({ features: { [key]: false } })
      await expect(h.page.locator(`header nav button:has-text("${tab}")`)).toBeHidden()

      // Reaching the screen another way (a hotkey, a restored session) must
      // land on the notice rather than a half-rendered workspace.
      await h.page.evaluate((s) => window.__STORE__.getState().setScreen(s), screen)
      await expect(h.page.getByText(new RegExp(`The ${workspace} workspace is turned off`, 'i'))).toBeVisible()

      await patch({ features: { [key]: true } })
      await expect(h.page.locator(`header nav button:has-text("${tab}")`)).toBeVisible()
    }
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
  })
})

/* ===================================================================== */
/* recorder page                                                         */
/* ===================================================================== */

test.describe('recorder: naming', () => {
  /** Opens and closes one audio recording; returns the basename it wrote. */
  const recordOnce = async (): Promise<string> => {
    await invoke(h.page, 'recorder:start', 'audio')
    await expect
      .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, { timeout: 15_000 })
      .toBe('recording')
    const status = await invoke<RecorderStatus>(h.page, 'recorder:status')
    await invoke(h.page, 'recorder:stop', 'audio')
    await expect
      .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, { timeout: 15_000 })
      .toBe('idle')
    return basename(status.audio.file ?? '')
  }

  test('the naming pattern and the session-name switch decide the filename', async () => {
    // A transcript session has to exist for its name to be usable; its default
    // title is "Service <date> <time>", which the recorder slugifies.
    await invoke(h.page, 'transcribe:newSession')

    await patch({ recorder: { naming: 'session-timestamp', includeSessionName: true } })
    const withSession = await recordOnce()
    expect(withSession, `session naming produced "${withSession}"`).toMatch(/^Service-\d{4}-\d{2}-\d{2}/)
    expect(withSession).toMatch(/\.webm$/)

    await patch({ recorder: { naming: 'timestamp' } })
    const stampOnly = await recordOnce()
    expect(stampOnly, `timestamp naming produced "${stampOnly}"`).toMatch(
      /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/
    )

    // The third combination is the one an operator hits by accident: the
    // pattern still says session + timestamp, but the switch under it is off.
    await patch({ recorder: { naming: 'session-timestamp', includeSessionName: false } })
    const suppressed = await recordOnce()
    expect(suppressed, `include-session-name=false produced "${suppressed}"`).not.toMatch(/^Service-/)

    await patch({ recorder: { naming: 'session-timestamp', includeSessionName: true } })
  })
})

/* ===================================================================== */
/* secrets                                                               */
/* ===================================================================== */

test.describe('ai providers: keys versus a settings reset', () => {
  test('reset leaves the key store and the hasKey flags agreeing', async () => {
    // hasKey is derived from secrets.json, never stored in settings.json, so
    // the failure mode is a page that says "no key" while the provider quietly
    // keeps working — or the reverse.
    await invoke(h.page, 'settings:setSecret', 'groq', '33-groq-key-value')
    expect((await get()).ai.providers.groq.hasKey).toBe(true)

    const after = await invoke<Settings>(h.page, 'settings:reset')
    const providers = await invoke<Array<{ id: string; configured?: boolean; hasKey?: boolean }>>(
      h.page,
      'ai:providers'
    )
    const configured = providers.filter((p) => p.configured ?? p.hasKey).map((p) => p.id)

    expect(after.ai.providers.groq.hasKey, 'the flag must match the key store after a reset').toBe(
      configured.includes('groq')
    )
    // And a reset must not have left the key readable-but-forgotten either way.
    expect((await get()).ai.providers.groq.hasKey).toBe(after.ai.providers.groq.hasKey)

    await invoke(h.page, 'settings:clearSecret', 'groq')
    expect((await get()).ai.providers.groq.hasKey).toBe(false)
  })
})

/* ===================================================================== */
/* import: the second way into sanitize()                                */
/* ===================================================================== */

test.describe('import', () => {
  /** Writes a settings export into the spec's scratch dir and imports it. */
  const importFile = async (name: string, settings: unknown): Promise<{ ok: boolean; error?: string }> => {
    const file = join(scratch, name)
    writeFileSync(file, JSON.stringify({ app: 'AutoSermon', kind: 'settings', format: 1, settings }, null, 2))
    return invoke<{ ok: boolean; error?: string }>(h.page, 'settings:import', file)
  }

  test('a hostile settings file is sanitized on the way in, not trusted', async () => {
    const before = await get()

    const result = await importFile('33-hostile.json', {
      ...before,
      ui: { ...before.ui, theme: 'neon', view: 'carousel', thumbWidth: 99_999 },
      bible: { ...before.bible, threshold: 5000, searchMode: 'psychic' },
      transcription: { ...before.transcription, mode: 'telepathy', silenceTimeout: -900, historyDays: 99_999 },
      network: { ...before.network, port: 1, syncMode: 'overlord' },
      display: { ...before.display, web: { ...before.display.web, port: 70_000 } },
      version_channel: 'chaos'
    })
    expect(result.ok, `import failed: ${result.error ?? ''}`).toBe(true)

    const after = await get()
    expect(['dark', 'light']).toContain(after.ui.theme)
    expect(['grid', 'list']).toContain(after.ui.view)
    expect(after.ui.thumbWidth).toBeLessThanOrEqual(640)
    expect(after.bible.threshold).toBeLessThanOrEqual(100)
    expect(['online', 'offline']).toContain(after.bible.searchMode)
    expect(['cloud', 'local', 'remote']).toContain(after.transcription.mode)
    expect(after.transcription.silenceTimeout).toBeGreaterThanOrEqual(0)
    expect(after.transcription.historyDays).toBeLessThanOrEqual(3650)
    expect(after.network.port).toBeGreaterThanOrEqual(1024)
    expect(['off', 'master', 'slave', 'peer']).toContain(after.network.syncMode)
    expect(after.display.web.port).toBeLessThanOrEqual(65_535)
    expect(['main', 'beta', 'nightly']).toContain(after.version_channel)

    // And the app is still usable afterwards, which is the whole point.
    await expect.poll(() => h.page.evaluate(() => document.documentElement.dataset.theme)).toBe(after.ui.theme)

    await importFile('33-restore.json', before)
  })

  test('a partial file gains the missing sections instead of losing them', async () => {
    // Import replaces rather than merges, so a file written by an older build
    // must come back up on the defaults for everything it does not mention —
    // otherwise a page reads undefined and the renderer dies.
    const before = await get()
    const result = await importFile('33-partial.json', {
      ui: { theme: 'light' },
      display: {},
      bible: {},
      transcription: {}
    })
    expect(result.ok, `import failed: ${result.error ?? ''}`).toBe(true)

    const after = await get()
    expect(after.ui.theme).toBe('light')
    expect(after.songs.groups.length, 'a missing section must come back from the defaults').toBeGreaterThan(0)
    expect(after.hotkeys.slideSearch?.key).toBeTruthy()
    expect(after.recorder.naming).toBe('session-timestamp')
    expect(after.bible.paraphrase.threshold).toBeGreaterThan(0)

    await importFile('33-restore-2.json', before)
    expect((await get()).ui.theme).toBe(before.ui.theme)
  })

  test('an imported file does not take over this machine identity', async () => {
    // A settings export is meant to be shared, and 12-settings-sweep records
    // the contract in its skip list: deviceId is "assigned once at first run".
    // The account service registers this machine by that id, so a colleague's
    // exported file must not make two machines claim the same device.
    const before = await get()
    const result = await importFile('33-other-machine.json', {
      ...before,
      account: { ...before.account, deviceId: '33-stolen-device-id' }
    })
    expect(result.ok, `import failed: ${result.error ?? ''}`).toBe(true)

    const after = await get()
    expect(after.account.deviceId).toBe(before.account.deviceId)

    // Whatever the outcome, put the real id back before anything else runs.
    await patch({ account: { deviceId: before.account.deviceId } })
  })
})
