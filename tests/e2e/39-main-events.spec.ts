/**
 * The push half of the bridge.
 *
 * Every other spec calls `invoke()` and reads the answer. Nothing until now has
 * covered the other direction: `window.autosermon.on(...)`, the single
 * `autosermon:event` channel, and the `MainEvent` union that travels on it.
 * That is the half a service depends on — a detection nobody is told about, a
 * timer that stops ticking in the operator's UI, an audience output whose state
 * the renderer never hears — so each variant is caused for real here, and then
 * checked twice: the frame the preload delivered, and the store it moved.
 *
 * "For real" means the same code path a Sunday morning takes. Words arrive over
 * a WebSocket from `startFakeAsr()`; the account service talks to a local
 * gateway through `AUTOSERMON_GATEWAY`; the AI provider is a local
 * OpenAI-compatible server reached through the operator's own key. Nothing is
 * pushed into the store by hand, and no event is synthesised in the renderer.
 *
 * Two causes cannot come from inside the app and are named where they are used:
 * `displays:changed` needs a monitor to be plugged in, so the OS notification
 * `screen` would deliver is raised in the main process instead; `menu:action`
 * needs a menu item clicked, so the real `MenuItem` from the real application
 * menu is invoked in the main process.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeWorkspace } from './propresenter-fixture'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { newAppTimer } from '../../src/shared/timers'
import type {
  AiNote,
  AppTimerState,
  Detection,
  HeardRequest,
  DisplayInfo,
  MainEvent,
  RecorderStatus,
  Settings,
  StreamState,
  TimerState,
  TranscriptLine,
  TranscriptionStatus,
  UpdateStatus,
  VideoInput
} from '../../src/shared/types'
import type { AccountState } from '../../src/shared/entitlements'

let h: Harness
let asr: FakeAsr
let backend: FakeBackend

/* ====================================================== the fake backend */

interface FakeBackend {
  url: string
  /** How `/api/v1/device/token` answers the next poll. */
  deviceToken: { mode: 'refused' | 'granted' }
  /** The status `/api/v1/me` answers with next; 200 unless a test asks otherwise. */
  meStatus: { code: number }
  /**
   * How long an access token lasts, and how many refreshes have issued one.
   * As the real gateway (web/src/lib/gateway.ts issueAccess), each refresh
   * replaces the token and /me takes only the newest.
   */
  access: { ttl: number; issued: number }
  /** Replies the chat endpoint hands out, in order, before falling back. */
  chatQueue: Array<Record<string, unknown>>
  /** Every chat request the app sent, as it sent it. */
  chatBodies: Array<{ messages?: Array<{ role: string; content: string }> }>
  close: () => Promise<void>
}

/**
 * One server standing in for both remote services the app talks to: the
 * AutoSermon gateway (device sign-in and entitlements) and an
 * OpenAI-compatible model provider. Keeping them together means the account
 * and AI events in this file are driven by the same client code that runs in
 * production, over real HTTP.
 */
async function startBackend(): Promise<FakeBackend> {
  const deviceToken: FakeBackend['deviceToken'] = { mode: 'refused' }
  const meStatus: FakeBackend['meStatus'] = { code: 200 }
  const access: FakeBackend['access'] = { ttl: 3600, issued: 0 }
  const chatQueue: Array<Record<string, unknown>> = []
  const chatBodies: FakeBackend['chatBodies'] = []

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]
      const json = (code: number, value: unknown): void => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }

      if (path.endsWith('/device/authorize')) {
        json(200, {
          deviceCode: 'spec39-device-code',
          userCode: 'SPEC-0039',
          verificationUrl: 'http://127.0.0.1/spec39/verify',
          expiresIn: 600,
          // The client floors this at 3s; asking for less only says "as soon as
          // you are allowed to", which keeps the sign-in tests short.
          interval: 1
        })
        return
      }
      if (path.endsWith('/device/token')) {
        if (deviceToken.mode === 'refused') {
          json(500, { error: 'the gateway refused this device' })
          return
        }
        json(200, { refreshToken: 'spec39-refresh-token' })
        return
      }
      if (path.endsWith('/device/refresh')) {
        access.issued += 1
        json(200, { accessToken: `spec39-access-token-${access.issued}`, expiresIn: access.ttl })
        return
      }
      if (path.endsWith('/device/revoke')) {
        json(200, {})
        return
      }
      if (path.endsWith('/api/v1/me')) {
        if (meStatus.code !== 200) {
          json(meStatus.code, { error: 'this device was signed out from the workspace' })
          return
        }
        if (req.headers.authorization !== `Bearer spec39-access-token-${access.issued}`) {
          json(401, { error: 'This device is signed out.' })
          return
        }
        json(200, {
          email: 'spec39@example.com',
          plan: 'standard',
          active: true,
          usage: { credits: 0, minutes: 0, devices: 1, since: new Date().toISOString() }
        })
        return
      }
      if (path.endsWith('/chat/completions')) {
        // Matching a paraphrase asks the model too. Refused, it is matched on this computer, and takes no reply queued for a test.
        if (Buffer.concat(chunks).includes('You match spoken words from a sermon')) {
          json(503, { error: 'spec39 does not match verses' })
          return
        }
        try {
          chatBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          chatBodies.push({})
        }
        const next = chatQueue.shift()
        json(200, {
          model: 'spec39-model',
          choices: [{ message: next ?? { role: 'assistant', content: 'spec39 plain answer' } }]
        })
        return
      }
      if (path.endsWith('/models')) {
        json(200, { data: [{ id: 'spec39-model' }] })
        return
      }
      json(404, { error: `no route for ${path}` })
    })
  })

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}`,
    deviceToken,
    meStatus,
    access,
    chatQueue,
    chatBodies,
    close: () => new Promise<void>((done) => server.close(() => done()))
  }
}

/* ==================================================== the event recorder */

/**
 * Subscribes through the real preload bridge and keeps every frame.
 *
 * This is the subject under test as much as it is a tool: if `on()` did not
 * deliver, every assertion in this file would fail rather than quietly pass.
 */
async function recordEvents(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __EV__?: unknown[]
      __EV_OFF__?: () => void
      autosermon: { on: (fn: (e: unknown) => void) => () => void }
    }
    if (w.__EV__) return
    w.__EV__ = []
    w.__EV_OFF__ = w.autosermon.on((e) => {
      w.__EV__!.push(e)
    })
  })
}

/** Every recorded frame of one type, oldest first. */
async function seen<T extends MainEvent['type']>(
  page: Page,
  type: T
): Promise<Array<Extract<MainEvent, { type: T }>>> {
  return page.evaluate((wanted) => {
    const all = (window as unknown as { __EV__?: Array<{ type: string }> }).__EV__ ?? []
    return all.filter((e) => e && e.type === wanted)
  }, type) as Promise<Array<Extract<MainEvent, { type: T }>>>
}

/** Drops everything recorded so far, so a test reads only what it caused. */
async function clearEvents(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __EV__?: unknown[] }
    if (w.__EV__) w.__EV__.length = 0
  })
}

/**
 * Starts a clean session through the store action, not the raw IPC.
 *
 * `transcribe:newSession` rolls main's session over; emptying the renderer's
 * view of it is the store's own job, so a test that reads `transcript` has to
 * go the way the New Session button goes or it reads the last test's lines too.
 */
async function freshSession(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const store = (
      window as unknown as {
        __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
      }
    ).__STORE__
    await store.getState().newTranscriptSession()
  })
}

/** Waits for at least one matching frame of `type` and returns the last one. */
async function waitFor<T extends MainEvent['type']>(
  page: Page,
  type: T,
  match: (event: Extract<MainEvent, { type: T }>) => boolean = () => true,
  timeout = 15_000
): Promise<Extract<MainEvent, { type: T }>> {
  await expect
    .poll(async () => (await seen(page, type)).filter(match).length, { timeout })
    .toBeGreaterThan(0)
  const hits = (await seen(page, type)).filter(match)
  return hits[hits.length - 1]
}

/* ============================================================== lifecycle */

test.beforeAll(async () => {
  backend = await startBackend()
  asr = await startFakeAsr()
  h = await launch({ env: { AUTOSERMON_GATEWAY: backend.url } })
  await recordEvents(h.page)
  await invoke(h.page, 'settings:setSecret', 'openai', 'spec39-openai-key')
  await invoke<Settings>(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url, keepHistory: true },
    bible: { aiNotes: { enabled: true } },
    ai: {
      defaultProvider: 'openai',
      assistantEnabled: true,
      providers: { openai: { baseUrl: `${backend.url}/v1`, defaultModel: 'spec39-model' } }
    }
  })
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'server:stop').catch(() => undefined)
  await invoke(h?.page, 'account:signOut').catch(() => undefined)
  await asr?.close()
  await backend?.close()
  await h?.close()
})

/* ================================================ the union is all covered */

/**
 * Which variants this file drives. Kept beside a reader of the union itself so
 * a new event cannot slip in with no coverage: the test below fails until it is
 * either driven here or listed as undrivable.
 */
const DRIVEN: ReadonlySet<string> = new Set([
  'transcription:status',
  'transcription:line',
  'transcription:detection',
  'transcription:note',
  'transcription:request',
  'transcription:version',
  'propresenter:progress',
  'program:state',
  'timer:state',
  'timers:state',
  'inputs:inUse',
  'inputs:framing',
  'displays:changed',
  'library:changed',
  'settings:changed',
  'language:changed',
  'server:status',
  'recorder:status',
  'stream:state',
  'stream:levels',
  'update:status',
  'account:changed',
  'account:signInResult',
  'toast',
  'assistant:stream',
  'menu:action',
  'ai:reach',
  'director:state'
])

/** Variants no test can cause, with the reason. Empty is the goal. */
const UNDRIVABLE: ReadonlyMap<string, string> = new Map()

test('every MainEvent variant is accounted for', () => {
  // Read the union rather than mirroring it: a list copied by hand goes stale
  // the first time someone adds an event, which is exactly when it must not.
  const source = readFileSync(join(process.cwd(), 'src/shared/types.ts'), 'utf8')
  const start = source.indexOf('export type MainEvent =')
  expect(start, 'MainEvent should still be declared in src/shared/types.ts').toBeGreaterThan(-1)
  const end = source.indexOf('\nexport ', start + 1)
  const union = source.slice(start, end < 0 ? undefined : end)

  const declared = [...union.matchAll(/type:\s*'([^']+)'/g)].map((m) => m[1])
  expect(declared.length, 'the union should parse into variants').toBeGreaterThan(10)

  const missing = declared.filter((name) => !DRIVEN.has(name) && !UNDRIVABLE.has(name))
  expect(missing, `these MainEvent variants have no coverage: ${missing.join(', ')}`).toEqual([])

  const stale = [...DRIVEN].filter((name) => !declared.includes(name))
  expect(stale, `these are driven here but no longer exist: ${stale.join(', ')}`).toEqual([])
})

/* ================================================================ settings */

test.describe('settings:changed', () => {
  test('a patch reaches the renderer and re-derives the mirrored fields', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'settings:patch', { ui: { thumbWidth: 173, view: 'list' } })

    const event = await waitFor(h.page, 'settings:changed', (e) => e.settings.ui.thumbWidth === 173)
    expect(event.settings.ui.view).toBe('list')

    // The store keeps hot-path copies of a few settings; they are re-derived
    // from this event, so a change made anywhere else still lands.
    expect(await storeState<number>(h.page, 'thumbWidth')).toBe(173)
    expect(await storeState<string>(h.page, 'view')).toBe('list')
    const stored = await storeState<Settings>(h.page, 'settings')
    expect(stored.ui.thumbWidth).toBe(173)
  })
})

/* ================================================================ language */

test.describe('language:changed', () => {
  test('a language picked while the app runs carries its texts, and the window is drawn in it at once', async () => {
    const page = (name: string) => h.page.locator('header nav').getByRole('button', { name, exact: true })
    await expect(page('Presentation')).toBeVisible()

    await clearEvents(h.page)
    await invoke(h.page, 'settings:patch', { appLanguage: 'es' })
    const spanish = await waitFor(h.page, 'language:changed', (e) => e.code === 'es')
    expect(spanish.messages['Presentation']).toBe('Presentación')
    await expect(page('Presentación')).toBeVisible()
    await expect(page('Presentation')).toHaveCount(0)

    await invoke(h.page, 'settings:patch', { appLanguage: 'en' })
    await waitFor(h.page, 'language:changed', (e) => e.code === 'en')
    await expect(page('Presentation')).toBeVisible()
  })
})

/* =================================================================== timer */

test.describe('director:state', () => {
  test('resolving the service to run announces what it resolved', async () => {
    // Nothing needs to be loaded: an empty library resolves to "no schedule",
    // and that answer is itself an event the header button listens for.
    await invoke(h.page, 'director:use', null, null)
    const state = await waitFor(h.page, 'director:state', (e) => typeof e.state.enabled === 'boolean')
    expect(state.state.enabled).toBe(false)
  })
})

test.describe('timer:state', () => {
  test('setting, running and pausing the timer each push the new state', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 420 })

    const set = await waitFor(h.page, 'timer:state', (e) => e.state.duration === 420)
    expect(set.state.mode).toBe('countdown')
    expect(await storeState<TimerState>(h.page, 'timer')).toMatchObject({
      duration: 420,
      mode: 'countdown'
    })

    await invoke(h.page, 'timer:start')
    const started = await waitFor(h.page, 'timer:state', (e) => e.state.running)
    expect(started.state.running).toBe(true)
    await expect.poll(async () => (await storeState<TimerState>(h.page, 'timer')).running).toBe(true)

    // A running timer keeps pushing, which is what the operator's clock reads.
    await clearEvents(h.page)
    await expect
      .poll(async () => (await seen(h.page, 'timer:state')).length, { timeout: 8000 })
      .toBeGreaterThan(1)
    const ticks = await seen(h.page, 'timer:state')
    expect(
      ticks[ticks.length - 1].state.remaining,
      'a running countdown must be counting down'
    ).toBeLessThan(ticks[0].state.remaining)

    await invoke(h.page, 'timer:pause')
    await waitFor(h.page, 'timer:state', (e) => !e.state.running)
    await expect.poll(async () => (await storeState<TimerState>(h.page, 'timer')).running).toBe(false)
  })
})

test.describe('timers:state', () => {
  test('a timer is told to the windows as it is made, each second it runs, and as it goes', async () => {
    await clearEvents(h.page)
    const timer = { ...newAppTimer('Spec 39'), id: 'spec39-timer', duration: 90 }
    await invoke(h.page, 'timers:save', timer)
    const at = (e: Extract<MainEvent, { type: 'timers:state' }>): AppTimerState | undefined => e.states.find((t) => t.id === timer.id)
    const made = await waitFor(h.page, 'timers:state', (e) => !!at(e))
    expect(at(made)).toMatchObject({ name: 'Spec 39', running: false, seconds: 90 })

    await goTo(h.page, 'service')
    await h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: 'Timer' }).click()
    const digits = h.page.locator(`[data-app-timer="${timer.id}"] [data-app-timer-time]`)
    await expect(digits).toHaveText('1:30')

    await invoke(h.page, 'timers:start', timer.id)
    await waitFor(h.page, 'timers:state', (e) => at(e)?.running === true)
    await clearEvents(h.page)
    await expect.poll(async () => (await seen(h.page, 'timers:state')).length, { timeout: 8000 }).toBeGreaterThan(1)
    const ticks = (await seen(h.page, 'timers:state')).map((e) => at(e)!.seconds)
    expect(ticks[ticks.length - 1], 'a running timer must be counting down').toBeLessThan(ticks[0]!)
    await expect(digits).toHaveText(/^1:2\d$/)

    await invoke(h.page, 'timers:delete', timer.id)
    await waitFor(h.page, 'timers:state', (e) => !at(e))
    await expect(digits).toHaveCount(0)
  })
})

/* ============================================================ video inputs */

test.describe('inputs:inUse and inputs:framing', () => {
  test('Auto framing starts on an input as it goes on the screens, and hands the shot back as it comes off', async () => {
    const inputs = (await storeState<Settings>(h.page, 'settings')).inputs
    // No camera has this name: which input is on show, and letting go of it, are the same with one that is missing.
    const input: VideoInput = {
      id: 'spec39-input',
      name: 'Spec 39 camera',
      device: 'Spec 39 camera',
      resolution: 'auto',
      frameRate: 30,
      audioInputId: null,
      mirror: false,
      framing: { zoom: 2, x: 0.5, y: 0.5, follow: true }
    }
    await invoke(h.page, 'settings:patch', { inputs: { ...inputs, video: [input] } })
    await goTo(h.page, 'service')
    const following = h.page.locator(`video[data-auto-framing="${input.id}"]`)
    await expect(following, 'nobody sees it yet').toHaveCount(0)

    await clearEvents(h.page)
    await invoke(h.page, 'program:showVideoInput', input.id)
    await waitFor(h.page, 'inputs:inUse', (e) => e.inputIds.includes(input.id))
    await expect(following).toHaveCount(1)

    await clearEvents(h.page)
    await invoke(h.page, 'program:clearVideoInput')
    await waitFor(h.page, 'inputs:inUse', (e) => !e.inputIds.includes(input.id))
    await expect(following).toHaveCount(0)
    const framed = await waitFor(h.page, 'inputs:framing', (e) => input.id in e.frames)
    expect(framed.frames[input.id], 'back to its own pan and tilt').toBeNull()
    await invoke(h.page, 'settings:patch', { inputs })
  })
})

/* ================================================================= program */

test.describe('program:state', () => {
  test('showing and clearing content pushes the state the store then holds', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'program:show', { type: 'message', text: 'spec39 says hello' })

    const shown = await waitFor(h.page, 'program:state', (e) => e.state.content?.type === 'message')
    expect((shown.state.content as { text: string }).text).toBe('spec39 says hello')

    /*
     * Compared whole, never field by field: the audience-output state is being
     * reshaped, and what matters here is that whatever main publishes is
     * exactly what the renderer ends up holding.
     */
    await expect
      .poll(async () => JSON.stringify(await storeState(h.page, 'program')))
      .toBe(JSON.stringify(shown.state))

    await clearEvents(h.page)
    await invoke(h.page, 'program:clear')
    const cleared = await waitFor(h.page, 'program:state', (e) => e.state.content === null)
    await expect
      .poll(async () => JSON.stringify(await storeState(h.page, 'program')))
      .toBe(JSON.stringify(cleared.state))
  })
})

/* ================================================================ displays */

test.describe('displays:changed', () => {
  test('a monitor change pushes the topology the store then lists', async () => {
    await clearEvents(h.page)

    /*
     * A test cannot plug in a monitor, so the notification the OS would send is
     * raised on `screen` itself. Everything after that — the listeners, the
     * window bookkeeping, the emit, the bridge — is the product's own.
     */
    await h.app.evaluate(({ screen }) => {
      screen.emit('display-metrics-changed', {}, screen.getPrimaryDisplay(), ['bounds'])
    })

    const event = await waitFor(h.page, 'displays:changed')
    expect(Array.isArray(event.displays)).toBe(true)
    expect(event.displays.length, 'a running app is always on at least one display').toBeGreaterThan(0)
    const [first] = event.displays
    expect(typeof first.id).toBe('number')
    expect(typeof first.label).toBe('string')
    expect(typeof first.primary).toBe('boolean')
    expect(typeof first.bounds.width).toBe('number')

    const stored = await storeState<DisplayInfo[]>(h.page, 'displays')
    expect(stored.map((d) => d.id)).toEqual(event.displays.map((d) => d.id))
  })
})

/* ================================================================= library */

test.describe('library:changed', () => {
  test('a saved item announces itself, by collection and id, and the store reloads it', async () => {
    await clearEvents(h.page)
    const name = `spec39 library event ${Date.now()}`
    await invoke(h.page, 'library:saveItem', {
      id: '',
      kind: 'song',
      name,
      color: '#4f8cff',
      slides: [],
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })

    const event = (await waitFor(h.page, 'library:changed')) as {
      collections?: string[]
      itemIds?: string[] | null
    }
    /*
     * It names what changed, so each window fetches that rather than the
     * whole library: the items, and which ones. Nothing else rides on it.
     */
    expect(Object.keys(event).every((k) => ['type', 'collections', 'itemIds'].includes(k))).toBe(true)
    expect(event.collections).toContain('items')
    expect(Array.isArray(event.itemIds) && event.itemIds.length > 0, 'the saved item was not named').toBe(true)

    // The store's answer to this event is to re-read what it names, so the
    // new item appearing there is the effect worth checking.
    await expect
      .poll(
        async () =>
          (await storeState<Array<{ name: string }>>(h.page, 'items')).some((i) => i.name === name),
        { timeout: 10_000 }
      )
      .toBe(true)
  })
})

/* ================================================================== server */

test.describe('server:status', () => {
  test('starting and stopping the LAN server pushes both transitions', async () => {
    // A port of its own, as the other LAN specs have: an AutoSermon already
    // open on this computer holds the default one, and this one never started.
    await invoke(h.page, 'settings:patch', { network: { port: 9839 } })
    await clearEvents(h.page)
    await invoke(h.page, 'server:start')

    const up = await waitFor(h.page, 'server:status', (e) => e.running)
    expect(up.url, 'a running server must say where it is').toMatch(/^http:\/\//)

    // The store answers this event by re-reading the full status, so its own
    // view is what proves the event was acted on rather than merely delivered.
    await expect
      .poll(async () => (await storeState<{ running: boolean }>(h.page, 'server')).running)
      .toBe(true)

    await clearEvents(h.page)
    await invoke(h.page, 'server:stop')
    const down = await waitFor(h.page, 'server:status', (e) => !e.running)
    expect(down.url).toBeNull()
    await expect
      .poll(async () => (await storeState<{ running: boolean }>(h.page, 'server')).running)
      .toBe(false)
  })
})

/* ================================================================ recorder */

test.describe('recorder:status', () => {
  test('starting a recording pushes its state and the disk figures', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'recorder:start')

    const event = await waitFor(h.page, 'recorder:status', (e) => e.status.video.state === 'recording')
    expect(event.status.video.file, 'a recording knows the file it is writing').toBeTruthy()
    expect(event.status.audio.state).toBe('idle')
    expect(event.status.diskTotal, 'the disk gauge needs a real total').toBeGreaterThan(0)

    await expect
      .poll(async () => (await storeState<RecorderStatus>(h.page, 'recorder')).video.state)
      .toBe('recording')

    await clearEvents(h.page)
    await invoke(h.page, 'recorder:stop')
    await waitFor(h.page, 'recorder:status', (e) => e.status.video.state === 'idle')
    await expect
      .poll(async () => (await storeState<RecorderStatus>(h.page, 'recorder')).video.state)
      .toBe('idle')
  })

  test('a Capture action starts the recording, and stops it', async () => {
    const now = Date.now()
    const macro = (id: string, op: 'start' | 'stop') => ({
      id,
      name: `Spec 39 ${op} recording`,
      color: '#2563eb',
      icon: 'record',
      actions: [{ id: `${id}-a`, kind: 'capture' as const, target: 'recording' as const, op }],
      startup: false,
      createdAt: now,
      updatedAt: now
    })
    await invoke(h.page, 'macros:save', macro('spec39-rec-start', 'start'))
    await invoke(h.page, 'macros:save', macro('spec39-rec-stop', 'stop'))

    await clearEvents(h.page)
    await invoke(h.page, 'program:triggerMacro', 'spec39-rec-start')
    await waitFor(h.page, 'recorder:status', (e) => e.status.video.state === 'recording')
    await expect
      .poll(async () => (await storeState<RecorderStatus>(h.page, 'recorder')).video.state, { timeout: 20_000 })
      .toBe('recording')

    await clearEvents(h.page)
    await invoke(h.page, 'program:triggerMacro', 'spec39-rec-stop')
    await waitFor(h.page, 'recorder:status', (e) => e.status.video.state === 'idle')
    await expect
      .poll(async () => {
        const rec = await storeState<RecorderStatus>(h.page, 'recorder')
        return [rec.audio.state, rec.video.state]
      }, { timeout: 30_000 })
      .toEqual(['idle', 'idle'])

    await invoke(h.page, 'macros:delete', 'spec39-rec-start')
    await invoke(h.page, 'macros:delete', 'spec39-rec-stop')
  })
})

/* ================================================================== stream */

test.describe('stream:state', () => {
  test('a change on the switcher reaches the window and its store', async () => {
    const preview = async (): Promise<string | null> => (await storeState<StreamState>(h.page, 'stream')).switcher.preview
    for (const source of ['bars', 'color:1']) {
      await clearEvents(h.page)
      await invoke(h.page, 'stream:preview', source)
      const event = await waitFor(h.page, 'stream:state', (e) => e.state.switcher.preview === source)
      expect(event.state.status).toBe('idle')
      await expect.poll(preview).toBe(source)
    }
  })
})

test.describe('stream:levels', () => {
  test('the meters are sent while the Live page is open, and stop when it closes', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'stream:watch', true)
    const event = await waitFor(h.page, 'stream:levels', undefined, 30_000)
    expect(event.levels.master).toHaveLength(2)

    await invoke(h.page, 'stream:watch', false)
    await h.page.waitForTimeout(500)
    await clearEvents(h.page)
    await h.page.waitForTimeout(1000)
    expect(await seen(h.page, 'stream:levels')).toHaveLength(0)
  })
})

/* ======================================================== updates + toasts */

test.describe('update:status and toast', () => {
  test('a check in a development build reports itself and says so out loud', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'app:checkUpdates')

    const event = await waitFor(h.page, 'update:status')
    expect(event.status.state).toBe('idle')
    expect(event.status.message, 'the reason must reach the operator').toMatch(/development builds/i)
    await expect
      .poll(async () => (await storeState<UpdateStatus>(h.page, 'update')).message)
      .toMatch(/development builds/i)

    // The same call is the cheapest honest cause of a toast: main decides to
    // say something, and the renderer has to paint it.
    const toast = await waitFor(h.page, 'toast', (e) => /development builds/i.test(e.message))
    expect(toast.level).toBe('info')
    await expect(
      h.page.locator('[role="status"]').filter({ hasText: /development builds/i }).first()
    ).toBeVisible()
  })
})

/* =========================================================== transcription */

test.describe('transcription events over a real socket', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
  })

  test.afterAll(async () => {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  })

  test('transcription:status reports the engine that is actually running', async () => {
    const event = await waitFor(h.page, 'transcription:status', (e) => e.status.state === 'listening')
    expect(event.status.mode, 'the status must name the engine, not the request').toBe('remote')
    expect(typeof event.status.elapsed).toBe('number')
    expect(event.status.level).toBeGreaterThanOrEqual(0)

    await expect
      .poll(async () => (await storeState<TranscriptionStatus>(h.page, 'transcription')).state)
      .toBe('listening')
  })

  test('transcription:line carries the words the server sent', async () => {
    await freshSession(h.page)
    await clearEvents(h.page)
    asr.say('the grass withers and the flower fades')

    const event = await waitFor(h.page, 'transcription:line', (e) =>
      e.line.text.includes('grass withers')
    )
    expect(event.line.final).toBe(true)
    expect(typeof event.line.id).toBe('string')
    expect(event.line.t, 'a line is stamped with its offset into the session').toBeGreaterThanOrEqual(0)

    const lines = await storeState<TranscriptLine[]>(h.page, 'transcript')
    expect(lines.some((l) => l.id === event.line.id && l.text === event.line.text)).toBe(true)
  })

  test('an interim line and its final replace one another by id', async () => {
    await freshSession(h.page)
    await clearEvents(h.page)
    asr.say('i am the good', false)
    const interim = await waitFor(h.page, 'transcription:line', (e) => !e.line.final)

    asr.say('i am the good shepherd', true)
    const final = await waitFor(h.page, 'transcription:line', (e) => e.line.final)
    expect(final.line.id, 'the id is what makes the renderer replace instead of append').toBe(
      interim.line.id
    )

    const lines = await storeState<TranscriptLine[]>(h.page, 'transcript')
    expect(lines.length, 'two frames, one paragraph').toBe(1)
    expect(lines[0].text).toContain('good shepherd')
  })

  test('transcription:detection carries the verse text, not just a label', async () => {
    await freshSession(h.page)
    await clearEvents(h.page)
    asr.say('turn with me to john chapter three verse sixteen')

    const event = await waitFor(h.page, 'transcription:detection', (e) => e.detection.ref === 'John 3:16')
    expect(event.detection.kind).toBe('direct')
    expect(event.detection.verses[0]?.text ?? '').toContain('God so loved the world')
    expect(event.detection.confidence).toBeGreaterThan(0)

    const stored = await storeState<Detection[]>(h.page, 'detections')
    expect(stored[0]?.id, 'the newest detection is the one the panel shows first').toBe(
      event.detection.id
    )
  })

  test('transcription:note arrives once the provider summarises the window', async () => {
    // The operator's own guidance for the notes, which has to reach the model.
    const guidance = 'SPEC39 GUIDANCE: write each note as a question the congregation can take home.'
    await invoke(h.page, 'settings:patch', { bible: { aiNotes: { enabled: true, guidance } } })
    await freshSession(h.page)
    await clearEvents(h.page)
    backend.chatBodies.length = 0
    backend.chatQueue.push({
      role: 'assistant',
      content: JSON.stringify({
        notes: [{ text: 'Grace is not earned; it is received.', type: 'point' }]
      })
    })

    // The notes engine summarises on ~120 words or ~45 seconds, whichever is
    // first. One long paragraph is the short way there.
    const sentence =
      'and he spoke to them plainly about the kindness of God toward every person in the room '
    asr.say(sentence.repeat(15).trim())

    const event = await waitFor(
      h.page,
      'transcription:note',
      (e) => e.note.text.includes('Grace is not earned'),
      30_000
    )
    expect(event.note.type).toBe('point')
    expect(event.note.starred).toBe(false)
    expect(event.note.shared).toBe(false)

    const notes = await storeState<AiNote[]>(h.page, 'aiNotes')
    expect(notes[0]?.id, 'the newest note is the one the panel shows first').toBe(event.note.id)

    const system = backend.chatBodies.map((b) => b.messages?.find((m) => m.role === 'system')?.content ?? '')
    expect(
      system.some((c) => c.startsWith(guidance)),
      'the notes guidance in Settings is what the model was told first'
    ).toBe(true)
  })

  test('transcription:request says what the room asked for and what was done about it', async () => {
    await invoke(h.page, 'settings:patch', { voice: { requests: { mode: 'suggest' } } })
    await freshSession(h.page)
    await clearEvents(h.page)
    asr.say('Media, can you please give us John chapter 3 verse 16 to 17.')

    const event = await waitFor(h.page, 'transcription:request', (e) => /John 3:16/.test(e.request.target))
    expect(event.request.decision, 'suggest offers; it does not act').toBe('offered')
    expect(event.request.heard).toMatch(/give us John/i)
    expect(event.request.rule).toBeTruthy()

    const strip = await storeState<HeardRequest[]>(h.page, 'requests')
    expect(strip.some((r) => r.id === event.request.id), 'the strip shows what the event carried').toBe(true)
  })

  test('transcription:version says which installed version the preacher named, and it is now in use', async () => {
    // A second installed version, so naming one has somewhere to go.
    const file = join(mkdtempSync(join(tmpdir(), 'spec39-web-')), 'WEB.json')
    writeFileSync(
      file,
      JSON.stringify({
        translation: { id: 'WEB', name: 'World English Bible', language: 'en', copyright: 'Public domain.' },
        verses: [{ b: 43, c: 3, v: 16, t: 'For God so loved the world, that he gave his one and only Son.' }]
      })
    )
    await invoke(h.page, 'bible:importFile', [file])
    await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
    await freshSession(h.page)
    await clearEvents(h.page)
    asr.say('Let us read it from the World English Bible.')

    const event = await waitFor(h.page, 'transcription:version', (e) => e.id === 'WEB')
    expect(event.said).toMatch(/world english bible/i)
    await expect.poll(() => storeState<string>(h.page, 'translation')).toBe('WEB')
    await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  })
})

/* ============================================================ propresenter */

test.describe('propresenter:progress', () => {
  test('an import reports each phase, and closes on done', async () => {
    const ws = writeWorkspace(mkdtempSync(join(tmpdir(), 'spec39-pp-')))
    await clearEvents(h.page)
    const result = await invoke<{ ok: boolean; itemsCreated: number }>(h.page, 'propresenter:sync', ws, {
      libraries: ['Songs'],
      mediaFolders: [],
      playlists: true
    })
    expect(result.ok).toBe(true)

    const reading = await waitFor(h.page, 'propresenter:progress', (e) => e.progress.phase === 'presentations')
    expect(reading.progress.total, 'the total is the chosen library, counted before reading').toBe(4)
    const frames = await seen(h.page, 'propresenter:progress')
    expect(frames.some((e) => e.progress.phase === 'playlists')).toBe(true)
    expect(frames[frames.length - 1]?.progress).toEqual({ phase: 'done', done: 1, total: 1, name: '' })
  })
})

/* =============================================================== assistant */

test.describe('assistant:stream', () => {
  test('a question streams progress and is closed off with a done frame', async () => {
    await clearEvents(h.page)
    // Round one runs a main-side tool, which is what makes the assistant report
    // progress mid-turn; round two answers, which ends the turn.
    backend.chatQueue.push({
      role: 'assistant',
      content: 'Looking that up.',
      tool_calls: [
        {
          id: 'spec39-call-1',
          type: 'function',
          function: { name: 'search_scripture', arguments: JSON.stringify({ query: 'faith' }) }
        }
      ]
    })
    backend.chatQueue.push({ role: 'assistant', content: 'Here is what I found.' })

    await invoke(h.page, 'ai:assistant', 'find me something about faith', {}, 'spec39-conversation')

    const progress = await waitFor(h.page, 'assistant:stream', (e) => e.delta.length > 0)
    expect(progress.id, 'a frame must name the conversation it belongs to').toBe('spec39-conversation')
    expect(progress.delta).toBe('Looking that up.')
    expect(progress.done).toBe(false)

    // The turn is always closed off, so a renderer waiting on the stream cannot
    // be left hanging by a provider that failed halfway.
    const done = await waitFor(h.page, 'assistant:stream', (e) => e.done)
    expect(done.id).toBe('spec39-conversation')
    expect(done.delta).toBe('')
  })
})

/* ================================================================ ai reach */

test.describe('ai:reach', () => {
  test('a provider that cannot be reached says so, and says so again when it comes back', async () => {
    /*
     * Online search, paraphrase detection and AI notes all degrade to the
     * local index when the provider does not answer. That is right on a
     * Sunday morning and wrong done quietly: the operator kept the Online
     * switch on, kept getting verses, and only the log knew they were the
     * offline ones. This is the event the UI reads to say so.
     */
    await clearEvents(h.page)

    // A port with nothing listening: a connect failure, not a rejection.
    await invoke(h.page, 'settings:patch', {
      ai: { providers: { openai: { baseUrl: 'http://127.0.0.1:9/v1' } } }
    })
    await invoke(h.page, 'ai:complete', {
      provider: 'openai',
      model: 'spec39-model',
      messages: [{ role: 'user', content: 'anything' }]
    }).catch(() => undefined)

    const down = await waitFor(h.page, 'ai:reach', (e) => e.reach.ok === false)
    expect(down.reach.message, 'the operator is told which provider and why').toContain('Could not reach')
    expect(await invoke<{ ok: boolean | null }>(h.page, 'ai:reach')).toMatchObject({ ok: false })

    // Coming back is worth an event too, or the warning never clears.
    await clearEvents(h.page)
    await invoke(h.page, 'settings:patch', {
      ai: { providers: { openai: { baseUrl: `${backend.url}/v1` } } }
    })
    backend.chatQueue.push({ role: 'assistant', content: 'Back.' })
    await invoke(h.page, 'ai:complete', {
      provider: 'openai',
      model: 'spec39-model',
      messages: [{ role: 'user', content: 'anything' }]
    })

    const up = await waitFor(h.page, 'ai:reach', (e) => e.reach.ok === true)
    expect(up.reach.message, 'a working provider has nothing to explain').toBeNull()
  })

  test('a provider that answers with an error is not reported as unreachable', async () => {
    /*
     * A bad key, an exhausted quota and a rejected request all mean the
     * network worked and the answer was no. Only a request that never got an
     * answer changes where the results are coming from, so only that one may
     * put "Offline results" in front of the operator.
     */
    await clearEvents(h.page)
    backend.chatQueue.push({ error: { message: 'spec39 refused' } })
    await invoke(h.page, 'ai:complete', {
      provider: 'openai',
      model: 'spec39-model',
      messages: [{ role: 'user', content: 'anything' }]
    }).catch(() => undefined)

    await h.page.waitForTimeout(600)
    const events = await seen(h.page, 'ai:reach')
    expect(
      events.filter((e) => e.reach.ok === false),
      'a rejected request was mistaken for an unreachable provider'
    ).toEqual([])
  })
})

/* ================================================================= account */

test.describe('account events against a real device flow', () => {
  test('a refused device poll reports the failure', async () => {
    backend.deviceToken.mode = 'refused'
    await clearEvents(h.page)
    await invoke(h.page, 'account:signIn')

    const event = await waitFor(h.page, 'account:signInResult', () => true, 30_000)
    expect(event.ok).toBe(false)
    expect(event.message, 'the operator must be told what the gateway said').toContain(
      'the gateway refused this device'
    )
    expect(await storeState<AccountState>(h.page, 'account')).toMatchObject({ signedIn: false })
  })

  test('a granted poll signs in, and the entitlement snapshot follows', async () => {
    backend.deviceToken.mode = 'granted'
    // Access tokens that expire at once from here: every sync refreshes, as the first ones after a launch do.
    backend.access.ttl = 1
    await clearEvents(h.page)
    await invoke(h.page, 'account:signIn')

    const result = await waitFor(h.page, 'account:signInResult', () => true, 30_000)
    expect(result.ok, 'a gateway that issued a token is a completed sign-in').toBe(true)

    const changed = await waitFor(h.page, 'account:changed', (e) => e.account.signedIn)
    expect(changed.account.email).toBe('spec39@example.com')
    expect(changed.account.plan).toBe('standard')
    expect(changed.account.active).toBe(true)

    await expect
      .poll(async () => (await storeState<AccountState>(h.page, 'account')).email)
      .toBe('spec39@example.com')
  })

  /*
   * Reported 7 Oct: signed out the morning after. The launch's sync and the
   * window's first focus each refreshed at once; the gateway keeps one access
   * token per sign-in, so one sync held a replaced token, its /me came back
   * 401 and the sign-in was thrown away. The tokens expire at once (above),
   * so every sync refreshes, as a launch's do.
   */
  test('syncs at the same moment keep the sign-in', async () => {
    try {
      await clearEvents(h.page)
      const before = backend.access.issued
      await Promise.all([invoke(h.page, 'account:refresh'), invoke(h.page, 'account:refresh'), invoke(h.page, 'account:refresh')])
      expect(backend.access.issued - before, 'every sync refreshed for itself').toBe(1)
      const account = await storeState<AccountState>(h.page, 'account')
      expect(account.signedIn, 'a sync at the same moment signed this device out').toBe(true)
      expect((await seen(h.page, 'toast')).filter((e) => /signed out|expired/i.test(e.message))).toEqual([])
    } finally {
      backend.access.ttl = 3600
    }
  })

  test('a workspace that revokes this device is signed out of it, told why, the moment the gateway says so', async () => {
    // Still signed in from the previous test. The gateway holding a cached
    // access token for up to 15 minutes is why a revoke is read at /me, not
    // only at refresh: a device kept "working" on a token that should be dead.
    backend.meStatus.code = 401
    try {
      await clearEvents(h.page)
      await invoke(h.page, 'account:refresh')

      const changed = await waitFor(h.page, 'account:changed', (e) => !e.account.signedIn)
      expect(changed.account.email).toBeNull()

      const notice = await waitFor(h.page, 'toast', (e) => /signed out from your workspace/i.test(e.message))
      expect(notice.level).toBe('info')

      await expect
        .poll(async () => (await storeState<AccountState>(h.page, 'account')).signedIn)
        .toBe(false)
    } finally {
      backend.meStatus.code = 200
    }
  })

  test('signing in again after a revoke works the same as the first time', async () => {
    backend.deviceToken.mode = 'granted'
    await clearEvents(h.page)
    await invoke(h.page, 'account:signIn')
    const result = await waitFor(h.page, 'account:signInResult', () => true, 30_000)
    expect(result.ok).toBe(true)
    await waitFor(h.page, 'account:changed', (e) => e.account.signedIn)
  })

  test('signing out pushes the empty account through the same channel', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'account:signOut')

    const event = await waitFor(h.page, 'account:changed', (e) => !e.account.signedIn)
    expect(event.account.email).toBeNull()
    await expect
      .poll(async () => (await storeState<AccountState>(h.page, 'account')).signedIn)
      .toBe(false)
  })
})

/* ============================================================ menu:action */

/** Clicks a real item in the real application menu, by label. */
async function clickMenuItem(app: ElectronApplication, label: string): Promise<void> {
  const found = await app.evaluate(({ Menu }, wanted: string) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
      for (const item of items) {
        if (typeof item.label === 'string' && item.label.includes(wanted)) return item
        const sub = item.submenu
        if (sub) {
          const hit = walk(sub.items)
          if (hit) return hit
        }
      }
      return null
    }
    const menu = Menu.getApplicationMenu()
    if (!menu) return false
    const item = walk(menu.items)
    if (!item) return false
    item.click()
    return true
  }, label)
  expect(found, `the application menu should contain "${label}"`).toBe(true)
}

test.describe('menu:action', () => {
  /*
   * Delivery is all these can assert, and that is itself the finding.
   *
   * `menu.ts` sends `slide:search`, `help:shortcuts`, `settings:open`,
   * `output:golive`, `output:clear`, `playlist:new`,
   * `item:new`, `doc:*`, `help:*` and
   * `app:checkUpdates`. `useMainEvents` switches on `search`, `assistant`,
   * `shortcuts`, `quickImport`, `clearOutput`, `goLive`,
   * `settings` and `onboarding`. The two sets do not intersect, so every item
   * in the application menu falls through to `default: break` and does
   * nothing — confirmed by clicking Settings…, Find Slide… and Keyboard
   * Shortcuts and watching `screen`, `searchOpen` and `shortcutsOpen` all
   * stay put. Pinning the name the menu sends is what will catch the fix.
   */
  test('a menu item the operator clicks reaches the renderer', async () => {
    await clearEvents(h.page)
    await clickMenuItem(h.app, 'Find Slide')

    const event = await waitFor(h.page, 'menu:action')
    expect(Object.keys(event).sort()).toEqual(['action', 'type'])
    expect(event.action, 'the menu names the action it sent').toBe('slide:search')
  })

  test('maximising the window from the app reports the OS state change', async () => {
    await clearEvents(h.page)
    await invoke(h.page, 'window:maximize')
    const event = await waitFor(h.page, 'menu:action', (e) => e.action === 'window:maximized-changed')
    expect(event.action).toBe('window:maximized-changed')
    // Put the window back, so later work is not left looking at a maximised app.
    await invoke(h.page, 'window:maximize')
  })
})

/* ============================================================ unsubscribe */

test.describe('the unsubscribe returned by on()', () => {
  test('stops delivery to that listener and leaves the others alone', async () => {
    await h.page.evaluate(() => {
      const w = window as unknown as {
        __A__?: string[]
        __B__?: string[]
        __OFF_A__?: () => void
        autosermon: { on: (fn: (e: { type: string }) => void) => () => void }
      }
      w.__A__ = []
      w.__B__ = []
      w.__OFF_A__ = w.autosermon.on((e) => w.__A__!.push(e.type))
      w.autosermon.on((e) => w.__B__!.push(e.type))
    })

    // Both are live: an event has to reach both before unsubscribing one of
    // them can mean anything.
    await invoke(h.page, 'settings:patch', { ui: { thumbWidth: 181 } })
    await expect
      .poll(async () => h.page.evaluate(() => (window as unknown as { __A__: string[] }).__A__.length))
      .toBeGreaterThan(0)
    await expect
      .poll(async () => h.page.evaluate(() => (window as unknown as { __B__: string[] }).__B__.length))
      .toBeGreaterThan(0)

    const before = await h.page.evaluate(() => {
      const w = window as unknown as { __A__: string[]; __B__: string[]; __OFF_A__: () => void }
      w.__OFF_A__()
      const counts = { a: w.__A__.length, b: w.__B__.length }
      w.__A__.length = 0
      w.__B__.length = 0
      return counts
    })
    expect(before.a).toBeGreaterThan(0)

    await invoke(h.page, 'settings:patch', { ui: { thumbWidth: 182 } })
    await invoke(h.page, 'timer:set', { duration: 300 })
    await expect
      .poll(async () => h.page.evaluate(() => (window as unknown as { __B__: string[] }).__B__.length))
      .toBeGreaterThan(0)

    const after = await h.page.evaluate(() => {
      const w = window as unknown as { __A__: string[]; __B__: string[] }
      return { a: w.__A__.slice(), b: w.__B__.slice() }
    })
    expect(after.a, 'an unsubscribed listener must go quiet').toEqual([])
    expect(after.b.length, 'and must not take the other listeners with it').toBeGreaterThan(0)

    // The app itself is still wired: the store went on receiving the whole time.
    expect(await storeState<number>(h.page, 'thumbWidth')).toBe(182)
  })
})
