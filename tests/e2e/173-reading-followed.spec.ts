/**
 * A passage a verse at a time, and the reading followed (8 Dec 2026).
 *
 * A range asked for aloud used to go up whole, too small to read from the
 * back. Now its first verse goes up, the screens move on as the reader reads,
 * and "next verse" or "go to verse 9" is done at once while a reading is up.
 * Speech comes from a stand-in transcription server, through the real
 * detector, Auto live in the window, the follower and the requests layer.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { defaultSettings } from '../../src/shared/defaults'
import type { ProgramState } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
/** What is up, as "Psalms 146:7 [7-9]": the verse and the reading it belongs to. */
const up = async (): Promise<string> => {
  const content = (await program()).content
  if (content?.type !== 'scripture') return content?.type ?? 'nothing'
  const reading = content.reading ? ` [${content.reading.verse}-${content.reading.endVerse ?? content.reading.verse}]` : ''
  return `${content.verses.map((v) => v.ref).join(' + ')}${reading}`
}
const setAutoLive = (on: boolean): Promise<void> =>
  h.page.evaluate(
    (value) => (window as unknown as { __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } } }).__STORE__.getState().setAutoLive(value),
    on
  )
/** A sentence said a few words at a time, as the recogniser hands it over, then settled. */
const read = async (text: string): Promise<void> => {
  const words = text.split(' ')
  for (let i = 3; i < words.length; i += 3) {
    asr.say(words.slice(0, i).join(' '), false)
    await h.page.waitForTimeout(120)
  }
  asr.say(text, true)
  await h.page.waitForTimeout(250)
}

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 60, keepHistory: false } })
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test.beforeEach(async () => {
  const bible = defaultSettings().bible
  await invoke(h.page, 'settings:patch', { bible: { general: bible.general, defaultTranslation: 'KJV' }, voice: { requests: defaultSettings().voice.requests } })
  await invoke(h.page, 'program:clear')
  await h.page.evaluate(async () => {
    const store = (window as unknown as { __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } } }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await setAutoLive(true)
})

test('a range goes up as its first verse, and the screens follow the reading', async () => {
  asr.say('Turn with me to Psalm 146 verses 7 to 9.', true)
  await expect.poll(up, { timeout: 10_000 }).toBe('Psalms 146:7 [7-9]')

  await read('Which executeth judgment for the oppressed which giveth food to the hungry. The Lord looseth the prisoners.')
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:8 [7-9]')

  await read('The Lord openeth the eyes of the blind, the Lord raiseth them that are bowed down, the Lord loveth the righteous.')
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:9 [7-9]')

  // The last verse of the passage is where it stays.
  await read('The Lord preserveth the strangers, he relieveth the fatherless and widow.')
  await h.page.waitForTimeout(800)
  expect(await up()).toBe('Psalms 146:9 [7-9]')
})

/*
 * User, 9 Dec 2026: the app moves on, the preacher stops to explain the verse
 * before, and the operator clicks back on it. The rest of the reading is then
 * the operator's to move.
 */
test('once the operator clicks back to a verse, the app leaves the rest of the reading to them', async () => {
  // A passage of its own: one named again moments later is held by Auto live's repeat rule.
  asr.say('Turn with me to Psalm 147 verses 1 to 3.', true)
  await expect.poll(up, { timeout: 10_000 }).toBe('Psalms 147:1 [1-3]')
  await read('Praise ye the Lord, for it is good to sing praises unto our God, for it is pleasant, and praise is comely.')
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 147:2 [1-3]')

  // The operator's click on verse 1: no rank, as from a card, the chapter or an arrow.
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    ref: 'Psalms 147:1',
    translation: 'KJV',
    verses: await invoke(h.page, 'bible:verses', 'KJV', { book: 'Psalms', bookIndex: 19, chapter: 147, verse: 1, endVerse: 1 })
  })
  expect(await up()).toBe('Psalms 147:1 [1-3]')

  await read('For it is good to sing praises unto our God. Do you see that? For it is pleasant, and praise is comely.')
  await read('The Lord doth build up Jerusalem, he gathereth together the outcasts of Israel.')
  await h.page.waitForTimeout(800)
  expect(await up(), 'the app moved a reading the operator had taken over').toBe('Psalms 147:1 [1-3]')
})

test('"next verse" and "go to verse 9" are done at once while a reading is up', async () => {
  asr.say('Psalm 146 verses 6 to 9.', true)
  await expect.poll(up, { timeout: 10_000 }).toBe('Psalms 146:6 [6-9]')

  asr.say('Next verse.', true)
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:7 [6-9]')

  asr.say('Media, go to verse 9 please.', true)
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:9 [6-9]')
})

test('"go on to verse 9" and "go back one verse" move inside the reading, one after the other', async () => {
  asr.say('Psalm 146 verses 6 to 10.', true)
  await expect.poll(up, { timeout: 10_000 }).toBe('Psalms 146:6 [6-10]')

  asr.say('Go on to verse 9.', true)
  await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:9 [6-10]')
  // A pause, as a reader makes between asks. The request moved the screens at once; the 9 the detector holds for the words after it is let go by the next ask, and must not take the screens back from it (Detection.overtaken).
  await h.page.waitForTimeout(1500)
  expect(await up()).toBe('Psalms 146:9 [6-10]')

  asr.say('Go back one verse.', true)
  try {
    await expect.poll(up, { timeout: 5000 }).toBe('Psalms 146:8 [6-10]')
  } catch (err) {
    // What the requests layer made of the words, and why, for a machine where this goes otherwise.
    const said = await storeState<Array<{ rule: string; decision: string; action: string; target: string; why?: string }>>(h.page, 'requests')
    const director = await invoke<{ autoLive?: boolean; singingNow?: boolean }>(h.page, 'director:state')
    console.log('[173] requests:', JSON.stringify(said.map((r) => [r.rule, r.decision, r.action, r.target, r.why ?? ''])))
    console.log('[173] director:', JSON.stringify({ autoLive: director.autoLive, singingNow: director.singingNow }))
    throw err
  }
})

test('a reading that runs on into the next chapter is followed into it', async () => {
  asr.say('Psalm 146 verse 10 to Psalm 147 verse 2.', true)
  await expect.poll(up, { timeout: 10_000 }).toMatch(/^Psalms 146:10 \[10-/)

  await read('The Lord shall reign for ever, even thy God, O Zion, unto all generations. Praise ye the Lord.')
  await expect.poll(async () => (await program()).content?.type === 'scripture' && (await program()).content, { timeout: 5000 }).toMatchObject({
    ref: 'Psalms 147:1',
    reading: { chapter: 146, verse: 10, endChapter: 147, endVerse: 2 }
  })
})

test('with Auto live off, the passage goes up a verse at a time and stays put', async () => {
  await setAutoLive(false)
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    ref: 'Psalms 146:7-9',
    translation: 'KJV',
    verses: await invoke(h.page, 'bible:verses', 'KJV', { book: 'Psalms', bookIndex: 19, chapter: 146, verse: 7, endVerse: 9 })
  })
  expect(await up()).toBe('Psalms 146:7 [7-9]')
  await read('Which executeth judgment for the oppressed which giveth food to the hungry. The Lord looseth the prisoners. The Lord openeth the eyes of the blind.')
  await h.page.waitForTimeout(800)
  expect(await up()).toBe('Psalms 146:7 [7-9]')
})

test('with one verse at a time off, a passage goes up whole as before', async () => {
  await invoke(h.page, 'settings:patch', { bible: { general: { followReading: false } } })
  asr.say('Turn with me to Psalm 146 verses 7 to 9.', true)
  await expect.poll(up, { timeout: 10_000 }).toBe('Psalms 146:7 + Psalms 146:8 + Psalms 146:9')
})
