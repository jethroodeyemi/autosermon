/**
 * The command palette (Mod+K).
 *
 * One search box over everything the operator can reach: service items,
 * playlists, individual slides, themes, text templates, schedule sessions and —
 * when the query reads like scripture — actual verses. Enter opens a result on
 * the right screen, Shift+Enter sends it straight to the program output —
 * a slide, a verse, a playlist's first item or a schedule item's countdown.
 * Themes and templates have nothing to put live, so Shift+Enter opens them.
 *
 * Each item is one row, found by its name or by its words, and the
 * highlighted row's words or slides show beside the list (PalettePreview).
 */
import { tr } from '@shared/i18n'
import { rich } from '@/lib/rich'
import { verseRefShown } from '@shared/book-name'
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SearchResult } from '@shared/types'
import { quickSearchMode } from '@shared/bible-search'
import { stepSlide } from '@shared/stage'
import { folded, wordCount } from '@shared/words'
import { useStore } from '@/store'
import { Button, Kbd, SearchIcon, Spinner, cx, useEscapeLayer, useToast } from '@/components/ui'
import s from './overlays.module.css'
import { keyLabel } from '@/lib/chord'
import { pointerMoved } from '@/lib/pointer'
import { PalettePreview } from './PalettePreview'

/** What `library:search` hands back, plus the fields we need to act on it. */
interface Hit {
  id: string
  kind: string
  title: string
  sub: string
  color: string
  slideIndex?: number
  /** A session's schedule: `id` is then the session's own. */
  scheduleId?: string
  /** Found by its words, not its name: the line that matched, on slideIndex. */
  match?: string
}

type Row = { key: string; hit: Hit } | { key: string; verse: SearchResult }

const isVerseRow = (r: Row): r is { key: string; verse: SearchResult } => 'verse' in r

/** The kinds of hit in words, but for an item: that says which slide was found. */
const KIND_NAME: Record<string, string> = {
  get slide() { return tr('slide') },
  get playlist() { return tr('playlist') },
  get theme() { return tr('theme') },
  get template() { return tr('template') },
  get session() { return tr('session') }
}

/** What the open playlist can take: a song or presentation, not a verse, theme or session. */
const addable = (row: Row | null): row is { key: string; hit: Hit } =>
  !!row && !isVerseRow(row) && (row.hit.kind === 'item' || row.hit.kind === 'slide')

/**
 * Keys closer together than this wait for the typing to pause before they
 * search; a key after a pause searches at once. Every key used to wait
 * 120 ms, which was most of the time from a key to its results.
 */
const SEARCH_WAIT_MS = 80

const RECENTS_KEY = 'autosermon.palette.recents'
const SCOPE_KEY = 'autosermon.palette.scope'
const RECENTS_MAX = 6

/** One recent entry per item, whichever slide it was opened at, as the results have one row per item. */
const recentKey = (h: Hit): string => (h.kind === 'item' || h.kind === 'slide' ? `item:${h.id}` : `${h.kind}:${h.id}`)

const readRecents = (): Hit[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    return parsed
      .filter((x): x is Hit => !!x && typeof (x as Hit).id === 'string')
      .filter((h) => !seen.has(recentKey(h)) && !!seen.add(recentKey(h)))
      .slice(0, RECENTS_MAX)
  } catch {
    return []
  }
}

const writeRecent = (hit: Hit): void => {
  try {
    const key = recentKey(hit)
    const next = [hit, ...readRecents().filter((h) => recentKey(h) !== key)]
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next.slice(0, RECENTS_MAX)))
  } catch {
    /* private mode / storage disabled — recents are a convenience only */
  }
}

const readScope = (): boolean => {
  try {
    return localStorage.getItem(SCOPE_KEY) !== 'title'
  } catch {
    return true
  }
}

export const CommandPalette: React.FC = () => {
  const open = useStore((st) => st.searchOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const translation = useStore((st) => st.translation)
  const threshold = useStore((st) => st.settings?.bible.threshold ?? 80)
  const searchMode = useStore((st) => st.settings?.bible.searchMode)
  const openPlaylist = useStore((st) => st.playlists.find((p) => p.id === st.activePlaylistId) ?? null)
  const { push } = useToast()

  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [verses, setVerses] = useState<SearchResult[]>([])
  /** The search the results on screen finished for (searchKey below); the spinner shows until it is this one. */
  const [doneFor, setDoneFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [scopeContent, setScopeContent] = useState(readScope)
  const [recents, setRecents] = useState<Hit[]>([])
  const [reload, setReload] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  /** When the last key was typed, and how long after the one before it. */
  const lastKeyAt = useRef(0)
  const keyGap = useRef(Infinity)

  /* Reset on every open so the palette always starts clean. */
  useEffect(() => {
    if (!open) return
    setQ('')
    setHits([])
    setVerses([])
    setDoneFor(null)
    setError(null)
    setActive(0)
    lastKeyAt.current = 0
    keyGap.current = Infinity
    setRecents(readRecents())
    const t = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(t)
  }, [open])

  const trimmed = q.trim()
  const short = trimmed.length < 2
  /*
   * What a search is for: the query and everything else that changes its
   * results. The spinner shows from the key that changes it, in the same
   * paint, until results for it are in: one draw per key fewer than turning
   * a busy flag on from an effect.
   */
  const searchKey = short ? null : `${reload}\n${translation}\n${threshold}\n${searchMode ?? ''}\n${trimmed}`
  const busy = open && searchKey !== null && doneFor !== searchKey

  /* Search across the library and, when it reads like scripture, the Bible. */
  useEffect(() => {
    if (!open || searchKey === null) {
      // A search still on its way is for a query no longer in the box.
      requestRef.current += 1
      setHits([])
      setVerses([])
      // Retyping the query just cleared is a new search: it shows Searching…, not No results.
      setDoneFor(null)
      setError(null)
      return
    }
    const id = ++requestRef.current
    const run = async (): Promise<void> => {
      const api = window.autosermon
      // Both asked at once: the reference check no longer waits for the library's answer.
      const library = api['library:search'](trimmed).then(
        (found) => ({ found: found as Hit[], error: null }),
        (err: unknown) => ({ found: [] as Hit[], error: err instanceof Error ? err.message : String(err) })
      )
      // Scripture: run when the query parses as a reference, or is a phrase.
      const scriptural =
        wordCount(trimmed) > 3
          ? Promise.resolve(true)
          : api['bible:parseRef'](trimmed).then(
              (refs) => refs.length > 0,
              () => false
            )
      const [lib, scripture] = await Promise.all([library, scriptural])
      if (requestRef.current !== id) return
      setHits(lib.found)
      setError(lib.error)
      if (!scripture) {
        setVerses([])
        setDoneFor(searchKey)
        return
      }
      try {
        const found = await api['bible:search']({
          text: trimmed,
          translation,
          mode: quickSearchMode(searchMode),
          threshold,
          limit: 6
        })
        if (requestRef.current === id) setVerses(found)
      } catch {
        if (requestRef.current === id) setVerses([])
      } finally {
        if (requestRef.current === id) setDoneFor(searchKey)
      }
    }
    const timer = setTimeout(() => void run(), keyGap.current < SEARCH_WAIT_MS ? SEARCH_WAIT_MS : 0)
    return () => clearTimeout(timer)
  }, [open, searchKey, trimmed, translation, threshold, searchMode])

  /* "Title and slide content" off = titles only, so drop slide-body matches. */
  const filtered = useMemo(() => {
    if (scopeContent) return hits
    const typed = folded(trimmed)
    return hits.filter((h) => h.kind !== 'slide' && !h.match && folded(h.title).includes(typed))
  }, [hits, scopeContent, trimmed])

  const sections = useMemo(() => {
    if (short) {
      return recents.length
        ? [{ id: 'recent', label: tr('Recent'), rows: recents.map<Row>((h, i) => ({ key: `r${i}`, hit: h })) }]
        : []
    }
    const out: Array<{ id: string; label: string; rows: Row[] }> = []
    if (filtered.length) {
      out.push({
        id: 'lib',
        label: tr('Results for “{query}”', { query: trimmed }),
        rows: filtered.map<Row>((h, i) => ({ key: `l${i}-${h.id}-${h.slideIndex ?? ''}`, hit: h }))
      })
    }
    if (verses.length) {
      out.push({
        id: 'bible',
        label: tr('Scripture'),
        rows: verses.map<Row>((v, i) => ({ key: `v${i}-${v.verse.ref}`, verse: v }))
      })
    }
    return out
  }, [short, recents, filtered, verses, trimmed])

  const flat = useMemo(() => sections.flatMap((sec) => sec.rows), [sections])

  useEffect(() => {
    setActive((a) => (a >= flat.length ? 0 : a))
  }, [flat.length])

  /* Keep the highlighted row in view while arrowing through a long list. */
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const close = useCallback(() => setOverlay({ searchOpen: false }), [setOverlay])

  // Escape closes the palette and nothing under it, even when it was opened over a dialog.
  useEscapeLayer(open, close)

  const openHit = useCallback(
    async (hit: Hit, live: boolean): Promise<void> => {
      const st = useStore.getState()
      writeRecent(hit)
      switch (hit.kind) {
        case 'playlist': {
          // The first song, not a heading: a running order holds both.
          const pl = st.playlists.find((p) => p.id === hit.id)
          const first = pl?.itemIds.find((id) => st.items.some((i) => i.id === id))
          const slides = st.items.find((i) => i.id === first)?.slides ?? []
          st.showPlaylist(hit.id)
          st.setScreen('service')
          if (live && first) await st.goLiveSlide(first, Math.max(0, stepSlide(slides, -1, 1)))
          break
        }
        case 'theme':
          // The theme chosen, in the theme editor, as Settings → Themes → Edit opens it.
          st.openThemeEditor(hit.id)
          break
        case 'template':
          // The template chosen, in its editor, as Settings → Templates → Edit opens it.
          st.openTemplateEditor(hit.id)
          break
        case 'session':
        case 'schedule': {
          // One schedule is loaded at a time: bring this one up before starting its session.
          const schedule = st.schedules.find((x) => x.id === (hit.scheduleId ?? hit.id))
          if (schedule && st.schedule?.id !== schedule.id) await st.saveSchedule(schedule)
          st.setScreen('timer')
          if (live && hit.scheduleId) await window.autosermon['timer:startSession'](hit.id)
          break
        }
        default: {
          const index = hit.slideIndex ?? 0
          if (live) await st.goLiveSlide(hit.id, index)
          else st.revealItem(hit.id, index)
          break
        }
      }
      close()
    },
    [close]
  )

  const openVerse = useCallback(
    async (result: SearchResult, live: boolean): Promise<void> => {
      const st = useStore.getState()
      const { verse } = result
      if (live) {
        await st.goLive({ type: 'scripture', verses: [verse], ref: verse.ref, translation: verse.translation })
      } else {
        st.setScreen('verses')
        st.setVerseTab('bible')
        await st.loadChapter(`${verse.book} ${verse.chapter}:${verse.verse}`)
      }
      close()
    },
    [close]
  )

  /*
   * The open playlist takes the highlighted song or presentation, and the
   * search stays open for the next one: building a running order from search
   * meant opening each item and finding its row in the library (12 Oct). The
   * words searched are selected again, so the next song's name replaces them
   * as it is typed (13 Dec), from the preview's button too.
   */
  const addToPlaylist = useCallback(
    async (hit: Hit): Promise<void> => {
      const st = useStore.getState()
      const target = st.playlists.find((p) => p.id === st.activePlaylistId)
      if (!target) return
      const next = (): void => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }
      if (target.itemIds.includes(hit.id)) {
        push('info', tr('Already in “{name}”', { name: target.name }))
        next()
        return
      }
      try {
        await st.savePlaylist({ ...target, itemIds: [...target.itemIds, hit.id], updatedAt: Date.now() })
        writeRecent(hit)
        push('success', tr('Added to “{name}”', { name: target.name }))
        next()
      } catch (err) {
        push('error', tr('Could not add to “{name}”. {reason}', { name: target.name, reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  const run = useCallback(
    (row: Row, live: boolean): void => {
      if (isVerseRow(row)) void openVerse(row.verse, live)
      else void openHit(row.hit, live)
    },
    [openHit, openVerse]
  )

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (flat.length) setActive((a) => (a + 1) % flat.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (flat.length) setActive((a) => (a - 1 + flat.length) % flat.length)
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      const row = flat[active] ?? null
      e.preventDefault()
      if (addable(row) && openPlaylist) void addToPlaylist(row.hit)
    } else if (e.key === 'Enter') {
      const row = flat[active]
      if (row) {
        e.preventDefault()
        run(row, e.shiftKey)
      }
    }
  }

  const current = open ? (flat[active] ?? null) : null
  /*
   * The preview follows the highlight a step behind. ↑/↓ and the pointer move
   * the highlight at once; a long deck's slides are drawn after, and given up
   * if the highlight moves on before they are done.
   */
  const shown = useDeferredValue(current)
  const shownRef = useRef(shown)
  shownRef.current = shown
  // What the preview's buttons act on is what it shows, which can be a step behind the highlight.
  const openShown = useCallback(
    (slideIndex?: number): void => {
      const row = shownRef.current
      if (!row) return
      if (isVerseRow(row)) run(row, false)
      else void openHit({ ...row.hit, slideIndex }, false)
    },
    [run, openHit]
  )
  const addShown = useCallback((): void => {
    const row = shownRef.current
    if (addable(row)) void addToPlaylist(row.hit)
  }, [addToPlaylist])

  if (!open) return null

  let cursor = -1

  return createPortal(
    <div className={s.palBackdrop} onClick={close} role="presentation">
      <div
        className={s.palette}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Search the library')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={s.palSearch}>
          <SearchIcon color="var(--fg-subtle)" size={16} />
          <input
            ref={inputRef}
            className={s.palInput}
            value={q}
            onChange={(e) => {
              const now = performance.now()
              keyGap.current = now - lastKeyAt.current
              lastKeyAt.current = now
              setQ(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            placeholder={tr('Search title, artist, lyric, chorus or verse…')}
            aria-label={tr('Search title, artist, lyric, chorus or verse')}
            role="combobox"
            aria-expanded
            aria-controls="palette-results"
            aria-autocomplete="list"
            aria-activedescendant={`palette-option-${active}`}
            spellCheck={false}
          />
          {busy && <Spinner />}
          <Kbd>{keyLabel('Escape')}</Kbd>
        </div>

        <div className={s.palBody}>
          <div className={cx(s.palList, shown && s.palListBeside)} ref={listRef} id="palette-results" role="listbox" aria-label={tr('Results')}>
            {error && (
              <div className={s.errorBox} style={{ margin: 8 }}>
                <span style={{ flex: 1 }}>{tr('Search is unavailable. {reason}', { reason: error })}</span>
                <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                  {tr('Retry')}
                </Button>
              </div>
            )}

            {!error && sections.length === 0 && !short && (
              <div className={s.palState}>
                {busy ? (
                  <span>{tr('Searching…')}</span>
                ) : (
                  <>
                    <span>{tr('No results for “{query}”', { query: trimmed })}</span>
                    <Button
                      size="sm"
                      onClick={() => {
                        const st = useStore.getState()
                        st.setScreen('verses')
                        st.setVerseTab('chat')
                        void st.runSearch(trimmed)
                        close()
                      }}
                    >
                      {tr('Search scripture for “{query}”', { query: trimmed.length > 24 ? `${trimmed.slice(0, 24)}…` : trimmed })}
                    </Button>
                  </>
                )}
              </div>
            )}

            {sections.map((sec) => (
              <div key={sec.id} role="group" aria-labelledby={`palette-group-${sec.id}`}>
                <div className={s.palHead} id={`palette-group-${sec.id}`}>
                  {sec.label}
                </div>
                {sec.rows.map((row) => {
                  cursor += 1
                  const idx = cursor
                  const title = isVerseRow(row) ? verseRefShown(row.verse.verse) : row.hit.title
                  const sub = isVerseRow(row) ? row.verse.verse.text : row.hit.match ? `“${row.hit.match}”` : row.hit.sub
                  const kind = isVerseRow(row)
                    ? row.verse.verse.translation.toLowerCase()
                    : row.hit.kind === 'item'
                      ? row.hit.match && row.hit.slideIndex !== undefined
                        ? tr('slide {number}', { number: row.hit.slideIndex + 1 })
                        : tr('presentation')
                      : (KIND_NAME[row.hit.kind] ?? row.hit.kind) + (row.hit.slideIndex !== undefined ? ` ${row.hit.slideIndex + 1}` : '')
                  return (
                    <button
                      key={row.key}
                      type="button"
                      data-idx={idx}
                      id={`palette-option-${idx}`}
                      role="option"
                      aria-selected={idx === active}
                      className={cx(s.palRow, idx === active && s.palRowOn)}
                      title={title}
                      // A real move only: the list redraws under a resting pointer as the query changes (lib/pointer.ts).
                      onMouseMove={(e) => pointerMoved(e) && active !== idx && setActive(idx)}
                      onClick={(e) => run(row, e.shiftKey)}
                    >
                      <span className={s.palLabel}>
                        <span className={s.palTitle}>{title}</span>
                        {sub && <span className={s.palSub}> · {sub}</span>}
                      </span>
                      <span className={s.palKind}>{kind}</span>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          {shown && (
            <PalettePreview
              hit={isVerseRow(shown) ? null : shown.hit}
              verse={isVerseRow(shown) ? shown.verse : null}
              onOpen={openShown}
              onAdd={addable(shown) ? addShown : undefined}
              addTo={openPlaylist?.name ?? null}
            />
          )}
        </div>

        <div className={s.palFoot}>
          <label className={s.palCheck}>
            <input
              type="checkbox"
              checked={scopeContent}
              onChange={(e) => {
                setScopeContent(e.target.checked)
                try {
                  localStorage.setItem(SCOPE_KEY, e.target.checked ? 'content' : 'title')
                } catch {
                  /* storage disabled */
                }
              }}
              style={{ accentColor: 'var(--fg)' }}
            />
            {tr('Title and slide content')}
          </label>
          <span className="spacer" />
          {addable(current) && openPlaylist && (
            <span>
              {rich('{key} add to playlist', { key: <Kbd>{keyLabel('Mod+Enter')}</Kbd> })}
            </span>
          )}
          <span>
            {rich('{key} open', { key: <Kbd>↵</Kbd> })}
          </span>
          <span>
            {rich('{key} go live', { key: <Kbd>{keyLabel('Shift+Enter')}</Kbd> })}
          </span>
        </div>
      </div>
    </div>,
    document.body
  )
}
