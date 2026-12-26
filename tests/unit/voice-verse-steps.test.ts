/**
 * "Next verse" and "next chapter" by voice at the end of a book.
 *
 * The Bible store reads a chapter past a book's last as the last one, so
 * "next verse" at Matthew 28:20 put Matthew 28:1 up, labelled 29:1, and the
 * "end of the book" note never came. The store here clamps the same way.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ServiceContext } from '../../src/main/context'
import type { ProgramContent, Verse, VerseRef } from '../../src/shared/types'
import { defaultSettings } from '@shared/defaults'
import { setLanguage, type Messages } from '@shared/i18n'
import { createVoiceCommands } from '../../src/main/services/transcription/voice'

/** Matthew 27 (66 verses) and 28 (20), and nothing past it: the last chapter. */
const CHAPTERS: Record<number, number> = { 27: 66, 28: 20 }
const verse = (chapter: number, n: number): Verse =>
  ({ book: 'Matthew', bookIndex: 40, chapter, verse: n, text: `Matthew ${chapter}:${n}`, ref: `Matthew ${chapter}:${n}`, translation: 'KJV' }) as Verse

const rig = (up: Verse): { shown: ProgramContent[]; toasts: string[]; say: (text: string) => boolean } => {
  const shown: ProgramContent[] = []
  const toasts: string[] = []
  let content: ProgramContent = { type: 'scripture', verses: [up], ref: up.ref, translation: 'KJV' } as ProgramContent
  const settings = defaultSettings()
  settings.hotkeys.voiceSlideControl = { key: '', enabled: true }
  const ctx = {
    settings: () => settings,
    toast: (_kind: string, text: string) => void toasts.push(text),
    services: {
      bible: {
        verses: (_t: string, ref: VerseRef) => {
          // As the store does: the chapter clamped to the book's last.
          const chapter = Math.max(1, Math.min(28, ref.chapter))
          const n = ref.verse ?? 1
          return n >= 1 && n <= (CHAPTERS[chapter] ?? 0) ? [{ ...verse(chapter, n), ...(up.localBook && { localBook: up.localBook }) }] : []
        }
      },
      program: {
        state: () => ({ content }),
        show: (next: ProgramContent) => {
          content = next
          shown.push(next)
          return true
        }
      }
    }
  } as unknown as ServiceContext
  const voice = createVoiceCommands(ctx)
  return { shown, toasts, say: (text) => voice.handle(text) }
}

const refOf = (c: ProgramContent | undefined): string | undefined => (c?.type === 'scripture' ? c.ref : undefined)

describe('voice steps at the end of a book', () => {
  it('next verse at the last verse stays put and says so', () => {
    const r = rig(verse(28, 20))
    expect(r.say('next verse')).toBe(true)
    expect(r.shown).toEqual([])
    expect(r.toasts).toContain('Already at the end of the book.')
  })

  it('next verse at the end of a chapter goes on into the next one', () => {
    const r = rig(verse(27, 66))
    r.say('next verse')
    expect(refOf(r.shown[0])).toBe('Matthew 28:1')
  })

  it('next chapter in the last chapter stays put and says so', () => {
    const r = rig(verse(28, 5))
    r.say('next chapter')
    expect(r.shown).toEqual([])
    expect(r.toasts).toContain('No further chapters in this book.')
  })
})

describe('what the operator is told', () => {
  afterEach(() => setLanguage('en', {}))

  it('is in the language the app is in now, and names the book as the Bible does', () => {
    const up = { ...verse(28, 5), localBook: 'Mateo' }
    const r = rig(up)
    const es = JSON.parse(readFileSync('resources/locales/es.json', 'utf8')) as Messages
    setLanguage('es', es)
    r.say('next verse')
    expect(r.toasts.at(-1)).toBe((es['Voice: {label}'] as string).replace('{label}', es['next verse'] as string))
    r.say('go to verse 60')
    expect(r.toasts.at(-2)).toBe((es['{book} {chapter} has no verse {number}.'] as string).replace('{book}', 'Mateo').replace('{chapter}', '28').replace('{number}', '60'))
  })
})
