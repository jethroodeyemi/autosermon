/**
 * The transcription panel's "···" menu, driven rather than read.
 *
 * Four switches — Noise reduction, Transcript, Highlight detected verses,
 * Highlight AI notes — each of which is only worth having if picking it
 * changes something the operator can see or hear. This clicks every one and
 * checks the thing it claims to control.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import type { Settings } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const MORE = 'button[aria-label="Transcription options"]'
const item = (label: string): string => `[role="menu"] >> text="${label}"`

test.beforeAll(async () => {
  asr = await startFakeAsr()
  h = await launch({ env: { AUTOSERMON_SKIP_ONBOARDING: '1' } })
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url, noiseReduction: false, silenceTimeout: 30 },
    // Detection stays offline: an online paraphrase pass would be measuring a
    // model provider, not these switches.
    bible: { paraphrase: { mode: 'offline' } }
  })
  await goTo(h.page, 'bible')

  // One session for the whole file: every display option needs lines on
  // screen to have anything to act on.
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
})

test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

/** Opens the menu, clicks one entry, and waits for it to close. */
async function pick(label: string): Promise<void> {
  await h.page.click(MORE)
  await h.page.waitForSelector(item(label), { timeout: 4000 })
  await h.page.click(item(label))
  await h.page.waitForTimeout(220)
}

/** Whether an entry currently shows its tick. */
async function ticked(label: string): Promise<boolean> {
  await h.page.click(MORE)
  await h.page.waitForSelector(item(label), { timeout: 4000 })
  const on = await h.page
    .locator('[role="menu"] [role="menuitemcheckbox"]', { hasText: label })
    .first()
    .getAttribute('aria-checked')
  await h.page.keyboard.press('Escape')
  await h.page.waitForTimeout(150)
  return on === 'true'
}

test('Noise reduction is a setting the capture actually reads', async () => {
  const before = await invoke<Settings>(h.page, 'settings:get')
  expect(before.transcription.noiseReduction).toBe(false)

  await pick('Noise reduction')
  const after = await invoke<Settings>(h.page, 'settings:get')
  expect(
    after.transcription.noiseReduction,
    'the menu entry did not reach the setting the microphone constraints are built from'
  ).toBe(true)
  expect(await ticked('Noise reduction'), 'the tick does not follow the setting').toBe(true)

  await pick('Noise reduction')
  expect((await invoke<Settings>(h.page, 'settings:get')).transcription.noiseReduction).toBe(false)
})

test('Transcript hides the transcript and offers the way back', async () => {
  // In the transcript: the Bible screen shows a verse's words in other places too.
  const line = h.page.locator('[data-left-transcript]:visible').getByText('In the beginning God created')
  asr.say('In the beginning God created the heaven and the earth.', true)
  await expect(line.first()).toBeVisible({ timeout: 15_000 })

  await pick('Transcript')
  await expect(
    h.page.locator('text=Transcript hidden'),
    'hiding the transcript left the lines on screen'
  ).toBeVisible({ timeout: 4000 })
  await expect(line).toHaveCount(0)

  // The empty state's own button is the way back, and it works.
  await h.page.click('button:has-text("Show transcript")')
  await expect(line.first()).toBeVisible({ timeout: 4000 })
})

test('Highlight detected verses marks references in the transcript, and unmarks them', async () => {
  // A spoken reference the detector will find, so there is something to mark.
  asr.say('Turn with me to John 3:16 this morning.', true)
  await h.page.waitForSelector('text=Turn with me to John', { timeout: 15_000 })

  const marks = h.page.locator('[class*="markVerse"]')
  await expect(marks.first(), 'no reference was highlighted with the option on').toBeVisible({ timeout: 8000 })

  await pick('Highlight detected verses')
  await expect(marks, 'turning the option off left the highlights behind').toHaveCount(0)

  await pick('Highlight detected verses')
  await expect(marks.first(), 'turning it back on did not restore the highlights').toBeVisible({ timeout: 4000 })
})

test('Highlight AI notes is off by default and marks note text when switched on', async () => {
  expect(await ticked('Highlight AI notes'), 'AI note highlighting should start off').toBe(false)

  // A note whose exact words are in a transcript line: that is what it marks.
  const line = 'Grace is a gift nobody earns.'
  await h.page.evaluate((text) => {
    const store = (window as unknown as {
      __STORE__: { setState: (fn: (st: Record<string, unknown>) => Record<string, unknown>) => void }
    }).__STORE__
    store.setState((st) => ({
      aiNotes: [
        { id: 'opt-note', text, type: 'point', at: Date.now(), starred: false, shared: false },
        ...(st.aiNotes as unknown[])
      ]
    }))
  }, line)
  asr.say(line, true)
  await h.page.waitForSelector(`text=${line}`, { timeout: 15_000 })

  const notes = h.page.locator('[class*="markNote"]')
  await expect(notes, 'notes were highlighted while the option was off').toHaveCount(0)

  await pick('Highlight AI notes')
  await expect(notes.first(), 'switching AI note highlighting on marked nothing').toBeVisible({ timeout: 4000 })

  await pick('Highlight AI notes')
  await expect(notes).toHaveCount(0)
})

test('the display options survive a restart, because they are meant to stick', async () => {
  await pick('Highlight AI notes')
  expect(await ticked('Highlight AI notes')).toBe(true)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile, env: { AUTOSERMON_SKIP_ONBOARDING: '1' } })
  await goTo(h.page, 'bible')

  expect(await ticked('Highlight AI notes'), 'a display option the operator set did not survive a restart').toBe(true)
  await pick('Highlight AI notes')
})
