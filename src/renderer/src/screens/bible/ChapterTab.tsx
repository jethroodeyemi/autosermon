/**
 * The Bible tab: the chapter browser.
 *
 * A reference form loads a chapter, the browse popover drills books ->
 * chapters -> verses, and the verse list is keyboard-driven so an operator can
 * walk a passage with the arrow keys and send with Enter.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { BibleTranslation, Verse } from '@shared/types'
import { Button, Empty, cx, useMenu, useToast } from '@/components/ui'
import { useStore, withBookName } from '@/store'
import { BrowsePopover } from './BrowsePopover'
import { VerseCard, useVerseActions, verseMenuItems } from './VerseCard'
import { onScreen } from '@/lib/live'
import { dialogOpen, inModalDialog } from '@/lib/typing'
import s from './bible.module.css'

export interface ChapterTabProps {
  translations: BibleTranslation[]
  /** True while the installed list is still being read. */
  loading: boolean
}

/** "Numbers 28:5" -> { book: "Numbers", chapter: 28 } for the browse columns. */
const splitRef = (ref: string): { book: string; chapter: number } => {
  const m = /^\s*((?:[1-3]\s*)?[A-Za-z][A-Za-z\s.]*?)\s*(\d+)?\s*(?::\s*\d+)?\s*$/.exec(ref)
  return { book: (m?.[1] ?? ref).trim(), chapter: Number(m?.[2] ?? 1) || 1 }
}

export const ChapterTab: React.FC<ChapterTabProps> = ({ translations, loading }) => {
  const translation = useStore((st) => st.translation)
  const bibleRef = useStore((st) => st.bibleRef)
  const setBibleRef = useStore((st) => st.setBibleRef)
  const loadChapter = useStore((st) => st.loadChapter)
  const chapterVerses = useStore((st) => st.chapterVerses)
  const currentVerseIndex = useStore((st) => st.currentVerseIndex)
  const setCurrentVerse = useStore((st) => st.setCurrentVerse)
  const moveVerse = useStore((st) => st.moveVerse)
  const settings = useStore((st) => st.settings)
  const setOverlay = useStore((st) => st.setOverlay)
  /*
   * The program as the two things this tab reads from it, not whole: it is
   * a new object on every slide change, and a chapter is up to 176 cards.
   * What is showing (for the green), and the verse the program holds (for
   * "Follow live verse"), each as text.
   */
  const showingRefs = useStore((st) => {
    const content = onScreen(st.program)
    return content?.type === 'scripture' ? [content.ref, ...content.verses.map((v) => v.ref)].join('\u0000') : ''
  })
  const programVerse = useStore((st) =>
    st.program.content?.type === 'scripture' ? (st.program.content.verses[0]?.ref ?? null) : null
  )
  const programVerseNumber = useStore((st) =>
    st.program.content?.type === 'scripture' ? (st.program.content.verses[0]?.verse ?? null) : null
  )
  const showing = useMemo(() => new Set(showingRefs ? showingRefs.split('\u0000') : []), [showingRefs])

  const actions = useVerseActions()
  const { menu, openAt } = useMenu()
  const { push } = useToast()
  const [draft, setDraft] = useState(bibleRef)
  const [refError, setRefError] = useState<string | null>(null)
  const [browseOpen, setBrowseOpen] = useState(false)
  const currentRef = useRef<HTMLElement>(null)

  const general = settings?.bible.general
  const installed = useMemo(() => translations.filter((t) => t.installed), [translations])
  const missing = !loading && installed.length > 0 && !installed.some((t) => t.id === translation)
  const noneInstalled = !loading && translations.length > 0 && installed.length === 0

  useEffect(() => setDraft(bibleRef), [bibleRef])

  /* -------------------------------------------------- load a reference */

  /*
   * The cursor goes to the verse by its number, not its place in the list.
   * A translation that leaves verses out has fewer rows than numbers —
   * Matthew 18 without 18:11 — so "Matthew 18:12" as row 11 was 18:13, and
   * Enter sent it. Where the verse itself is left out, the one after it.
   */
  const load = async (ref: string, verse?: number): Promise<void> => {
    const wanted = ref.trim()
    if (!wanted) return
    setRefError(null)
    try {
      // A book on its own opens at its first chapter.
      const asked = /\d/.test(wanted) ? wanted : `${wanted} 1`
      const parsed = await window.autosermon['bible:parseRef'](asked)
      if (!parsed[0]) {
        setRefError(`“${wanted}” is not a valid reference. Try “John 3” or “Psalm 23:1”.`)
        return
      }
      const keepVerse = verse ?? (parsed[0].verse > 0 ? parsed[0].verse : undefined)
      await loadChapter(asked, keepVerse === undefined ? undefined : { keepVerse })
      // The book written out, even when the chapter was already the one open.
      setDraft(useStore.getState().bibleRef)
    } catch (err) {
      setRefError(err instanceof Error ? err.message : String(err))
    }
  }

  /* ------------------------- scroll the current verse into view -------- */

  /*
   * A verse asked for, or a chapter just opened, goes to the top of the list
   * as far as it scrolls: Revelation 22:11 looked up sat at the bottom edge,
   * under the ten verses before it (8 Oct). A step through the chapter moves
   * only as far as it must. A verse asked for arrives with its chapter, read
   * again even when it is the one showing, so "opened" covers both.
   */
  const lastChapter = useRef(chapterVerses)
  useEffect(() => {
    const opened = lastChapter.current !== chapterVerses
    lastChapter.current = chapterVerses
    currentRef.current?.scrollIntoView({ block: opened ? 'start' : 'nearest' })
  }, [currentVerseIndex, chapterVerses])

  /**
   * "Follow live verse in Bible tab": chase whatever the output is showing.
   * Only a *change* of live reference moves the cursor, so the operator can
   * still walk the chapter by hand while a verse stays on screen.
   *
   * Read from the program rather than from the detections, so it is right
   * however the verse got there — Auto live, a click, a hotkey or this tab.
   */
  const followed = useRef<string | null>(null)
  useEffect(() => {
    if (!general?.followLiveInBibleTab) return
    const live = programVerse
    if (!live || live === followed.current) return

    const i = chapterVerses.findIndex((v) => v.ref === live)
    if (i >= 0) {
      followed.current = live
      setCurrentVerse(i)
      return
    }

    /*
     * The live verse is in another chapter, so open that chapter.
     *
     * This used to give up here, and giving up is almost always what happened:
     * a chapter holds one book's worth of the morning and a preacher moves
     * between books every few minutes. Watched on a recorded service, the
     * browser sat on Genesis 1 — where it opens — for the entire sermon while
     * the panel beside it filled with Matthew 19:26 at full confidence and
     * that verse was live on every screen in the building. The setting is on
     * by default and reads as broken, because within a chapter it works.
     *
     * `loadChapter` takes the whole reference and places the cursor on its
     * verse — by number, which a translation that leaves verses out needs —
     * and the effect above scrolls that verse into view.
     */
    if (draft.trim() !== bibleRef.trim()) return
    followed.current = live
    void loadChapter(live, programVerseNumber ? { keepVerse: programVerseNumber } : undefined)
  }, [
    programVerse,
    programVerseNumber,
    chapterVerses,
    general?.followLiveInBibleTab,
    setCurrentVerse,
    loadChapter,
    draft,
    bibleRef
  ])

  /* ---------------------------------------------------------- keyboard */

  const goLive = (v: Verse, index: number): void => {
    setCurrentVerse(index)
    void actions.goLiveVerses([v], v.ref, 'browse')
  }

  // Shift+Enter works from anywhere in the tab, not just inside the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !e.shiftKey || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      // A key pressed with a dialog open is the dialog's, never a verse sent live.
      if (inModalDialog(e.target) || dialogOpen()) return
      const st = useStore.getState()
      const verse = st.chapterVerses[st.currentVerseIndex]
      if (!verse) return
      e.preventDefault()
      void actions.goLiveVerses([verse], verse.ref, 'browse')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (chapterVerses.length === 0) return
    // While a verse is up, these change the verse up too (store.moveVerse).
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      moveVerse(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      moveVerse(e.key === 'Home' ? -chapterVerses.length : chapterVerses.length)
    } else if (e.key === 'Enter') {
      const verse = chapterVerses[currentVerseIndex]
      if (!verse) return
      e.preventDefault()
      if (general?.goLiveOnEnter || e.shiftKey) goLive(verse, currentVerseIndex)
      else push('info', 'Press Shift+Enter to go live, or turn on “Go live on Enter key” in settings.')
    }
  }

  /* ------------------------------------------------------------ render */

  const browse = splitRef(bibleRef)

  return (
    <>
      <div className={s.chapterHead}>
        <div className="label">Chapter browser</div>

        <form
          className={s.refForm}
          onSubmit={(e) => {
            e.preventDefault()
            setBrowseOpen(false)
            void load(draft)
          }}
        >
          <input
            className={cx(s.refInput, refError && s.refInputBad)}
            title="e.g. John 3 or Psalm 23:1"
            aria-label="Bible reference"
            aria-invalid={!!refError}
            placeholder="Book chapter:verse"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setRefError(null)
            }}
            // Only a reference that actually parses is saved: leaving an
            // unfinished or invalid one in the box used to overwrite
            // `bibleRef` anyway, so the next translation switch reloaded
            // garbage, found nothing, and kept the old chapter up with no
            // sign anything had failed.
            onBlur={() => {
              const text = draft.trim()
              if (!text || text === bibleRef) return
              void window.autosermon['bible:parseRef'](text)
                .then((refs) => {
                  if (refs[0]) setBibleRef(refs[0].shortForm ? withBookName(text, refs[0].book) : text)
                })
                .catch(() => undefined)
            }}
          />
          <Button type="submit" className={s.loadBtn} disabled={!draft.trim()}>
            Load
          </Button>
        </form>
        {refError && <p className={s.refError}>{refError}</p>}

        {/*
          No Offline/Online switch or Threshold here: they set how the Search
          tab searches, and this tab does not search. They sit beside the
          search box, and in Settings › Bible & AI › Search.
        */}
        <div className={s.ctrlRow}>
          <span style={{ flex: 1 }} />
          <Button
            size="md"
            aria-expanded={browseOpen}
            onClick={() => setBrowseOpen((o) => !o)}
          >
            Browse Bible <span className={s.caret}>▾</span>
          </Button>
          <BrowsePopover
            open={browseOpen}
            onClose={() => setBrowseOpen(false)}
            translation={translation}
            book={browse.book}
            chapter={browse.chapter}
            onInstall={() => {
              setBrowseOpen(false)
              setOverlay({ translationsModal: true })
            }}
            onPick={(bk, ch, v) => {
              const ref = `${bk} ${ch}:${v}`
              setDraft(ref)
              setBibleRef(ref)
              void load(ref, v)
            }}
          />
        </div>
      </div>

      {noneInstalled || missing ? (
        <Empty className={s.grow}>
          <p className={s.emptyCopy}>
            {noneInstalled ? 'No translations installed' : `${translation} is not installed`}
          </p>
          <Button variant="primary" size="md" onClick={() => setOverlay({ translationsModal: true })}>
            Install translations
          </Button>
        </Empty>
      ) : chapterVerses.length === 0 ? (
        <Empty className={s.grow}>
          <p className={s.emptyCopy}>
            {loading ? 'Loading translations…' : 'No passage loaded'}
          </p>
          {!loading && (
            <Button size="md" onClick={() => setBrowseOpen(true)}>
              Browse Bible
            </Button>
          )}
        </Empty>
      ) : (
        <div
          className={cx(s.verseList, 'scroll')}
          tabIndex={0}
          role="group"
          aria-label={`${bibleRef} (${translation}) — arrow keys move, Enter sends`}
          onKeyDown={onKeyDown}
        >
          {chapterVerses.map((v, i) => (
            <VerseCard
              key={v.ref}
              verse={v}
              variant="chapter"
              live={showing.has(v.ref)}
              selected={i === currentVerseIndex}
              hoverPreview={general?.hoverPreview ?? false}
              cardRef={i === currentVerseIndex ? currentRef : undefined}
              onSelect={() => setCurrentVerse(i)}
              onGoLive={(verse) => goLive(verse, i)}
              onMenu={(e, verse) => {
                setCurrentVerse(i)
                openAt(e, verseMenuItems(actions, { ref: verse.ref, text: verse.text, verses: [verse], source: 'browse' }))
              }}
            />
          ))}
        </div>
      )}
      {menu}
    </>
  )
}
