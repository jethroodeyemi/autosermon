/**
 * The Bible tab: the chapter browser.
 *
 * A reference form loads a chapter, the browse popover drills books ->
 * chapters -> verses, and the verse list is keyboard-driven so an operator can
 * walk a passage with the arrow keys and send with Enter.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { BibleTranslation, Verse } from '@shared/types'
import { Button, Empty, Segmented, cx, useMenu, useToast } from '@/components/ui'
import { useStore } from '@/store'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { BrowsePopover } from './BrowsePopover'
import { VerseCard, useVerseActions, verseMenuItems } from './VerseCard'
import { verseIsLive } from '@/lib/live'
import { OfflineFallback } from './OfflineFallback'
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
  const bibleSearchLocal = useStore((st) => st.bibleSearchLocal)
  /*
   * Only AutoSermon's own hosted tier spends the subscription. A church using
   * its own OpenAI or Gemini key is paying that bill directly, so gating them
   * out of Cloud search would be charging them twice for nothing. The main
   * process draws the same line before it spends anything.
   */
  const smartSearch = useAiEntitlement('smartBibleSearch', 'credits')
  const setBibleSearchLocal = useStore((st) => st.setBibleSearchLocal)
  const settings = useStore((st) => st.settings)
  const patchSettings = useStore((st) => st.patchSettings)
  const setOverlay = useStore((st) => st.setOverlay)
  const program = useStore((st) => st.program)

  const actions = useVerseActions()
  const { menu, openAt } = useMenu()
  const { push } = useToast()
  const [draft, setDraft] = useState(bibleRef)
  const [refError, setRefError] = useState<string | null>(null)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [pendingVerse, setPendingVerse] = useState<number | null>(null)
  const currentRef = useRef<HTMLElement>(null)

  const general = settings?.bible.general
  const threshold = settings?.bible.threshold ?? 80
  const installed = useMemo(() => translations.filter((t) => t.installed), [translations])
  const missing = !loading && installed.length > 0 && !installed.some((t) => t.id === translation)
  const noneInstalled = !loading && translations.length > 0 && installed.length === 0

  useEffect(() => setDraft(bibleRef), [bibleRef])

  /* -------------------------------------------------- load a reference */

  const load = async (ref: string, verse?: number): Promise<void> => {
    const wanted = ref.trim()
    if (!wanted) return
    setRefError(null)
    try {
      const parsed = await window.autosermon['bible:parseRef'](wanted)
      if (!parsed[0]) {
        setRefError(`“${wanted}” is not a reference we recognise. Try “John 3” or “Psalm 23:1”.`)
        return
      }
      await loadChapter(wanted)
      if (verse !== undefined) setPendingVerse(verse - 1)
    } catch (err) {
      setRefError(err instanceof Error ? err.message : String(err))
    }
  }

  /* ------------------------- scroll the current verse into view -------- */

  useEffect(() => {
    if (pendingVerse === null) return
    const i = Math.max(0, Math.min(pendingVerse, chapterVerses.length - 1))
    setCurrentVerse(i)
    setPendingVerse(null)
  }, [pendingVerse, chapterVerses.length, setCurrentVerse])

  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' })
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
    const content = program.content
    const live = content?.type === 'scripture' ? content.verses[0]?.ref ?? null : null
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
     * verse, and the effect above scrolls that verse into view.
     */
    if (draft.trim() !== bibleRef.trim()) return
    followed.current = live
    void loadChapter(live)
  }, [
    program.content,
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
      if (el && (el.tagName === 'TEXTAREA' || el.isContentEditable)) return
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const next = Math.max(0, Math.min(chapterVerses.length - 1, currentVerseIndex + (e.key === 'ArrowDown' ? 1 : -1)))
      setCurrentVerse(next)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      setCurrentVerse(e.key === 'Home' ? 0 : chapterVerses.length - 1)
    } else if (e.key === 'Enter') {
      const verse = chapterVerses[currentVerseIndex]
      if (!verse) return
      e.preventDefault()
      if (general?.goLiveOnEnter || e.shiftKey) goLive(verse, currentVerseIndex)
      else push('info', 'Turn on “Go live on Enter key” in Bible & AI settings, or press Shift+Enter.')
    }
  }

  /* ------------------------------------------------------------ render */

  const browse = splitRef(bibleRef)

  return (
    <>
      <div className={s.chapterHead}>
        <div>
          <div className="label">Chapter browser</div>
          <div className={s.chapterDesc}>
            Look up Bible passages and references in your selected translation ({translation}).
          </div>
        </div>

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
            title="Type a reference, e.g. John 3 or Psalm 23:1"
            aria-label="Bible reference"
            aria-invalid={!!refError}
            placeholder="Book chapter:verse"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setRefError(null)
            }}
            onBlur={() => setBibleRef(draft)}
          />
          <Button type="submit" className={s.loadBtn} title="Load this passage" disabled={!draft.trim()}>
            Load
          </Button>
        </form>
        {refError && <p className={s.refError}>{refError}</p>}

        <div className={s.ctrlRow}>
          <Segmented
            size="sm"
            className={s.segMd}
            value={bibleSearchLocal ? 'offline' : 'online'}
            onChange={(v) => {
              if (v === 'online' && !smartSearch.allowed) {
                push('info', smartSearch.message)
                return
              }
              setBibleSearchLocal(v === 'offline')
            }}
            options={[
              /*
                The same two words Settings uses. They were "Local" and
                "Cloud" here and "Offline" and "Online" there, for one setting,
                so the two pages read as different controls.
              */
              {
                value: 'offline',
                label: 'Offline',
                title: 'Word and reference search against the copy on this machine. Instant, works offline.'
              },
              {
                value: 'online',
                label: 'Online',
                title: smartSearch.allowed
                  ? 'Adds AI meaning-matching on top of the word search, so a paraphrase finds the verse. Uses your subscription credits.'
                  : smartSearch.message
              }
            ]}
          />
          <OfflineFallback when={!bibleSearchLocal} />
          <label className={s.threshold} title="Match threshold — edit the value">
            Threshold
            <input
              type="number"
              min={0}
              max={100}
              value={threshold}
              aria-label="Match threshold, percent"
              onChange={(e) =>
                void patchSettings({
                  bible: { threshold: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) }
                })
              }
            />
            <span className={s.thresholdPct}>%</span>
          </label>
          <span style={{ flex: 1 }} />
          <Button
            size="md"
            title="Browse books, chapters and verses"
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
            {noneInstalled
              ? 'No Bible translation is installed yet. Install one to browse chapters and search scripture.'
              : `${translation} is not installed, so there is nothing to browse.`}
          </p>
          <Button variant="primary" size="md" title="Install Bible translations" onClick={() => setOverlay({ translationsModal: true })}>
            Install translations
          </Button>
        </Empty>
      ) : chapterVerses.length === 0 ? (
        <Empty className={s.grow}>
          <p className={s.emptyCopy}>
            {loading
              ? 'Loading translations…'
              : `Nothing loaded. Type a reference above, or use Browse Bible to pick a passage in ${translation}.`}
          </p>
          {!loading && (
            <Button size="md" title="Browse books, chapters and verses" onClick={() => setBrowseOpen(true)}>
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
              live={verseIsLive(program, v.ref)}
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
