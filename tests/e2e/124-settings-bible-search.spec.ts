/**
 * Settings → Bible & AI → Search and AI notes: every control, to the real
 * search pipeline and the real notes engine.
 *
 * A local OpenAI-compatible server stands in for the AI provider throughout;
 * every request it receives is kept, so a test can tell whether the fix for
 * BIB-3 (Search → Mode "Offline" was ignored outside the Chat tab) actually
 * stops a request leaving the machine, not merely that a setting changed.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { startFakeModel, type FakeModel } from './fake-model'
import { defaultSettings } from '../../src/shared/defaults'
import { flip, ipcCalls, openPage, rowOf, selectRow, setting, spyIpc, switchRow } from './settings-kit'

let h: Harness
let model: FakeModel
let asr: FakeAsr

/** A SegRow tab, by the text on it ("Offline"/"Online", …). */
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
    transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 60 }
  })
  // The AI notes page shows the provider `aiProviders` names, read once on sign-in/boot.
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

/* ----------------------------------------------------------------- Search */

test.describe('Search', () => {
  test.beforeEach(async () => {
    await openPage(h, 'version')
    await openPage(h, 'bible', 'Search')
    await expect(switchRow(h.page, 'AI ranking')).toBeVisible()
  })

  test('Mode: Offline never reaches the AI provider; Online reranks a thin match', async () => {
    expect(await setting(h, 'bible.searchMode')).toBe('offline')
    expect(await setting(h, 'bible.paraphrase.mode')).toBe('online')

    await paletteSearch('a kind shepherd watches over his flock gently every single day')
    expect(model.requests, 'Offline asked the AI provider').toHaveLength(0)

    await segTab('Online').click()
    await expect.poll(() => setting(h, 'bible.searchMode')).toBe('online')

    await paletteSearch('a kind shepherd watches over his flock gently every single day')
    await expect.poll(() => model.requests.length, 'Online never reranked a thin match').toBeGreaterThan(0)
  })

  test('AI ranking: off keeps Online from reaching the provider, and locks the ranking model', async () => {
    await segTab('Online').click()
    await expect.poll(() => setting(h, 'bible.searchMode')).toBe('online')
    await expect(selectRow(h.page, 'AI ranking model')).toBeEnabled()

    await flip(h.page, 'AI ranking')
    expect(await setting(h, 'bible.paraphrase.mode')).toBe('offline')
    await expect(selectRow(h.page, 'AI ranking model')).toBeDisabled()

    await paletteSearch('a kind shepherd watches over his flock gently every single day')
    expect(model.requests, 'AI ranking off still reranked').toHaveLength(0)

    await flip(h.page, 'AI ranking')
    expect(await setting(h, 'bible.paraphrase.mode')).toBe('online')
    await expect(selectRow(h.page, 'AI ranking model')).toBeEnabled()
  })

  test('AI ranking model: the two choices save, and are read back as fast/default', async () => {
    const select = selectRow(h.page, 'AI ranking model')
    await expect(select).toHaveValue('fast')
    await select.selectOption('default')
    expect(await setting(h, 'bible.paraphrase.model')).toBe('default')
    await select.selectOption('fast')
    expect(await setting(h, 'bible.paraphrase.model')).toBe('fast')
  })

  test('Match threshold: the keyboard moves it and the saved value follows', async () => {
    const slider = h.page.locator('input[type=range][title="Match threshold"]')
    await slider.focus()
    await h.page.keyboard.press('Home')
    await expect(rowOf(h.page, 'Match threshold')).toContainText('0%')
    expect(await setting(h, 'bible.threshold')).toBe(0)
    await h.page.keyboard.press('End')
    await expect(rowOf(h.page, 'Match threshold')).toContainText('100%')
    expect(await setting(h, 'bible.threshold')).toBe(100)
  })

  test('Match threshold: dragged, the read-out follows the hand and the setting is saved once it is let go, not at every step', async () => {
    const slider = h.page.locator('input[type=range][title="Match threshold"]')
    await slider.focus()
    await h.page.keyboard.press('Home')
    await expect.poll(() => setting(h, 'bible.threshold')).toBe(0)
    await spyIpc(h, ['settings:patch'])

    const box = (await slider.boundingBox())!
    const y = box.y + box.height / 2
    await h.page.mouse.move(box.x + 2, y)
    await h.page.mouse.down()
    for (let i = 1; i <= 20; i++) await h.page.mouse.move(box.x + (box.width * i * 0.8) / 20, y)
    // The thumb stays where the hand is, not where the last save left it.
    const shown = Number(((await rowOf(h.page, 'Match threshold').textContent()) ?? '').match(/(\d+)%/)?.[1])
    expect(shown).toBeGreaterThan(50)
    await expect(slider).toHaveValue(String(shown))
    await h.page.mouse.up()

    await expect.poll(() => setting<number>(h, 'bible.threshold')).toBe(shown)
    const writes = (await ipcCalls(h, 'settings:patch')).filter((args) => JSON.stringify(args).includes('"threshold"'))
    // Once when it is let go; twice at most, should the machine have paused mid-drag long enough to save there.
    expect(writes.length, `a drag of 20 steps wrote ${writes.length} times`).toBeGreaterThanOrEqual(1)
    expect(writes.length, `a drag of 20 steps wrote ${writes.length} times`).toBeLessThanOrEqual(2)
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

  test('Notes provider: names the provider in force, and Change opens AI providers', async () => {
    await expect(rowOf(h.page, 'Notes provider')).toContainText('OpenAI')
    await h.page.getByRole('button', { name: 'Change' }).click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('ai')
  })
})
