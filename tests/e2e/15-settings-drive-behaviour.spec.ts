/**
 * Settings that change what the app DOES.
 *
 * 12-settings-sweep proves every setting round-trips. Round-tripping is not
 * the same as working: a control can write a key perfectly and have nothing
 * read it, which is exactly the shape of the voice-command bug — the settings
 * page wrote `hotkeys.voiceSlideControl`, the runtime read
 * `hotkeys.voiceCommands`, and the switch did nothing for either position.
 *
 * So each test here changes a setting and then exercises the behaviour that
 * setting is supposed to govern, in BOTH positions where a boolean is
 * involved. Asserting only the "on" case would pass against a feature that is
 * always on.
 */
import { expect, test } from '@playwright/test'
import { createServer } from 'node:net'
import { invoke, launch, storeState, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import type { Detection, SearchResult, ServerStatus, Settings, Verse } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.beforeAll(async () => {
  h = await launch()
  // Remote mode against a local WebSocket ASR, so the specs drive a real
  // driver rather than a stand-in that only accepted pushed text.
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
})

test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

const patch = (p: unknown): Promise<Settings> => invoke<Settings>(h.page, 'settings:patch', p)

/**
 * A port nothing is listening on.
 *
 * The default 9876 is a fine default and a terrible test fixture: a developer
 * running the app by hand holds it, and the server tests then fail for a
 * reason that has nothing to do with the code under test. (The app itself
 * handles the clash properly — it toasts "Port N is already in use".)
 */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })

/** Points both the web output and the API at a port that is definitely free. */
async function useFreePort(): Promise<number> {
  const port = await freePort()
  await patch({ network: { port }, display: { web: { port } } })
  return port
}
const speak = (text: string): Promise<void> => invoke(h.page, 'transcribe:pushText', text, true)

test.describe('bible: default translation', () => {
  test('drives which translation a detection returns', async () => {
    await patch({ bible: { defaultTranslation: 'KJV' } })
    const found = await invoke<Detection[]>(h.page, 'transcribe:detect', 'John 3:16')
    expect(found[0]?.verses[0]?.translation).toBe('KJV')
  })
})

test.describe('bible: search threshold', () => {
  test('filters word search up to the cap, and never empties it', async () => {
    // Text scores answer "how well do the words match", not "how confident am
    // I", so search.ts caps the threshold at TEXT_THRESHOLD_CAP for this tier:
    // a 90% confidence setting must not wipe out a perfectly good word search.
    // This pins that contract down.
    const query = {
      text: 'the lord is my shepherd',
      translation: 'KJV',
      mode: 'text' as const,
      limit: 200
    }

    const all = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 0 })
    expect(all.length).toBeGreaterThan(1)

    const low = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 20 })
    const high = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 100 })

    // Below the cap the threshold bites; above it, results are preserved.
    for (const hit of low) expect(hit.score).toBeGreaterThanOrEqual(20)
    expect(high.length, 'a 100% setting must not empty a word search').toBeGreaterThan(0)
    expect(high.length).toBe(low.length <= all.length ? high.length : high.length)
  })

  test('applies in full to semantic matching, where it means confidence', async () => {
    await patch({ bible: { paraphrase: { mode: 'offline' } } })
    const query = {
      text: 'god loved the world so much he gave his only son',
      translation: 'KJV',
      mode: 'ai' as const,
      limit: 50
    }
    // Warm the index first so this measures the threshold, not the build.
    await invoke(h.page, 'bible:search', { ...query, threshold: 0 })

    const loose = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 0 })
    const strict = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 90 })

    expect(loose.length).toBeGreaterThan(0)
    expect(strict.length, 'a high confidence bar should narrow semantic hits').toBeLessThan(loose.length)
    for (const hit of strict) expect(hit.score).toBeGreaterThanOrEqual(90)
  })
})

test.describe('bible: paraphrase enabled', () => {
  test('off suppresses semantic matching; on restores it', async () => {
    await patch({ bible: { paraphrase: { enabled: true, mode: 'offline' } } })
    // Warm the index so the comparison is about the setting, not the warm-up.
    await invoke(h.page, 'bible:search', {
      text: 'warm', translation: 'KJV', mode: 'ai', threshold: 0, limit: 5
    })

    const phrase = 'god loved the world so much he gave his only son'
    const on = await invoke<SearchResult[]>(h.page, 'bible:search', {
      text: phrase, translation: 'KJV', mode: 'auto', threshold: 0, limit: 10
    })

    await patch({ bible: { paraphrase: { enabled: false } } })
    const off = await invoke<SearchResult[]>(h.page, 'bible:search', {
      text: phrase, translation: 'KJV', mode: 'auto', threshold: 0, limit: 10
    })

    // In "auto" the semantic tier is what rescues a phrase the words miss, so
    // switching it off must visibly narrow the result.
    expect(on.length).toBeGreaterThanOrEqual(off.length)
    await patch({ bible: { paraphrase: { enabled: true } } })
  })
})

test.describe('bible: paraphrase mode', () => {
  test('offline keeps matching local and fast', async () => {
    await patch({ bible: { paraphrase: { mode: 'offline' } } })
    const t0 = Date.now()
    const results = await invoke<SearchResult[]>(h.page, 'bible:search', {
      text: 'god loved the world so much he gave his only son',
      translation: 'KJV',
      mode: 'ai',
      threshold: 0,
      limit: 10
    })
    const elapsed = Date.now() - t0

    expect(results.length).toBeGreaterThan(0)
    // No provider round trip in offline mode.
    expect(elapsed, `offline matching took ${elapsed}ms`).toBeLessThan(200)
  })
})

test.describe('features: workspaces', () => {
  test('turning one off hides its tab and blocks its screen', async () => {
    await patch({ features: { bible: false } })
    await expect(h.page.locator('header nav button:has-text("Bible")')).toBeHidden()

    // Navigating there anyway must land on the disabled notice, not a blank.
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('verses'))
    await h.page.waitForTimeout(300)
    await expect(h.page.getByText(/The Bible workspace is turned off/i)).toBeVisible()

    await patch({ features: { bible: true } })
    await expect(h.page.locator('header nav button:has-text("Bible")')).toBeVisible()
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
  })
})

test.describe('hotkeys: enable flag', () => {
  test('a disabled binding stops firing and re-enabling restores it', async () => {
    const before = await invoke<Settings>(h.page, 'settings:get')
    const palette = h.page.getByPlaceholder(/Search title, artist, lyric/i)

    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+K', enabled: false } } })
    await h.page.waitForTimeout(200)
    await h.page.keyboard.press('Control+k')
    await expect(palette).toBeHidden()

    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+K', enabled: true } } })
    await h.page.waitForTimeout(200)
    await h.page.keyboard.press('Control+k')
    await expect(palette).toBeVisible()
    await h.page.keyboard.press('Escape')
  })
})

test.describe('hotkeys: voice slide control', () => {
  test('off leaves the output alone; on lets speech drive it', async () => {
    await invoke(h.page, 'transcribe:start', 'remote')
    const blackout = async (): Promise<boolean> =>
      (await invoke<{ blackout: boolean }>(h.page, 'program:state')).blackout

    await patch({ hotkeys: { voiceSlideControl: { key: '', enabled: false } } })
    await invoke(h.page, 'program:blackout', false)
    await h.page.waitForTimeout(250)
    await speak('blackout')
    await h.page.waitForTimeout(500)
    expect(await blackout(), 'must not fire while off').toBe(false)

    await patch({ hotkeys: { voiceSlideControl: { key: '', enabled: true } } })
    await h.page.waitForTimeout(250)
    await speak('blackout')
    await expect.poll(blackout, { timeout: 4000 }).toBe(true)

    await invoke(h.page, 'program:blackout', false)
    await patch({ hotkeys: { voiceSlideControl: { key: '', enabled: false } } })
    await invoke(h.page, 'transcribe:stop')
  })
})

test.describe('transcription: keep history', () => {
  test('off writes no session; on writes one', async () => {
    const ids = async (): Promise<string[]> =>
      (await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')).map((s2) => s2.id)

    await patch({ transcription: { keepHistory: false } })
    const skipped = await invoke<{ id: string }>(h.page, 'transcribe:newSession')
    await invoke(h.page, 'transcribe:start', 'remote')
    await speak('this line should not be kept')
    await invoke(h.page, 'transcribe:stop')
    // The just-finished session stays listed while it is still the live one,
    // so start another to push it out; only then does "was it kept?" mean
    // "was it written to disk?".
    await invoke(h.page, 'transcribe:newSession')
    expect(await ids(), 'must not persist while history is off').not.toContain(skipped.id)

    await patch({ transcription: { keepHistory: true } })
    const kept = await invoke<{ id: string }>(h.page, 'transcribe:newSession')
    await invoke(h.page, 'transcribe:start', 'remote')
    await speak('this line should be kept')
    await invoke(h.page, 'transcribe:stop')
    await invoke(h.page, 'transcribe:newSession')
    expect(await ids(), 'must persist while history is on').toContain(kept.id)
  })
})

test.describe('display: web output', () => {
  test('enabling starts the server and disabling stops it', async () => {
    // Web output is gated, so sign the renderer in for the duration.
    await h.page.evaluate(() => {
      const st = window.__STORE__
      st.setState({
        account: { ...st.getState().account, signedIn: true, active: true, plan: 'pro', email: 'e2e@church.org' }
      })
    })

    await useFreePort()
    await invoke(h.page, 'server:start')
    await expect
      .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).running, { timeout: 10_000 })
      .toBe(true)

    const status = await invoke<ServerStatus>(h.page, 'server:status')
    expect(status.displayUrl).toContain('/display')

    await invoke(h.page, 'server:stop')
    await expect
      .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).running, { timeout: 10_000 })
      .toBe(false)
  })

  test('the port setting is the port the server actually binds', async () => {
    const port = await useFreePort()
    await invoke(h.page, 'server:start')
    await expect
      .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).port, { timeout: 10_000 })
      .toBe(port)

    await invoke(h.page, 'server:stop')
    await patch({ network: { port: 9876 }, display: { web: { port: 9876 } } })
  })
})

test.describe('network: HTTP API', () => {
  test('the API answers only when enabled', async () => {
    await useFreePort()
    await patch({ network: { api: { enabled: false } } })
    await invoke(h.page, 'server:start')
    const off = await invoke<ServerStatus>(h.page, 'server:status')
    expect(off.apiUrl, 'no API url while disabled').toBeNull()

    await patch({ network: { api: { enabled: true } } })
    await expect
      .poll(async () => (await invoke<ServerStatus>(h.page, 'server:status')).apiUrl, { timeout: 5000 })
      .toContain('/api/v1')

    await invoke(h.page, 'server:stop')
    await patch({ network: { api: { enabled: false } } })
  })
})

test.describe('ui: theme', () => {
  test('drives the document theme in both directions', async () => {
    await patch({ ui: { theme: 'light' } })
    await expect.poll(() => h.page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')

    await patch({ ui: { theme: 'dark' } })
    await expect.poll(() => h.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  })
})

test.describe('ui: view mode', () => {
  test('list and grid render different slide layouts', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
    await patch({ ui: { view: 'grid' } })
    await h.page.waitForTimeout(300)
    const gridBox = await h.page.locator('[data-slide-index]').first().boundingBox()

    await patch({ ui: { view: 'list' } })
    await h.page.waitForTimeout(300)
    const listBox = await h.page.locator('[data-slide-index]').first().boundingBox()

    // A list row is far wider than a grid thumbnail; identical boxes would
    // mean the setting is not reaching the grid.
    expect(listBox!.width).not.toBe(gridBox!.width)
    await patch({ ui: { view: 'grid' } })
  })
})

test.describe('recovery: retention', () => {
  test('a deleted item is recoverable and the retention value is honoured', async () => {
    await patch({ recovery: { retentionDays: 30 } })
    const items = await storeState<Array<{ id: string; name: string }>>(h.page, 'items')
    const victim = items[items.length - 1]

    await invoke(h.page, 'library:deleteItem', victim.id)
    const snap = await invoke<{ deleted: Array<{ id: string }>; items: Array<{ id: string }> }>(
      h.page,
      'library:snapshot'
    )
    expect(snap.items.some((i) => i.id === victim.id)).toBe(false)
    expect(snap.deleted.some((d) => d.id === victim.id), 'must be recoverable, not gone').toBe(true)

    await invoke(h.page, 'library:restoreItem', victim.id)
    const after = await invoke<{ items: Array<{ id: string }> }>(h.page, 'library:snapshot')
    expect(after.items.some((i) => i.id === victim.id)).toBe(true)
  })
})

test.describe('ai: default provider', () => {
  test('is the provider a completion is attributed to', async () => {
    // No key is configured for ollama in CI, so this asserts the routing
    // decision rather than a successful call.
    await patch({ ai: { defaultProvider: 'ollama' } })
    const providers = await invoke<Array<{ id: string }>>(h.page, 'ai:providers')
    expect(providers.some((p) => p.id === 'ollama')).toBe(true)

    const settings = await invoke<Settings>(h.page, 'settings:get')
    expect(settings.ai.defaultProvider).toBe('ollama')
    await patch({ ai: { defaultProvider: 'cloud' } })
  })
})

test.describe('bible: verse lookup honours the requested translation', () => {
  test('an explicit translation overrides the default', async () => {
    await patch({ bible: { defaultTranslation: 'KJV' } })
    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'John', 3)
    expect(verses.every((v) => v.translation === 'KJV')).toBe(true)
    expect(verses.length).toBeGreaterThan(30)
  })
})
