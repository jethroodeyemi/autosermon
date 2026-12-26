/**
 * The scripture card, plus the verse actions every Bible surface shares.
 *
 * Chat results, chapter rows and detected verses all offer the same verbs —
 * go live, add as slide, copy, star, compare — so they live here once and the
 * three surfaces only decide which of them to show.
 */
import { tr, trx } from '@shared/i18n'
import { refShownIn, shownRef, verseRefShown } from '@shared/book-name'
import React, { useCallback, useEffect, useState } from 'react'
import type { AiNote, Detection, SearchResult, Verse } from '@shared/types'
import { PRESET_BACKGROUNDS, gradientBg, makeId, textSlide } from '@shared/defaults'
import { passageOf } from '@shared/passage'
import { textLanguage } from '@shared/typesetting'
import { Button, cx, useToast, type MenuItemSpec } from '@/components/ui'
import { noteSlide } from '@/lib/heldNotes'
import { useStore } from '@/store'
import s from './bible.module.css'
import { keyLabel } from '@/lib/chord'

/* --------------------------------------------------------------- text */

/** Renders `text`, painting the `SearchResult.highlights` character ranges. */
export const Highlighted: React.FC<{ text: string; ranges?: Array<[number, number]> }> = ({ text, ranges }) => {
  if (!ranges || ranges.length === 0) return <>{text}</>
  const clean = ranges
    .filter((r) => Array.isArray(r) && r[1] > r[0])
    .map(([a, b]) => [Math.max(0, Math.min(a, text.length)), Math.max(0, Math.min(b, text.length))] as [number, number])
    .sort((a, b) => a[0] - b[0])
  const out: React.ReactNode[] = []
  let at = 0
  clean.forEach(([a, b], i) => {
    const start = Math.max(at, a)
    const end = Math.max(start, b)
    if (start > at) out.push(text.slice(at, start))
    if (end > start) {
      out.push(
        <mark key={`h${i}`} className={s.hl}>
          {text.slice(start, end)}
        </mark>
      )
    }
    at = Math.max(at, end)
  })
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}

/** Trimmed verse text used for the optional hover preview tooltips. */
export const preview = (text: string, limit = 140): string =>
  text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text

/**
 * A 0–100 number box that commits a whole value on blur or Enter, not on
 * every keystroke.
 *
 * These boxes are thresholds a service runs on — how sure a paraphrase has to
 * be before it goes out on its own. Saving on every keystroke meant clearing
 * the box to retype a value saved 0 for the moment it was empty, so anything
 * at all could go live automatically until the new digits landed.
 */
export const PercentField: React.FC<{
  value: number
  onCommit: (value: number) => void
  disabled?: boolean
  'aria-label': string
  title?: string
}> = ({ value, onCommit, disabled, title, ...aria }) => {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (): void => {
    const n = Math.round(Number(draft))
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : value
    setDraft(String(clamped))
    if (clamped !== value) onCommit(clamped)
  }
  return (
    <input
      type="number"
      min={0}
      max={100}
      value={draft}
      disabled={disabled}
      title={title}
      aria-label={aria['aria-label']}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setDraft(String(value))
      }}
    />
  )
}

/* ------------------------------------------------------------ actions */

/**
 * Which surface asked for the go-live.
 *
 * `detection` is a verse the sermon surfaced on its own; `browse` is a row in
 * the chapter browser; `chat` is a card in the search results. The "detected
 * verse" settings key off this, so a new surface has to name itself rather
 * than inherit behaviour meant for detections.
 */
export type GoLiveSource = 'detection' | 'browse' | 'chat'

export interface VerseActions {
  /** Push scripture to the program output, honouring the go-live settings. */
  goLiveVerses: (verses: Verse[], ref: string, source: GoLiveSource) => Promise<void>
  goLiveNote: (note: AiNote) => Promise<void>
  addSlide: (text: string, ref?: string, verses?: readonly Verse[]) => Promise<void>
  /** File an AI note as a slide, carrying the app's screen judgement with it. */
  addNoteSlide: (note: AiNote) => Promise<void>
  copyText: (text: string) => Promise<void>
  /** `verse`, when known, places the cursor by its number: a translation may leave verses out. */
  openInBibleTab: (ref: string, verse?: number) => Promise<void>
  /** `translations`, in order, when the caller already knows which to show ("Pro 4:20 NLT/MSG"). */
  compare: (ref: string, translations?: string[]) => void
  /** Appends a result set to the Chat tab's search history. */
  addToHistory: (query: string, verses: Verse[]) => void
  /** Star / unstar a verse; starred verses join the star filter in Detected. */
  toggleStar: (ref: string, verses: Verse[]) => void
  isStarred: (ref: string) => boolean
}

export function useVerseActions(): VerseActions {
  const { push } = useToast()
  const starredRefs = useStore((st) =>
    st.detections
      .filter((d) => d.starred)
      .map((d) => d.ref)
      .join('\u0000')
  )

  const addToHistory = useStore((st) => st.addToHistory)

  /**
   * Both "on go live" settings are named for detections and only detections
   * earn them: the operator did not go looking for that verse, so a record of
   * it and its chapter on screen is help.
   *
   * A click in Chat or the chapter browser is the operator already holding
   * the verse. Appending a "Found 1 verses" section there duplicates a card
   * that is on screen and scrolls them to the bottom of the list, away from
   * what they were reading.
   */
  const goLiveVerses = useCallback(
    async (verses: Verse[], ref: string, source: GoLiveSource) => {
      const st = useStore.getState()
      if (verses.length === 0) {
        const books = await window.autosermon['bible:books'](st.translation).catch(() => [])
        push('warn', tr('{reference} has no verse text in {translation}.', { reference: refShownIn(ref, books), translation: st.translation }))
        return
      }
      /*
       * A detected verse goes up in the version in use now, which may not be
       * the one it was found in: the preacher named another since, or the
       * words were another version's. A search result or a chapter row is the
       * version the operator asked for, and stays it.
       *
       * Either way it is labelled with the version of the words shown. It
       * used to take the label from the version in use and the words from the
       * card, so a card found before a switch went up as KJV words under "NLT".
       */
      let shown = verses
      if (source === 'detection' && verses[0].translation !== st.translation) {
        const again = await window.autosermon['bible:verses'](st.translation, passageOf(verses)).catch(() => [])
        if (again.length === verses.length) shown = again
      }
      try {
        await st.goLive({ type: 'scripture', verses: shown, ref, translation: shown[0].translation || st.translation }, null)
      } catch (err) {
        push('error', tr('Could not send {reference} to the output. {reason}', { reference: shownRef(ref, verses), reason: err instanceof Error ? err.message : '' }).trim())
        return
      }
      // Chat keeps the operator on their results; the chapter still loads so
      // switching to Bible later lands in the right place without having
      // moved them now. The browser is already showing this chapter.
      if (source === 'detection') {
        addToHistory(ref, verses)
        st.setVerseTab('bible')
      }
      if (source !== 'browse') void st.loadChapter(ref, { keepVerse: shown[0].verse })
    },
    [push, addToHistory]
  )

  const goLiveNote = useCallback(
    async (note: AiNote) => {
      try {
        await useStore.getState().goLive({ type: 'note', note }, null)
      } catch (err) {
        push('error', tr('Could not send the note to the output. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  /*
   * Asks where the slide goes rather than deciding.
   *
   * This used to drop it into whatever item happened to be selected — and
   * invent one when nothing was — so a verse added mid-sermon landed inside
   * last week's song, or in a stray "Scripture" item nobody had asked for.
   * The dialog owns the answer; this only says what is being filed.
   */
  const addSlide = useCallback(async (text: string, ref?: string, verses?: readonly Verse[]) => {
    const st = useStore.getState()
    const shown = ref && shownRef(ref, verses)
    const body = ref ? `${text}

${shown} (${st.translation})` : text
    const slide = textSlide(body, {
      kind: 'scripture',
      title: shown,
      background: gradientBg(PRESET_BACKGROUNDS[2]),
      ...(ref ? { scripture: { ref, translation: st.translation } } : {})
    })
    st.setOverlay({ addSlideTo: { slides: [slide], label: shown ?? tr('Scripture'), kind: 'scripture' } })
  }, [])

  /*
   * A note is filed the same way, through the same dialog — the difference is
   * `noteSlide`, which titles the slide when the app judged the note unfit for
   * a screen. Not blocked: the operator is reading the note when they click,
   * and a mangled one is worth keeping and fixing in the slide editor. The
   * title is what stops it looking like any other slide a fortnight later.
   */
  const addNoteSlide = useCallback(async (note: AiNote) => {
    useStore
      .getState()
      .setOverlay({ addSlideTo: { slides: [noteSlide(note)], label: tr('Note'), kind: 'scripture' } })
  }, [])

  const copyText = useCallback(
    async (text: string) => {
      try {
        await window.autosermon['system:clipboardWrite'](text)
        push('success', tr('Copied.'))
      } catch {
        push('error', tr('Could not write to the clipboard.'))
      }
    },
    [push]
  )

  const openInBibleTab = useCallback(async (ref: string, verse?: number) => {
    const st = useStore.getState()
    st.setScreen('verses')
    st.setVerseTab('bible')
    await st.loadChapter(ref, verse ? { keepVerse: verse } : undefined)
  }, [])

  const compare = useCallback((ref: string, translations?: string[]) => {
    useStore.getState().setOverlay({ compareOpen: { ref, translations } })
  }, [])

  const toggleStar = useCallback(
    (ref: string, verses: Verse[]) => {
      const st = useStore.getState()
      const existing = st.detections.find((d) => d.ref === ref)
      const shown = shownRef(ref, verses)
      if (existing) {
        /*
         * A verse starred from a search exists only because it was starred.
         * Unstarring it leaves a row with no confidence and no heard text
         * sitting in the feed forever, so it goes.
         */
        if (existing.manual && existing.starred) {
          useStore.setState((prev) => ({ detections: prev.detections.filter((d) => d.id !== existing.id) }))
          push('info', tr('{reference} unstarred.', { reference: shown }))
          return
        }
        st.starDetection(existing.id)
        push('info', existing.starred ? tr('{reference} unstarred.', { reference: shown }) : tr('{reference} starred.', { reference: shown }))
        return
      }
      const detection: Detection = {
        id: makeId(),
        kind: 'direct',
        ref,
        verses,
        // Nothing was matched, so there is no confidence to report.
        confidence: 0,
        sourceText: '',
        at: Date.now(),
        starred: true,
        read: true,
        wentLive: false,
        manual: true
      }
      useStore.setState((prev) => ({ detections: [detection, ...prev.detections] }))
      push('info', tr('{reference} starred.', { reference: shown }))
    },
    [push]
  )

  const isStarred = useCallback((ref: string) => starredRefs.split('\u0000').includes(ref), [starredRefs])

  return {
    goLiveVerses,
    goLiveNote,
    addSlide,
    addNoteSlide,
    copyText,
    openInBibleTab,
    compare,
    addToHistory,
    toggleStar,
    isStarred
  }
}

/* -------------------------------------------------------------- menus */

export interface VerseMenuOptions {
  ref: string
  text: string
  verses: Verse[]
  /** The surface the menu was opened on; "Go live" carries it through. */
  source: GoLiveSource
  /** Chat results offer "Open in Bible tab"; the chapter list is already there. */
  includeOpenInBible?: boolean
}

/** The right-click list the design specifies for every verse surface. */
export function verseMenuItems(a: VerseActions, o: VerseMenuOptions): MenuItemSpec[] {
  const items: MenuItemSpec[] = [
    { label: tr('Go live'), right: keyLabel('Shift+Enter'), onSelect: () => void a.goLiveVerses(o.verses, o.ref, o.source) }
  ]
  if (o.includeOpenInBible) items.push({ label: tr('Open in Bible tab'), onSelect: () => void a.openInBibleTab(o.ref, o.verses[0]?.verse) })
  items.push(
    { label: tr('Add as slide'), onSelect: () => void a.addSlide(o.text, o.ref, o.verses) },
    { label: tr('Copy text'), onSelect: () => void a.copyText(`${o.text}\n${shownRef(o.ref, o.verses)}`) },
    { label: trx('verb', 'Star'), checked: a.isStarred(o.ref), onSelect: () => a.toggleStar(o.ref, o.verses) },
    { sep: true },
    { label: tr('Compare translations'), onSelect: () => a.compare(o.ref) }
  )
  return items
}

/* --------------------------------------------------------------- card */

export interface VerseCardProps {
  verse: Verse
  /** Chat cards carry the translation badge, star and prev/next navigation. */
  variant?: 'chat' | 'chapter'
  highlights?: Array<[number, number]>
  selected?: boolean
  /**
   * The congregation is reading this verse right now.
   *
   * Not "the cursor is here": the chapter browser used to pass those as the
   * same thing, so the green stayed after Clear and after the output went
   * off. `selected` is the cursor, and it draws a ring.
   */
  live?: boolean
  onSelect?: (v: Verse) => void
  onGoLive: (v: Verse) => void
  onMenu: (e: React.MouseEvent, v: Verse) => void
  starred?: boolean
  onStar?: (v: Verse) => void
  cardRef?: React.Ref<HTMLElement>
}

export const VerseCard: React.FC<VerseCardProps> = ({
  verse,
  variant = 'chat',
  highlights,
  selected,
  live,
  onSelect,
  onGoLive,
  onMenu,
  starred,
  onStar,
  cardRef
}) => {
  const translation = useStore((st) => st.translation)
  const [cur, setCur] = useState<Verse>(verse)
  const [busy, setBusy] = useState<'prev' | 'next' | null>(null)
  const [edge, setEdge] = useState<{ prev: boolean; next: boolean }>({ prev: false, next: false })
  const { push } = useToast()

  useEffect(() => {
    setCur(verse)
    setEdge({ prev: false, next: false })
  }, [verse])

  const moved = cur.ref !== verse.ref

  const step = async (dir: 'prev' | 'next'): Promise<void> => {
    const target = cur.verse + (dir === 'prev' ? -1 : 1)
    if (target < 1) {
      setEdge((e) => ({ ...e, prev: true }))
      return
    }
    setBusy(dir)
    try {
      // The card's own version: a search result stays the version it was found in (goLiveVerses).
      const next = await window.autosermon['bible:verses'](cur.translation || translation, {
        book: cur.book,
        bookIndex: cur.bookIndex,
        chapter: cur.chapter,
        verse: target
      })
      if (next[0]) setCur(next[0])
      else setEdge((e) => ({ ...e, [dir]: true }))
    } catch (err) {
      push(
        'error',
        (dir === 'prev'
          ? tr('Could not load the previous verse. {reason}', { reason: err instanceof Error ? err.message : '' })
          : tr('Could not load the next verse. {reason}', { reason: err instanceof Error ? err.message : '' })
        ).trim()
      )
    } finally {
      setBusy(null)
    }
  }

  /** Hands the verse's whole chapter to the chapter browser and switches to it. */
  const openChapter = async (): Promise<void> => {
    const store = useStore.getState()
    try {
      // By number: a translation that leaves verses out has fewer rows than verses.
      await store.loadChapter(`${cur.book} ${cur.chapter}:${cur.verse}`, { keepVerse: cur.verse })
      store.setVerseTab('bible')
    } catch (err) {
      push(
        'error',
        tr('Could not open {book} {chapter}. {reason}', { book: cur.localBook ?? cur.book, chapter: cur.chapter, reason: err instanceof Error ? err.message : '' }).trim()
      )
    }
  }

  return (
    <article
      ref={cardRef}
      className={cx(s.card, variant === 'chapter' && s.cardChapter, selected && s.cardSel, live && s.cardLive)}
      title={`${verseRefShown(cur)} — ${preview(cur.text)}`}
      onClick={(e) => {
        onSelect?.(cur)
        // No preview stage here either: a plain click sends the verse to the
        // congregation. Modifiers are left alone for future range selection.
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey) onGoLive(cur)
      }}
      /*
       * Stopped here, not sent live again: the click above already fires for
       * both clicks of a double-click, so going live a third time on the
       * dblclick as well sent one double-click's verse live three times.
       */
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => onMenu(e, cur)}
    >
      <div className={s.cardHead}>
        <span className={s.cardRef}>{verseRefShown(cur)}</span>
        {variant === 'chat' && (
          <>
            <span className={s.transBadge}>{cur.translation || translation}</span>
            {onStar && (
              <button
                type="button"
                className={cx(s.starBtn, starred && s.starOn)}
                title={starred ? tr('Unstar this verse') : tr('Star this verse')}
                aria-label={starred ? tr('Unstar {name}', { name: verseRefShown(cur) }) : tr('Star {name}', { name: verseRefShown(cur) })}
                aria-pressed={!!starred}
                onClick={(e) => {
                  e.stopPropagation()
                  onStar(cur)
                }}
              >
                {starred ? '★' : '☆'}
              </button>
            )}
          </>
        )}
        <span style={{ flex: 1 }} />
        {variant === 'chapter' && <span className={s.cardNum}>v{cur.verse}</span>}
      </div>

      <p className={s.cardText} lang={textLanguage(cur.text)}>
        <Highlighted text={cur.text} ranges={moved ? undefined : highlights} />
      </p>

      {variant === 'chat' && (
        <div className={s.cardNav}>
          <button
            type="button"
            className={s.navBtn}
            disabled={busy !== null || edge.prev || cur.verse <= 1}
            onClick={(e) => {
              e.stopPropagation()
              void step('prev')
            }}
          >
            {'←'} {tr('Prev verse')}
          </button>
          <button
            type="button"
            className={s.navBtn}
            disabled={busy !== null || edge.next}
            onClick={(e) => {
              e.stopPropagation()
              void step('next')
            }}
          >
            {tr('Next verse')} {'→'}
          </button>
          <button
            type="button"
            className={s.navBtn}
            title={tr('Open {book} {chapter} in the Bible tab', { book: cur.localBook ?? cur.book, chapter: cur.chapter })}
            onClick={(e) => {
              e.stopPropagation()
              void openChapter()
            }}
          >
            {tr('Full chapter')}
          </button>
          {moved && (
            <button
              type="button"
              className={s.navBtn}
              onClick={(e) => {
                e.stopPropagation()
                setCur(verse)
                setEdge({ prev: false, next: false })
              }}
            >
              {tr('Back to {reference}', { reference: verseRefShown(verse) })}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
