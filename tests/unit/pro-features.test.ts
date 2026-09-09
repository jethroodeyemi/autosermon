/**
 * The three things the Pro plan was sold on.
 *
 * All three were advertised and none existed: a sermon recap deck, an advanced
 * summary export, and "HD" slide images that every plan already got at the same
 * resolution. These cover the two that are pure functions; the third is a
 * render size, checked where the export happens.
 */
import { describe, expect, it } from 'vitest'
import type { AiNote, Detection, Slide, TranscriptSession, Verse } from '../../src/shared/types'
import { toSummary } from '../../src/main/services/transcription/sessions'
import { recapSlides } from '../../src/main/services/ai/recap'

const verse = (ref: string, text: string): Verse => ({
  ref,
  bookIndex: 45,
  book: 'Romans',
  chapter: 8,
  verse: 28,
  text,
  translation: 'KJV'
})

const note = (type: AiNote['type'], text: string): AiNote => ({
  id: `n-${type}-${text.slice(0, 6)}`,
  text,
  type,
  at: 0,
  starred: false,
  shared: false
})

const detection = (ref: string, text: string, said: string): Detection => ({
  id: `d-${ref}`,
  kind: 'paraphrase',
  ref,
  verses: [verse(ref, text)],
  confidence: 84,
  sourceText: said,
  at: 0,
  starred: false,
  read: false,
  wentLive: false
})

const session = (over: Partial<TranscriptSession> = {}): TranscriptSession => ({
  id: 's1',
  startedAt: Date.UTC(2026, 0, 4, 10, 0, 0),
  endedAt: Date.UTC(2026, 0, 4, 10, 35, 0),
  title: 'Nothing Is Wasted',
  lines: [
    { id: 'l1', t: 12, text: 'Turn with me to Romans.', final: true },
    { id: 'l2', t: 40, text: 'Nothing in your life is wasted.', final: true }
  ],
  detections: [
    detection('Romans 8:28', 'And we know that all things work together for good', 'God works all things together')
  ],
  notes: [
    note('point', 'God wastes nothing'),
    note('quote', 'Nothing in your life is wasted'),
    note('application', 'Name one thing you thought was wasted')
  ],
  ...over
})

describe('service summary export', () => {
  it('leads with the sermon, then the outline, scripture and transcript', () => {
    const out = toSummary(session())
    expect(out.startsWith('# Nothing Is Wasted')).toBe(true)
    for (const heading of ['## Outline', '## Quotes', '## Application', '## Scripture', '## Transcript']) {
      expect(out, heading).toContain(heading)
    }
    // The order matters: this is a document someone files, not a data dump.
    expect(out.indexOf('## Outline')).toBeLessThan(out.indexOf('## Scripture'))
    expect(out.indexOf('## Scripture')).toBeLessThan(out.indexOf('## Transcript'))
  })

  it('carries the verse text and what the preacher actually said', () => {
    const out = toSummary(session())
    expect(out).toContain('Romans 8:28')
    expect(out).toContain('all things work together for good')
    expect(out, 'the paraphrase is why the verse was raised').toContain('God works all things together')
  })

  it('names each reference once, however often it came up', () => {
    const twice = session({
      detections: [
        detection('Romans 8:28', 'a', 'first time'),
        detection('Romans 8:28', 'a', 'second time'),
        detection('John 3:16', 'b', 'another')
      ]
    })
    const out = toSummary(twice)
    expect(out.split('### Romans 8:28').length - 1).toBe(1)
    expect(out).toContain('### John 3:16')
  })

  it('is still a document when the service produced no notes', () => {
    const bare = session({ notes: [], detections: [] })
    const out = toSummary(bare)
    expect(out).toContain('# Nothing Is Wasted')
    expect(out).toContain('## Transcript')
    expect(out).not.toContain('## Outline')
  })
})

describe('sermon recap slides', () => {
  const plain = { polish: async (): Promise<string[] | null> => null }

  const pointText = (slides: Slide[]): string =>
    slides
      .flatMap((s) => s.layers.filter((l) => l.kind === 'text').map((l) => (l.kind === 'text' ? l.text : '')))
      .join('\n')

  it('builds a deck from the points and the verses the service produced', async () => {
    const slides = await recapSlides(session(), plain)
    const text = slides
      .flatMap((s) => s.layers.filter((l) => l.kind === 'text').map((l) => (l.kind === 'text' ? l.text : '')))
      .join('\n')

    expect(slides.length, 'a title, the points, and a slide per verse').toBeGreaterThanOrEqual(3)
    expect(text).toContain('Nothing Is Wasted')
    expect(text).toContain('God wastes nothing')
    expect(text).toContain('Romans 8:28')
  })

  it('uses the polished wording when a model is available', async () => {
    const slides = await recapSlides(session(), {
      polish: async () => ['Nothing is ever wasted']
    })
    const text = slides
      .flatMap((s) => s.layers.filter((l) => l.kind === 'text').map((l) => (l.kind === 'text' ? l.text : '')))
      .join('\n')
    expect(text).toContain('Nothing is ever wasted')
  })

  it('falls back to the original points when the model fails', async () => {
    const slides = await recapSlides(session(), {
      polish: async () => {
        throw new Error('provider down')
      }
    })
    const text = slides
      .flatMap((s) => s.layers.filter((l) => l.kind === 'text').map((l) => (l.kind === 'text' ? l.text : '')))
      .join('\n')
    // A church offline on a Sunday still gets the deck.
    expect(text).toContain('God wastes nothing')
  })

  /*
   * The deck goes on the wall like every other slide, and nothing between the
   * note and the screen cleans one up: the polish prompt is told to keep the
   * preacher's vocabulary, and a church with no model configured gets the
   * original text. The projection already carried this line once.
   */
  it('leaves out a note the app judged unfit for a screen', async () => {
    const mangled = session({
      notes: [
        { ...note('point', 'His shot. Who not thank this barrier?'), screenable: false },
        note('point', 'God wastes nothing')
      ]
    })
    const text = pointText(await recapSlides(mangled, plain))
    expect(text).not.toContain('Who not thank this barrier')
    expect(text).toContain('God wastes nothing')
  })

  it('does not let one eat a slot a real point could have had', async () => {
    // Six points earn a slide and they are taken in order.
    const seven = session({
      notes: [
        { ...note('point', 'Lord in heaven has said,'), screenable: false },
        ...['one', 'two', 'three', 'four', 'five', 'six'].map((n) => note('point', `Point ${n}`))
      ]
    })
    const text = pointText(await recapSlides(seven, plain))
    expect(text).toContain('Point six')
    expect(text).not.toContain('Lord in heaven has said')
  })

  it('answers with nothing when there is nothing to recap', async () => {
    const empty = await recapSlides(session({ notes: [], detections: [] }), plain)
    expect(empty, 'a deck of blank slides is worse than none').toEqual([])
  })
})
