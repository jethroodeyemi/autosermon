/**
 * Two things a preacher does that the app used to miss.
 *
 * Saying a reference that the recogniser happens to cut in half — "Revelation
 * ten" landing in one window and "verse two" in the next — left neither half
 * parseable, so a reference said perfectly clearly was never detected.
 *
 * And asking for a different translation out loud did nothing at all: the
 * voice commands covered verse and chapter navigation, slides and blackout,
 * and had nothing for the translation.
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { BibleTranslation, Detection, Settings } from '../../src/shared/types'

let h: Harness
let listening = false

/*
 * Listening starts here rather than in the first test: after a failure the
 * rest of the file runs in a new worker, whose app would otherwise be deaf and
 * fail every case after it for that reason alone.
 */
test.beforeAll(async () => {
  h = await launch()
  listening = await startListening()
})
test.beforeEach(() => {
  test.skip(!listening, 'no whisper.cpp engine and model on this machine')
})
test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await h?.close()
})

/** The engine and model this machine already has, from the real profile. */
function borrowedEngine(): { binary: string; model: string } | null {
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon', 'models')
      : join(homedir(), '.config', 'autosermon', 'models')
  if (!existsSync(root)) return null
  const names = process.platform === 'win32' ? ['whisper-cli.exe', 'whisper.exe'] : ['whisper-cli', 'whisper']
  const binary = [join(root, 'bin'), root]
    .flatMap((dir) => names.map((n) => join(dir, n)))
    .find((p) => existsSync(p))
  // Only a model the app still offers; the profile may keep files it no longer lists.
  const model = ['ggml-small.bin', 'ggml-base.bin'].find((f) => existsSync(join(root, f)))
  return binary && model ? { binary, model: join(root, model) } : null
}

/**
 * Starts a real driver so pushed text travels the path a recognised line does.
 *
 * `transcribe:pushText` is refused when nothing is listening, and the point is
 * to exercise the live route through detection and the voice commands rather
 * than a one-shot helper.
 */
async function startListening(): Promise<boolean> {
  const borrowed = borrowedEngine()
  if (!borrowed) return false
  const models = join(h.userData, 'models')
  mkdirSync(models, { recursive: true })
  const local = join(models, basename(borrowed.model))
  if (!existsSync(local)) copyFileSync(borrowed.model, local)
  await invoke(h.page, 'settings:patch', {
    transcription: {
      mode: 'local',
      localBinary: borrowed.binary,
      // No microphone: every line in these tests is pushed deliberately.
      microphoneId: 'no-such-microphone'
    }
  })
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed)
  if (!usable) return false
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable.id } })
  await invoke(h.page, 'transcribe:start', 'local')
  return true
}

const program = (): Promise<{ content: { ref?: string } | null }> =>
  invoke(h.page, 'program:state')

const detections = (): Promise<Detection[]> => storeState<Detection[]>(h.page, 'detections')

/** A clean panel, so each case reads only its own detections. */
async function freshSession(): Promise<void> {
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await expect.poll(async () => (await detections()).length, { timeout: 10_000 }).toBe(0)
}
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

/** Feeds one recogniser window, as the driver does when whisper returns. */
async function say(line: string): Promise<void> {
  await invoke(h.page, 'transcribe:pushText', line, true)
  await h.page.waitForTimeout(350)
}

test('a reference split across two recogniser windows is still detected', async () => {

  // Exactly how it came out of the recogniser: the cut fell between the
  // chapter and the verse.
  await say('and then he said something else entirely')
  await say('so we turn to Revelation 10')
  await say('verse 2 Can you open Revelation 10 verse 2? No.')
  await h.page.waitForTimeout(800)

  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `nothing was detected across the split — got ${JSON.stringify(refs)}`).toContain('Revelation 10:2')
})

test('a full stop between the windows is not joined across', async () => {
  await invoke(h.page, 'transcribe:newSession')
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })

  /*
   * "…in chapter 3." followed by "16 people were there" must not become
   * 3:16. Whisper punctuates a full stop, and that is the signal.
   */
  await say('he spoke about this in Genesis chapter 3.')
  await say('16 people were there that evening.')
  await h.page.waitForTimeout(800)

  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `a phantom reference was invented across a sentence end: ${JSON.stringify(refs)}`).not.toContain(
    'Genesis 3:16'
  )
})

/**
 * A version asked for out loud is a request to the desk, read by the request
 * layer (requests/grammar.ts): it needs a verse on the screens to change, and
 * it acts when the layer is set to act rather than suggest. Each phrasing is
 * its own session, because one paragraph asking twice is one request.
 */
async function askForVersion(phrase: string, mode: 'act' | 'suggest' = 'act'): Promise<void> {
  await freshSession()
  await invoke(h.page, 'settings:patch', {
    voice: { requests: { mode, translation: true } },
    bible: { defaultTranslation: 'ZZZ' }
  })
  const verses = (await invoke<Array<{ verse: number }>>(h.page, 'bible:chapter', 'KJV', 'John', 3)).filter(
    (v) => v.verse === 16
  )
  await invoke(h.page, 'program:show', { type: 'scripture', verses, ref: 'John 3:16', translation: 'KJV' })
  await say(phrase)
}

test('asking out loud for another translation changes the one in use', async () => {
  const installed = await invoke<BibleTranslation[]>(h.page, 'bible:translations')
  const usable = installed.filter((t) => t.installed).map((t) => t.id)
  expect(usable.length, 'no translation is installed to switch to').toBeGreaterThan(0)
  const target = usable[0]

  await askForVersion(`can you give us that in ${target} please`)
  await expect
    .poll(async () => (await settings()).bible.defaultTranslation, { timeout: 5000 })
    .toBe(target)
  // The verse on the screens is re-read in it.
  expect(((await program()).content as { translation?: string } | null)?.translation).toBe(target)

  // And the Bible screen's own selector follows, rather than showing the
  // translation it was opened with.
  await expect.poll(async () => storeState<string>(h.page, 'translation'), { timeout: 5000 }).toBe(target)
})

test('the same request in the other phrasings a preacher uses', async () => {
  const target = (await invoke<BibleTranslation[]>(h.page, 'bible:translations')).find((t) => t.installed)!
  for (const phrase of [
    `switch to ${target.id}`,
    `change it to the ${target.name}`,
    `media, give us that in the ${target.name}`,
    `could we have it in ${target.id} please`
  ]) {
    await askForVersion(phrase)
    await expect
      .poll(async () => (await settings()).bible.defaultTranslation, { timeout: 5000, message: phrase })
      .toBe(target.id)
  }
})

test('with requests only suggested, asking offers the change and leaves the version alone', async () => {
  const target = (await invoke<BibleTranslation[]>(h.page, 'bible:translations')).find((t) => t.installed)!
  await askForVersion(`switch to ${target.id}`, 'suggest')
  await expect
    .poll(async () => (await storeState<Array<{ rule: string; decision: string }>>(h.page, 'requests')).find((r) => r.rule === 'translation')?.decision, { timeout: 5000 })
    .toBe('offered')
  expect((await settings()).bible.defaultTranslation).toBe('ZZZ')
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: target.id } })
})

test('a sentence that merely mentions a translation is left alone', async () => {
  const target = (await invoke<BibleTranslation[]>(h.page, 'bible:translations')).find((t) => t.installed)!
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'ZZZ' } })

  /*
   * Preaching about a translation is not an instruction to change to it. The
   * rule is length: a request is a handful of words.
   */
  await say(`and that is exactly how the verse reads when you look at it in the ${target.name}`)
  await h.page.waitForTimeout(600)
  expect(
    (await settings()).bible.defaultTranslation,
    'a sentence about a translation was treated as a command'
  ).toBe('ZZZ')

  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: target.id } })
})

test('asking for a translation that is not installed does nothing', async () => {
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  await say('I want it in the New International Version')
  await h.page.waitForTimeout(600)
  expect(
    (await settings()).bible.defaultTranslation,
    'a translation this machine does not have must not be selected'
  ).toBe('KJV')
})

test('a reference the windows cut between chapter and verse gives the verse', async () => {
  await freshSession()

  /*
   * Exactly how the recogniser cut it: "Judges four, verse one" arrived as a
   * window ending "Judges 4." and another of bare numbers. The first half is a
   * valid reference on its own — to all twenty-four verses — so the chapter
   * went to the panel and the verse that was asked for went nowhere.
   */
  await say('1. 1. 1. 1. 1. 1. Judges 4.')
  await say('1. 1. 1. 1.')
  await h.page.waitForTimeout(3500)

  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `expected the verse, got ${JSON.stringify(refs)}`).toContain('Judges 4:1')
  expect(refs, 'a whole chapter is never a card').not.toContain('Judges 4:1-24')
})

test('a chapter meant as a chapter arrives at its first verse', async () => {
  await freshSession()
  await say('please turn with me to Ruth 2.')
  /*
   * It waits to see whether a verse follows, then gives up and offers the
   * chapter — as its opening verse. A card holding twenty-three verses cannot
   * go on a screen and cannot be read in the panel; what the operator wants
   * from it is the place to start.
   */
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Ruth 2:1')
  expect((await detections()).map((d) => d.ref), 'the whole chapter is not a card').not.toContain(
    'Ruth 2:1-23'
  )
})

test('a number that is counting something does not become a verse', async () => {
  await freshSession()
  await say('he preached on that in Genesis chapter 3.')
  await say('16 people came forward that evening.')
  await h.page.waitForTimeout(3500)

  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `a headcount became scripture: ${JSON.stringify(refs)}`).not.toContain('Genesis 3:16')
  // The chapter itself is still right, and still offered — at its first verse.
  expect(refs).toContain('Genesis 3:1')
})

/*
 * Every one of these is a line the recogniser actually produced during a
 * service, with the cut where it actually fell.
 */
const REAL: Array<{ what: string; windows: string[]; want: string[]; never?: string[] }> = [
  {
    what: 'a book left dangling at the end of a window',
    windows: ['Revelations.', 'One verse one. In NKJV.'],
    want: ['Revelation 1:1']
  },
  {
    what: 'a chapter and its verse in one breath',
    windows: ["Can you open to the book? It's called Genesis One, verse one."],
    want: ['Genesis 1:1'],
    never: ['Genesis 1:1-31']
  },
  {
    what: 'a verse arriving as words in the next window',
    windows: ["It's called Genesis One", 'verse one.'],
    want: ['Genesis 1:1'],
    never: ['Genesis 1:1-31']
  },
  {
    what: 'a reference buried in the recogniser noise',
    windows: ['1. 1. 1. Judges 4.', '1. 1. 1.'],
    want: ['Judges 4:1'],
    never: ['Judges 4:1-24']
  }
]

for (const item of REAL) {
  test(`recovers ${item.what}`, async () => {
    await freshSession()
    for (const line of item.windows) await say(line)
    await h.page.waitForTimeout(3400)

    const refs = (await detections()).map((d) => d.ref)
    for (const want of item.want) {
      expect(refs, `expected ${want}, got ${JSON.stringify(refs)}`).toContain(want)
    }
    for (const never of item.never ?? []) {
      expect(refs, `${never} should have given way to the verse`).not.toContain(never)
    }
  })
}

test('a passage recalled later in the service is detected again', async () => {
  /*
   * Not a rule about repeating yourself. One utterance is read more than once
   * on the way through the detector — the line, the join with the line before,
   * and the pass that waits for a verse — so a few seconds of suppression
   * covers that echo. A preacher returning to a passage after working through
   * another book is a new event and needs the card again, because that card is
   * how it goes back on the screen.
   */
  await freshSession()
  await say('Open the book of Genesis 1 verse 1.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 10_000 })
    .toContain('Genesis 1:1')

  await say('Now turn with me to the book of Exodus 1 verse 1.')

  // Past the echo window, which is the only thing suppression is for.
  await h.page.waitForTimeout(11_000)
  const genesis = async (): Promise<Detection | undefined> => (await detections()).find((d) => d.ref === 'Genesis 1:1')
  const before = (await genesis())!.at
  expect((await detections())[0]?.ref, 'Exodus came after it').toBe('Exodus 1:1')
  await say('And back to the book of Genesis 1 verse 1.')
  /*
   * Detected again, and within two minutes the panel shows that on the card it
   * already has — refreshed and back on top — rather than stacking a copy.
   */
  await expect.poll(async () => (await genesis())?.at ?? 0, { timeout: 10_000 }).toBeGreaterThan(before)
  expect((await detections())[0]?.ref, 'the card comes back to the top').toBe('Genesis 1:1')
})

test('a passage is a passage, and a chapter is its first verse', async () => {
  /*
   * The rule has two halves and they are easy to confuse, which is how the
   * first attempt broke: it decided "whole chapter" by looking for a range
   * beginning at verse one, so every range beginning at verse one was held
   * back as an unfinished chapter and "Genesis 1:1-5" never reached the panel
   * at all — while "Genesis 1:2-5" was fine.
   */
  const detect = async (text: string): Promise<string[]> =>
    (await invoke<Array<{ ref: string }>>(h.page, 'transcribe:detect', text)).map((d) => d.ref)

  // A chapter with no verse opens at its first verse.
  expect(await detect('Judges 4')).toEqual(['Judges 4:1'])
  expect(await detect('please turn to John 2')).toEqual(['John 2:1'])
  expect(await detect('Psalm 23')).toEqual(['Psalms 23:1'])
  // Including one written out as the whole chapter.
  expect(await detect('Exodus 3:1-22')).toEqual(['Exodus 3:1'])
  expect(await detect('Genesis 1:1-31')).toEqual(['Genesis 1:1'])

  // A passage inside a chapter is left exactly as it was asked for.
  expect(await detect('Genesis 1:1-5')).toEqual(['Genesis 1:1-5'])
  expect(await detect('Genesis 1:2-5')).toEqual(['Genesis 1:2-5'])
  expect(await detect('Romans 8:28-30')).toEqual(['Romans 8:28-30'])
  expect(await detect('John 3:16-17')).toEqual(['John 3:16-17'])

  // And a single verse is still a single verse.
  expect(await detect('Romans 8:28')).toEqual(['Romans 8:28'])
  expect(await detect('Genesis 1 verse 5')).toEqual(['Genesis 1:5'])
})

test('a verse given on its own belongs to the chapter last named', async () => {
  /*
   * Preaching walks through a passage. The book and chapter are given once and
   * everything after is "verse five", "verse six" — references with the only
   * missing part being what the speaker already said. Every one was discarded.
   */
  await freshSession()
  await say('The Bible tells us in Romans chapter 8.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Romans 8:1')

  await say('And if we go to verse five of that same chapter it says those who live according to the flesh.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Romans 8:5')

  await say('Now look at verse six with me.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Romans 8:6')
})

test('a bare verse is not dragged into a chapter nobody named', async () => {
  await freshSession()
  // No chapter has been given in this session, so there is nothing to carry.
  await say('there were twelve of them, and verse five of the report said so.')
  await h.page.waitForTimeout(2000)
  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `a verse with no chapter behind it became scripture: ${JSON.stringify(refs)}`).toEqual([])
})

test('a line that names its own book is not treated as a continuation', async () => {
  await freshSession()
  await say('Turn with me to Romans chapter 8.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Romans 8:1')

  // Naming a different book means this is a new reference, not verse 2 of Romans.
  await say('Now turn to John chapter 3 verse 2.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('John 3:2')
  expect((await detections()).map((d) => d.ref)).not.toContain('Romans 8:2')
})

test('a translation named out loud is not mistaken for scripture', async () => {
  /*
   * "Let's see that in the New Living Translation" came back as Hebrews 11:5 at
   * eighty-one per cent — that verse says "translated" three times, and the
   * word is rare enough to carry a match on its own. With Auto live on, naming
   * a translation put a verse about Enoch in front of the congregation.
   */
  await freshSession()
  await invoke(h.page, 'settings:patch', {
    bible: { paraphrase: { enabled: true, strict: true, threshold: 60 } }
  })
  for (const line of [
    "Let's see that in the New Living Translation.",
    'Let us read that in the King James.',
    'I am reading from the ESV this morning.'
  ]) {
    await say(line)
  }
  await h.page.waitForTimeout(2500)
  const refs = (await detections()).map((d) => d.ref)
  expect(refs, `naming a translation raised scripture: ${JSON.stringify(refs)}`).toEqual([])
})

test('a verse spoken as its own sentence still joins its chapter', async () => {
  /*
   * "So they use Zechariah chapter four. Verse six, God is telling us here." is
   * how a reference is actually given, and the recogniser puts a full stop
   * where the speaker drew breath. The chapter was found and the verse thrown
   * away, so the operator got Zechariah 4:1 for a sentence naming 4:6.
   */
  await freshSession()
  await say('So they use Zechariah chapter 4. Verse 6, God is telling us here.')
  await expect
    .poll(async () => (await detections()).map((d) => d.ref), { timeout: 8000 })
    .toContain('Zechariah 4:6')
})

test('Auto live carries what was read out, and only a sure paraphrase', async () => {
  /*
   * Confidence does not sort good paraphrases from bad across the range —
   * measured over a recorded service the genuine ones scored 94, 79, 76 and 75
   * while the wrong ones scored 78, 77 and 75. So the bar is not set to catch
   * as many as possible; it is set high enough that the few which do go out on
   * their own are right. At 85 over that service every paraphrase reaching the
   * screen belonged there, and the rest stayed in the panel to be chosen.
   */
  await freshSession()
  await invoke(h.page, 'settings:patch', {
    bible: {
      general: { autoLiveThreshold: 85 },
      paraphrase: { enabled: true, strict: true, threshold: 60 }
    }
  })
  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } }
    }).__STORE__
    store.getState().setAutoLive(true)
  })
  await invoke(h.page, 'program:clear')

  // A reference read aloud is a fact: it goes up whatever the bar says.
  await say('Please turn with me to John 3 verse 16.')
  await expect
    .poll(async () => (await program()).content?.ref ?? '', { timeout: 10_000 })
    .toBe('John 3:16')

  /*
   * Now a paraphrase under the bar. It must reach the panel and stop there —
   * the operator can still choose it, but the congregation is not shown a
   * guess.
   */
  await invoke(h.page, 'program:clear')
  await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()

  const before = (await detections()).length
  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: {
        getState: () => { handleEvent: (e: unknown) => void }
      }
    }).__STORE__
    store.getState().handleEvent({
      type: 'transcription:detection',
      detection: {
        id: 'spec-low',
        kind: 'paraphrase',
        ref: 'Exodus 32:29',
        translation: 'KJV',
        confidence: 78,
        sourceText: 'every mountain',
        verses: [
          {
            ref: 'Exodus 32:29',
            bookIndex: 2,
            book: 'Exodus',
            chapter: 32,
            verse: 29,
            text: 'placeholder',
            translation: 'KJV'
          }
        ],
        at: Date.now()
      }
    })
  })

  await expect.poll(async () => (await detections()).length, { timeout: 5000 }).toBe(before + 1)
  expect(
    (await program()).content,
    'a paraphrase under the bar must not reach the congregation on its own'
  ).toBeNull()

  // And one over the bar does go.
  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { handleEvent: (e: unknown) => void } }
    }).__STORE__
    store.getState().handleEvent({
      type: 'transcription:detection',
      detection: {
        id: 'spec-high',
        kind: 'paraphrase',
        ref: 'Psalms 114:3',
        translation: 'KJV',
        confidence: 94,
        sourceText: 'the sea saw it and fled',
        verses: [
          {
            ref: 'Psalms 114:3',
            bookIndex: 19,
            book: 'Psalms',
            chapter: 114,
            verse: 3,
            text: 'placeholder',
            translation: 'KJV'
          }
        ],
        at: Date.now()
      }
    })
  })
  await expect
    .poll(async () => (await program()).content?.ref ?? '', { timeout: 10_000 })
    .toBe('Psalms 114:3')

  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } }
    }).__STORE__
    store.getState().setAutoLive(false)
  })
  await invoke(h.page, 'program:clear')
})
