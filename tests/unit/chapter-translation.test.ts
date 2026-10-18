/**
 * The chapter browser across a change of translation.
 *
 * Switching translation read the chapter again with the selection back on the
 * verse last looked up (or verse 1), so with John 3:16 up the next ↓ put 3:2
 * on every screen. And a translation changed anywhere but the browser's own
 * picker — the preacher naming a version, a spoken request, another window —
 * left the rows in the old one while the header said the new, and the next
 * arrow press put the old version up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Settings, Verse } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'

/** John 3 in two translations; the second leaves verse 16 out, to show the selection moving to the next. */
const john3 = (translation: string): Verse[] => {
  const out: Verse[] = []
  for (let n = 1; n <= 36; n++) {
    if (translation === 'GAP' && n === 16) continue
    out.push({ ref: `John 3:${n}`, bookIndex: 43, book: 'John', chapter: 3, verse: n, text: `${translation} ${n}`, translation })
  }
  return out
}

const settingsWith = (defaultTranslation: string): Settings =>
  ({
    ui: { thumbWidth: 200, view: 'grid' },
    bible: { defaultTranslation, searchMode: 'offline', updateHistory: true, lastChapter: 'John 3' }
  }) as unknown as Settings

let chapters: string[] = []
let shown: Array<{ ref: string; translation?: string }> = []
let saved: Settings

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(async () => {
  chapters = []
  shown = []
  saved = settingsWith('KJV')
  ;(globalThis as unknown as { window: unknown }).window = {
    autosermon: {
      'bible:parseRef': async (text: string) => {
        const m = /^(\w+) (\d+)(?::(\d+))?$/.exec(text)
        return m ? [{ book: m[1], bookIndex: 43, chapter: Number(m[2]), ...(m[3] ? { verse: Number(m[3]) } : {}) }] : []
      },
      'bible:chapter': async (translation: string) => {
        chapters.push(translation)
        return john3(translation)
      },
      'settings:patch': async (patch: { bible?: Partial<Settings['bible']> }) => {
        saved = { ...saved, bible: { ...saved.bible, ...patch.bible } }
        return saved
      },
      'program:show': async (content: { ref: string; translation?: string }) => {
        shown.push({ ref: content.ref, translation: content.translation })
      }
    }
  }
  useStore.setState({
    settings: saved,
    translation: 'KJV',
    verseTab: 'bible',
    program: { ...useStore.getState().program, content: null }
  })
  await useStore.getState().loadChapter('John 3')
  // Walked down to 3:16 with the arrows, and 3:16 up.
  useStore.getState().setCurrentVerse(15)
  const v16 = useStore.getState().chapterVerses[15]!
  useStore.setState({
    program: { ...useStore.getState().program, content: { type: 'scripture', verses: [v16], ref: v16.ref, translation: 'KJV' } }
  })
  chapters = []
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('changing translation in the chapter browser', () => {
  it('keeps the selection on the verse it was on, and ↓ puts the next one up in the new translation', async () => {
    await useStore.getState().setTranslation('NIV')
    expect(chapters).toEqual(['NIV'])
    const st = useStore.getState()
    expect(st.chapterVerses[st.currentVerseIndex]).toMatchObject({ verse: 16, translation: 'NIV' })
    st.moveVerse(1)
    expect(shown).toEqual([{ ref: 'John 3:17', translation: 'NIV' }])
  })

  it('goes on to the next verse where the new translation leaves that one out', async () => {
    await useStore.getState().setTranslation('GAP')
    const st = useStore.getState()
    expect(st.chapterVerses[st.currentVerseIndex]).toMatchObject({ verse: 17, translation: 'GAP' })
  })

  it('reads the chapter again when the translation is changed from elsewhere, keeping the verse', async () => {
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settingsWith('NLT') })
    await settle()
    expect(chapters).toEqual(['NLT'])
    const st = useStore.getState()
    expect(st.translation).toBe('NLT')
    expect(st.chapterVerses[st.currentVerseIndex]).toMatchObject({ verse: 16, translation: 'NLT' })
  })

  it('does not read it again for a change to another setting, or for the picker’s own change', async () => {
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settingsWith('KJV') })
    await settle()
    expect(chapters).toEqual([])
    await useStore.getState().setTranslation('NIV')
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settingsWith('NIV') })
    await settle()
    expect(chapters).toEqual(['NIV'])
  })

  it('reads again the chapter still on its way rather than the one it is leaving', async () => {
    const leaving = useStore.getState().loadChapter('John 4:2')
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settingsWith('NLT') })
    await leaving
    await settle()
    expect(useStore.getState().bibleRef).toBe('John 4:2')
    expect(useStore.getState().currentVerseIndex).toBe(1)
    expect(chapters.at(-1)).toBe('NLT')
  })

  it('keeps the verse a chapter on its way was asked to keep, as following the live verse asks', async () => {
    const following = useStore.getState().loadChapter('John 3', { keepVerse: 20 })
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settingsWith('GAP') })
    await following
    await settle()
    const st = useStore.getState()
    expect(chapters.at(-1)).toBe('GAP')
    expect(st.chapterVerses[st.currentVerseIndex]).toMatchObject({ verse: 20, translation: 'GAP' })
  })
})

describe('opening a chapter at a verse', () => {
  it('finds the verse by its number where the translation leaves one out before it', async () => {
    useStore.setState({ translation: 'GAP' })
    await useStore.getState().loadChapter('John 3:20')
    const st = useStore.getState()
    expect(st.chapterVerses[st.currentVerseIndex]).toMatchObject({ verse: 20, translation: 'GAP' })
  })

  it('goes on to the next where it leaves that verse out, and to the last past the end', async () => {
    useStore.setState({ translation: 'GAP' })
    await useStore.getState().loadChapter('John 3:16')
    expect(useStore.getState().chapterVerses[useStore.getState().currentVerseIndex]?.verse).toBe(17)
    await useStore.getState().loadChapter('John 3:99')
    expect(useStore.getState().chapterVerses[useStore.getState().currentVerseIndex]?.verse).toBe(36)
  })
})
