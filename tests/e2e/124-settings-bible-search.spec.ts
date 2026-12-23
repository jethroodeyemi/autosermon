/**
 * How scripture search matches (Offline or Online, on the Bible screen's
 * Search tab) and Settings → Bible & AI → AI notes: every control, to the
 * real search pipeline and the real notes engine.
 *
 * A local OpenAI-compatible server stands in for the AI provider throughout;
 * every request it receives is kept, so a test can tell whether the fix for
 * BIB-3 ("Offline" was ignored outside the Search tab) actually stops a
 * request leaving the machine, not merely that a setting changed.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { startFakeModel, type FakeModel } from './fake-model'
import { defaultSettings } from '../../src/shared/defaults'
import { flip, openPage, rowOf, setting, switchRow } from './settings-kit'

let h: Harness
let model: FakeModel
let asr: FakeAsr

/** One half of the Offline/Online switch. */
const segTab = (name: string): Locator => h.page.getByRole('tab', { name, exact: true })

const setOverlay = (patch: Record<string, boolean>): Promise<void> =>
  h.page.evaluate((p) => (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: Record<string, boolean>) => void } } }).__STORE__.getState().setOverlay(p), patch)

/** Types a query into the command palette, the way an operator opens it from anywhere in the app. */
async function paletteSearch(text: string): Promise<void> {
  await setOverlay({ searchOpen: true })
  const input = h.page.getByPlaceholder('Search title, artist, lyric, chorus or verse…')
  await expect(input).toBeVisible()
  await input.fill(text)
  // The palette asks `bible:search` after the library search and the reference check come back.
  await h.page.waitForTimeout(500)
  // Closed again: its backdrop sits over the whole window and would eat the next click.
  await setOverlay({ searchOpen: false })
}

const RECOMMENDED_GUIDANCE = defaultSettings().bible.aiNotes.guidance

test.beforeAll(async () => {
  model = await startFakeModel()
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'bible:buildIndex', 'KJV')
  await invoke(h.page, 'settings:setSecret', 'openai', 'spec124-search-key')
  await invoke(h.page, 'settings:patch', {
    ai: { providers: { openai: { baseUrl: `${model.url}/v1` } } },
    transcription: { mode: 'remote', remoteUrl: asr.url }
  })
  // The page and the search read which provider is connected once, on sign-in or boot.
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { refreshProviders: () => Promise<void> } } }).__STORE__.getState().refreshProviders())
})

test.afterAll(async () => {
  await invoke(h?.page, 'settings:clearSecret', 'openai').catch(() => undefined)
  await asr?.close()
  await model?.close()
  await h?.close()
})

/** Every test starts from the shipped Bible settings, on a page it opens itself. */
test.beforeEach(async () => {
  const bible = defaultSettings().bible
  await invoke(h.page, 'settings:patch', {
    bible: { searchMode: bible.searchMode, threshold: bible.threshold, paraphrase: bible.paraphrase, aiNotes: bible.aiNotes, defaultTranslation: 'KJV' }
  })
  await setOverlay({ searchOpen: false })
  model.requests.length = 0
})

/* ----------------------------------------------------- the search's mode */

test.describe('Search', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await expect(segTab('Offline')).toBeVisible()
  })

  test('Offline never reaches the AI provider; Online reranks a thin match', async () => {
    expect(await setting(h, 'bible.searchMode')).toBe('offline')

    await paletteSearch('a kind shepherd watches over his flock gently every single day')
    expect(model.requests, 'Offline asked the AI provider').toHaveLength(0)

    await segTab('Online').click()
    await expect.poll(() => setting(h, 'bible.searchMode')).toBe('online')

    await paletteSearch('a kind shepherd watches over his flock gently every single day')
    await expect.poll(() => model.requests.length, 'Online never reranked a thin match').toBeGreaterThan(0)

    model.requests.length = 0
    await segTab('Offline').click()
    await expect.poll(() => setting(h, 'bible.searchMode')).toBe('offline')
    await paletteSearch('a patient gardener tends every small plant with great care each morning')
    expect(model.requests, 'back Offline it still asked').toHaveLength(0)
  })
})

/* --------------------------------------------------------------- AI notes */

test.describe('AI notes', () => {
  test.beforeEach(async () => {
    await openPage(h, 'version')
    await openPage(h, 'bible', 'AI notes')
    await expect(switchRow(h.page, 'Enable AI notes')).toBeVisible()
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
  })

  test.afterEach(async () => {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  })

  /** One paragraph over the 120-word trigger, so notes run without the 45s window. */
  const LONG_SERMON = 'and he spoke to them plainly about the kindness of God toward every person in the room '.repeat(15).trim()

  test('Enable AI notes: off never asks the provider; on does, and opens with the saved guidance', async () => {
    expect(await setting(h, 'bible.aiNotes.enabled')).toBe(false)
    asr.say(LONG_SERMON)
    await h.page.waitForTimeout(2000)
    expect(model.requests, 'notes ran with the switch off').toHaveLength(0)

    await flip(h.page, 'Enable AI notes')
    expect(await setting(h, 'bible.aiNotes.enabled')).toBe(true)
    model.script.push({ content: JSON.stringify({ notes: [{ text: 'Grace is not earned; it is received.', type: 'point' }] }) })

    await invoke(h.page, 'transcribe:newSession')
    asr.say(LONG_SERMON)

    await expect
      .poll(async () => (await storeState<Array<{ text: string }>>(h.page, 'aiNotes')).some((n) => n.text.includes('Grace is not earned')), { timeout: 15_000 })
      .toBe(true)
    const system = model.requests.map((r) => r.messages.find((m) => m.role === 'system')?.content ?? '').join('\n')
    expect(system, 'the recommended guidance opens the system prompt').toContain(RECOMMENDED_GUIDANCE.trim())
  })

  test('Note guidance: Save keeps the typed text, Reset to recommended only changes the draft, Cancel discards the edit', async () => {
    const guidance = 'SPEC124 GUIDANCE: keep every note under ten words.'
    await rowOf(h.page, 'Note guidance').getByRole('button', { name: 'Edit' }).click()
    const textarea = h.page.getByTitle('Note guidance')
    await textarea.fill(guidance)
    await h.page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => setting(h, 'bible.aiNotes.guidance')).toBe(guidance)
    await expect(rowOf(h.page, 'Note guidance')).toContainText('Custom')

    await rowOf(h.page, 'Note guidance').getByRole('button', { name: 'Edit' }).click()
    await expect(textarea).toHaveValue(guidance)
    await h.page.getByRole('button', { name: 'Reset to recommended' }).click()
    await expect(textarea).toHaveValue(RECOMMENDED_GUIDANCE)
    await h.page.getByRole('button', { name: 'Cancel' }).click()
    expect(await setting(h, 'bible.aiNotes.guidance'), 'Cancel saved the reset draft').toBe(guidance)

    await invoke(h.page, 'settings:patch', { bible: { aiNotes: { guidance: defaultSettings().bible.aiNotes.guidance } } })
  })

  test('with no provider connected the page says notes need one, and leads to AI providers', async () => {
    await expect(h.page.getByText('AI notes need an AI provider')).toHaveCount(0)
    await h.page.evaluate(() => {
      const store = window.__STORE__
      store.setState({ aiProviders: store.getState().aiProviders.map((p) => ({ ...p, configured: false })) })
    })
    await expect(h.page.getByText('AI notes need an AI provider')).toBeVisible()
    await h.page.getByRole('button', { name: 'Set up AI provider' }).click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('ai')
  })
})
