/**
 * Text import templates: one engine for every way in.
 *
 * Quick import, New song, the template editor's preview and the AI slide
 * builder all end in `slidesFromTemplate`. A template's "Available layouts"
 * and its Scripture settings have to be honoured whichever processing mode
 * made the drafts: they used to apply only to the AI path, so a Simple,
 * Regex or JavaScript template ignored half of what its editor offers.
 */
import { describe, expect, it } from 'vitest'
import { builtInTemplates } from '../../src/shared/defaults'
import type { Slide, TextTemplate, Verse } from '../../src/shared/types'
import {
  chooseLayout,
  slidesFromTemplate,
  templateDrafts,
  type ScriptRunner,
  type ScriptureSource
} from '../../src/main/services/text-templates'

const base = (patch: Partial<TextTemplate>): TextTemplate => ({ ...builtInTemplates()[0], layouts: [1], ...patch })

const boxes = (slide: Slide): string[] => slide.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : []))

const noScript: ScriptRunner = async () => {
  throw new Error('no script should run')
}

const john316: Verse[] = [
  { ref: 'John 3:16', bookIndex: 43, book: 'John', chapter: 3, verse: 16, text: 'For God so loved the world', translation: 'KJV' },
  { ref: 'John 3:17', bookIndex: 43, book: 'John', chapter: 3, verse: 17, text: 'For God sent not his Son', translation: 'KJV' }
]

const bible: ScriptureSource = {
  parse: (text) =>
    /^John 3:16/.test(text) ? [{ book: 'John', bookIndex: 43, chapter: 3, verse: 16, endVerse: 17 }] : [],
  verses: () => john316,
  defaultTranslation: () => 'KJV'
}

describe('available layouts', () => {
  it('picks the largest layout the template allows that the slide has lines for', () => {
    expect(chooseLayout([1, 2, 3], 5)).toBe(3)
    expect(chooseLayout([1, 2, 3], 2)).toBe(2)
    expect(chooseLayout([2, 4], 1)).toBe(2)
    expect(chooseLayout([], 4)).toBe(1)
  })

  const lyrics = 'one\ntwo\nthree\nfour'

  it('splits a Simple template slide into the boxes it allows', async () => {
    const one = await slidesFromTemplate(lyrics, base({ layouts: [1] }), { runScript: noScript, bible: null })
    expect(boxes(one.slides[0])).toEqual(['one\ntwo\nthree\nfour'])

    const two = await slidesFromTemplate(lyrics, base({ layouts: [1, 2] }), { runScript: noScript, bible: null })
    expect(boxes(two.slides[0])).toEqual(['one\ntwo', 'three\nfour'])

    const four = await slidesFromTemplate(lyrics, base({ layouts: [4] }), { runScript: noScript, bible: null })
    expect(boxes(four.slides[0])).toEqual(['one', 'two', 'three', 'four'])
  })

  it('splits a Regex template slide the same way', async () => {
    const out = await slidesFromTemplate(
      `---\n${lyrics}`,
      base({ processing: 'regex', regex: '^---$', layouts: [1, 2] }),
      { runScript: noScript, bible: null }
    )
    expect(out.slides).toHaveLength(1)
    expect(boxes(out.slides[0])).toEqual(['one\ntwo', 'three\nfour'])
  })

  it('splits a JavaScript template slide the same way', async () => {
    const runScript: ScriptRunner = async (_source, text) => [text]
    const out = await slidesFromTemplate(lyrics, base({ processing: 'javascript', javascript: 'ignored', layouts: [1, 2] }), {
      runScript,
      bible: null
    })
    expect(boxes(out.slides[0])).toEqual(['one\ntwo', 'three\nfour'])
  })
})

describe('scripture options', () => {
  const settings = (patch: Partial<TextTemplate['scripture']>): TextTemplate['scripture'] => ({
    autoLoad: true,
    translation: 'KJV',
    verseNumbers: 'superscript',
    ...patch
  })

  it('leaves a reference as it is typed when auto-load is off', async () => {
    const out = await slidesFromTemplate('John 3:16', base({ scripture: settings({ autoLoad: false }) }), {
      runScript: noScript,
      bible
    })
    expect(out.slides[0].kind).not.toBe('scripture')
    expect(boxes(out.slides[0])).toEqual(['John 3:16'])
  })

  it('loads the passage for a Simple template, with the verse numbers the template chose', async () => {
    const cases: Array<[TextTemplate['scripture']['verseNumbers'], string]> = [
      ['superscript', '¹⁶For God so loved the world ¹⁷For God sent not his Son'],
      ['inline', '16 For God so loved the world 17 For God sent not his Son'],
      ['hidden', 'For God so loved the world For God sent not his Son']
    ]
    for (const [style, expected] of cases) {
      const out = await slidesFromTemplate('John 3:16', base({ scripture: settings({ verseNumbers: style }) }), {
        runScript: noScript,
        bible
      })
      expect(out.slides[0].kind).toBe('scripture')
      expect(out.slides[0].scripture).toEqual({ ref: 'John 3:16', translation: 'KJV' })
      expect(boxes(out.slides[0])).toEqual([expected])
    }
  })

  it('uses the template translation, and the app default when the template names none', async () => {
    const asked: string[] = []
    const watching: ScriptureSource = {
      ...bible,
      verses: (translation) => {
        asked.push(translation)
        return john316
      },
      defaultTranslation: () => 'NIV'
    }
    await slidesFromTemplate('John 3:16', base({ scripture: settings({ translation: 'ESV' }) }), { runScript: noScript, bible: watching })
    await slidesFromTemplate('John 3:16', base({ scripture: settings({ translation: '' }) }), { runScript: noScript, bible: watching })
    expect(asked).toEqual(['ESV', 'NIV'])
  })

  it('applies to the lines of a JavaScript or Regex template, not only to paragraphs', async () => {
    const js = await slidesFromTemplate(
      'ignored',
      base({ processing: 'javascript', javascript: 'x', scripture: settings({}) }),
      { runScript: async () => ['Welcome', 'John 3:16'], bible }
    )
    expect(js.slides.map((s) => s.kind)).toEqual(['text', 'scripture'])

    const regex = await slidesFromTemplate(
      'Reading:\nJohn 3:16\n\nPrayer:\nLet us pray',
      base({ processing: 'regex', regex: '^\\w+:$', scripture: settings({}) }),
      { runScript: noScript, bible }
    )
    expect(regex.slides.map((s) => s.kind)).toEqual(['scripture', 'text'])
  })

  it('keeps text that merely mentions a reference as text', async () => {
    const out = await slidesFromTemplate('We will read John 3:16 together', base({ scripture: settings({}) }), {
      runScript: noScript,
      bible
    })
    expect(out.slides[0].kind).not.toBe('scripture')
  })
})

describe('processing modes', () => {
  it('splits a Simple template by line, sentence and every N lines', async () => {
    const lines = await templateDrafts('a\nb\n\nc', base({ simpleSplit: 'line' }), noScript)
    expect(lines.drafts.map((d) => d.text)).toEqual(['a', 'b', 'c'])

    const sentences = await templateDrafts('Hello there. How are you? Fine!', base({ simpleSplit: 'sentence' }), noScript)
    expect(sentences.drafts.map((d) => d.text)).toEqual(['Hello there.', 'How are you?', 'Fine!'])

    const every = await templateDrafts('1\n2\n3\n4\n5', base({ simpleSplit: 'everyN', everyN: 2 }), noScript)
    expect(every.drafts.map((d) => d.text)).toEqual(['1\n2', '3\n4', '5'])
  })

  it('reads section names in a Regex template as groups, and other markers as titles', async () => {
    const out = await templateDrafts(
      'Verse 1\nline one\nline two\n\nChorus\nsing it\nPoint 2:\nmake the point\n---\nafter the rule',
      base({ processing: 'regex', regex: '^(Verse|Chorus)\\s*\\d*$|^Point \\d+:$|^---$' }),
      noScript
    )
    expect(out.drafts).toEqual([
      { text: 'line one\nline two', group: 'Verse 1' },
      { text: 'sing it', group: 'Chorus' },
      { text: 'make the point', title: 'Point 2' },
      { text: 'after the rule' }
    ])
  })

  it('stops a Regex template whose pattern runs away, and splits by paragraph instead', async () => {
    // A natural pattern for label lines, and one that backtracks for minutes on a line of a song.
    const runaway = base({ name: 'Labels', processing: 'regex', regex: '^(\\w+\\s?)+:$' })
    const song = 'Amazing grace how sweet the sound that saved a wretch like me\n\nI once was lost but now am found'
    const started = Date.now()
    const out = await templateDrafts(song, runaway, noScript)
    expect(Date.now() - started).toBeLessThan(1500)
    expect(out.drafts.map((d) => d.text)).toEqual([
      'Amazing grace how sweet the sound that saved a wretch like me',
      'I once was lost but now am found'
    ])
    expect(out.warning).toBe('Labels: The pattern ran longer than 1 second and was stopped. Split by paragraph instead.')

    // The next template is matched as before: the stopped thread took nothing else with it.
    const after = await templateDrafts('Verse 1\nline one\n\nChorus\nsing it', base({ processing: 'regex', regex: '^(Verse|Chorus)\\s*\\d*$' }), noScript)
    expect(after.warning).toBeUndefined()
    expect(after.drafts).toEqual([
      { text: 'line one', group: 'Verse 1' },
      { text: 'sing it', group: 'Chorus' }
    ])
  })

  it('matches several Regex templates asked for at once, each by its own pattern', async () => {
    const [verses, points] = await Promise.all([
      templateDrafts('Verse 1\nline one', base({ processing: 'regex', regex: '^Verse \\d+$' }), noScript),
      templateDrafts('Point 1:\nmake it', base({ processing: 'regex', regex: '^Point \\d+:$' }), noScript)
    ])
    expect(verses.drafts).toEqual([{ text: 'line one', group: 'Verse 1' }])
    expect(points.drafts).toEqual([{ text: 'make it', title: 'Point 1' }])
  })

  it('falls back to paragraphs, and says why, when a script fails or returns nothing', async () => {
    const failing = await templateDrafts('one\n\ntwo', base({ processing: 'javascript', javascript: 'boom' }), async () => {
      throw new Error('boom is not defined')
    })
    expect(failing.drafts.map((d) => d.text)).toEqual(['one', 'two'])
    expect(failing.warning).toMatch(/boom is not defined/)
    expect(failing.warning).toMatch(/Split by paragraph instead/)

    const empty = await templateDrafts('one\n\ntwo', base({ processing: 'javascript', javascript: 'x' }), async () => [])
    expect(empty.drafts).toHaveLength(2)
    expect(empty.warning).toMatch(/returned no slides/)
  })

  it('takes strings, and records with a group, title and highlights, from a script', async () => {
    const out = await templateDrafts('x', base({ processing: 'javascript', javascript: 'x' }), async () => [
      'plain',
      { text: 'Grace', group: 'Verse 1', title: 'First', highlights: ['Grace'] },
      { nothing: true },
      42
    ])
    expect(out.drafts).toEqual([{ text: 'plain' }, { text: 'Grace', group: 'Verse 1', title: 'First', highlights: ['Grace'] }])
  })

  it('gives no slides for empty text', async () => {
    const out = await slidesFromTemplate('  \n ', base({}), { runScript: noScript, bible: null })
    expect(out.slides).toEqual([])
  })
})
