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
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SearchResult } from '@shared/types'
import { quickSearchMode } from '@shared/bible-search'
import { useStore } from '@/store'
import { Button, Kbd, SearchIcon, Spinner, cx, useToast } from '@/components/ui'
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
  /** An item's own kind (song, presentation…). */
  itemKind?: string
  /** Found by its words, not its name: the line that matched, on slideIndex. */
  match?: string
}

type Row = { key: string; hit: Hit } | { key: string; verse: SearchResult }

const isVerseRow = (r: Row): r is { key: string; verse: SearchResult } => 'verse' in r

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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [scopeContent, setScopeContent] = useState(readScope)
  const [recents, setRecents] = useState<Hit[]>([])
  const [reload, setReload] = useState(0)

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)

  /* Reset on every open so the palette always starts clean. */
  useEffect(() => {
    if (!open) return
    setQ('')
    setHits([])
    setVerses([])
    setError(null)
    setActive(0)
    setRecents(readRecents())
    const t = setTimeout(() => inputRef.current?.focus(), 0)
    return () => clearTimeout(t)
  }, [open])

  const trimmed = q.trim()
  const short = trimmed.length < 2

  /* Debounced search across the library and, when it reads like scripture, the Bible. */
  useEffect(() => {
    if (!open || short) {
      setHits([])
      setVerses([])
      setBusy(false)
      setError(null)
      return
    }
    const id = ++requestRef.current
    setBusy(true)
    const timer = setTimeout(() => {
      void (async () => {
        const api = window.autosermon
        try {
          const found = (await api['library:search'](trimmed)) as Hit[]
          if (requestRef.current !== id) return
          setHits(found)
          setError(null)
        } catch (err) {
          if (requestRef.current !== id) return
          setHits([])
          setError(err instanceof Error ? err.message : String(err))
        }

        // Scripture: run when the query parses as a reference, or is a phrase.
        let scriptural = trimmed.split(/\s+/).filter(Boolean).length > 3
        if (!scriptural) {
          try {
            scriptural = (await api['bible:parseRef'](trimmed)).length > 0
          } catch {
            scriptural = false
          }
        }
        if (requestRef.current !== id) return
        if (!scriptural) {
          setVerses([])
          setBusy(false)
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
          if (requestRef.current === id) setBusy(false)
        }
      })()
    }, 120)
    return () => clearTimeout(timer)
  }, [open, trimmed, short, translation, threshold, searchMode, reload])

  /* "Title and slide content" off = titles only, so drop slide-body matches. */
  const filtered = useMemo(() => {
    if (scopeContent) return hits
    const lower = trimmed.toLowerCase()
    return hits.filter((h) => h.kind !== 'slide' && !h.match && h.title.toLowerCase().includes(lower))
  }, [hits, scopeContent, trimmed])

  const sections = useMemo(() => {
    if (short) {
      return recents.length
        ? [{ id: 'recent', label: 'Recent', rows: recents.map<Row>((h, i) => ({ key: `r${i}`, hit: h })) }]
        : []
    }
    const out: Array<{ id: string; label: string; rows: Row[] }> = []
    if (filtered.length) {
      out.push({
        id: 'lib',
        label: `Results for “${trimmed}”`,
        rows: filtered.map<Row>((h, i) => ({ key: `l${i}-${h.id}-${h.slideIndex ?? ''}`, hit: h }))
      })
    }
    if (verses.length) {
      out.push({
        id: 'bible',
        label: 'Scripture',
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

  const openHit = useCallback(
    async (hit: Hit, live: boolean): Promise<void> => {
      const st = useStore.getState()
      writeRecent(hit)
      switch (hit.kind) {
        case 'playlist': {
          // The first song, not a heading: a running order holds both.
          const pl = st.playlists.find((p) => p.id === hit.id)
          const first = pl?.itemIds.find((id) => st.items.some((i) => i.id === id))
          st.showPlaylist(hit.id)
          st.setScreen('service')
          if (live && first) await st.goLiveSlide(first, 0)
          break
        }
        case 'theme':
          st.setSettingsPage('themes')
          break
        case 'template':
          st.setSettingsPage('templates')
          break
        case 'session':
        case 'schedule': {
          // The Timer shows one schedule: bring this item's up before starting it.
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
   * meant opening each item and finding its row in the library (12 Oct).
   */
  const addable = (row: Row | null): row is { key: string; hit: Hit } =>
    !!row && !isVerseRow(row) && (row.hit.kind === 'item' || row.hit.kind === 'slide')
  const addToPlaylist = useCallback(
    async (hit: Hit): Promise<void> => {
      const st = useStore.getState()
      const target = st.playlists.find((p) => p.id === st.activePlaylistId)
      if (!target) return
      if (target.itemIds.includes(hit.id)) {
        push('info', `Already in “${target.name}”`)
        return
      }
      try {
        await st.savePlaylist({ ...target, itemIds: [...target.itemIds, hit.id], updatedAt: Date.now() })
        writeRecent(hit)
        push('success', `Added to “${target.name}”`)
      } catch (err) {
        push('error', `Could not add to “${target.name}”. ${err instanceof Error ? err.message : ''}`.trim())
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
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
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

  if (!open) return null

  const current = flat[active] ?? null
  let cursor = -1

  return createPortal(
    <div className={s.palBackdrop} onClick={close} role="presentation">
      <div
        className={s.palette}
        role="dialog"
        aria-modal="true"
        aria-label="Search the library"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={s.palSearch}>
          <SearchIcon color="var(--fg-subtle)" size={16} />
          <input
            ref={inputRef}
            className={s.palInput}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            placeholder="Search title, artist, lyric, chorus or verse…"
            aria-label="Search title, artist, lyric, chorus or verse"
            role="combobox"
            aria-expanded
            aria-controls="palette-results"
            aria-autocomplete="list"
            aria-activedescendant={`palette-option-${active}`}
            spellCheck={false}
          />
          {busy && <Spinner />}
          <Kbd>Esc</Kbd>
        </div>

        <div className={s.palBody}>
          <div className={cx(s.palList, current && s.palListBeside)} ref={listRef} id="palette-results" role="listbox" aria-label="Results">
            {error && (
              <div className={s.errorBox} style={{ margin: 8 }}>
                <span style={{ flex: 1 }}>Search is unavailable. {error}</span>
                <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            )}

            {!error && sections.length === 0 && !short && (
              <div className={s.palState}>
                {busy ? (
                  <span>Searching…</span>
                ) : (
                  <>
                    <span>No results for “{trimmed}”</span>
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
                      Search scripture for “{trimmed.length > 24 ? `${trimmed.slice(0, 24)}…` : trimmed}”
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
                  const title = isVerseRow(row) ? row.verse.verse.ref : row.hit.title
                  const sub = isVerseRow(row) ? row.verse.verse.text : row.hit.match ? `“${row.hit.match}”` : row.hit.sub
                  const kind = isVerseRow(row)
                    ? row.verse.verse.translation.toLowerCase()
                    : row.hit.kind === 'item'
                      ? row.hit.match && row.hit.slideIndex !== undefined
                        ? `slide ${row.hit.slideIndex + 1}`
                        : (row.hit.itemKind ?? 'item')
                      : row.hit.kind + (row.hit.slideIndex !== undefined ? ` ${row.hit.slideIndex + 1}` : '')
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
          {current && (
            <PalettePreview
              hit={isVerseRow(current) ? null : current.hit}
              verse={isVerseRow(current) ? current.verse : null}
              onOpen={(slideIndex) =>
                isVerseRow(current) ? run(current, false) : void openHit({ ...current.hit, slideIndex }, false)
              }
              onAdd={addable(current) ? () => void addToPlaylist(current.hit) : undefined}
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
            Title and slide content
          </label>
          <span className="spacer" />
          {addable(current) && openPlaylist && (
            <span>
              <Kbd>{keyLabel('Mod+Enter')}</Kbd> add to playlist
            </span>
          )}
          <span>
            <Kbd>↵</Kbd> open
          </span>
          <span>
            <Kbd>{keyLabel('Shift+Enter')}</Kbd> go live
          </span>
        </div>
      </div>
    </div>,
    document.body
  )
}
