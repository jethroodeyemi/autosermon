/**
 * The command palette (Mod+K).
 *
 * One search box over everything the operator can reach: service items,
 * playlists, individual slides, themes, text templates, schedule sessions and —
 * when the query reads like scripture — actual verses. Enter opens a result on
 * the right screen, Shift+Enter sends it straight to the program output.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SearchResult } from '@shared/types'
import { useStore } from '@/store'
import { Button, Kbd, SearchIcon, Spinner, cx } from '@/components/ui'
import s from './overlays.module.css'
import { keyLabel } from '@/lib/chord'

/** What `library:search` hands back, plus the fields we need to act on it. */
interface Hit {
  id: string
  kind: string
  title: string
  sub: string
  color: string
  slideIndex?: number
}

type Row = { key: string; hit: Hit } | { key: string; verse: SearchResult }

const isVerseRow = (r: Row): r is { key: string; verse: SearchResult } => 'verse' in r

const RECENTS_KEY = 'autosermon.palette.recents'
const SCOPE_KEY = 'autosermon.palette.scope'
const RECENTS_MAX = 6

const readRecents = (): Hit[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is Hit => !!x && typeof (x as Hit).id === 'string').slice(0, RECENTS_MAX)
  } catch {
    return []
  }
}

const writeRecent = (hit: Hit): void => {
  try {
    const key = `${hit.kind}:${hit.id}:${hit.slideIndex ?? ''}`
    const next = [hit, ...readRecents().filter((h) => `${h.kind}:${h.id}:${h.slideIndex ?? ''}` !== key)]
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

/** Fallback dot colour when the index did not supply one. */
const dotFor = (kind: string, color?: string): string => {
  if (color) return color
  switch (kind) {
    case 'playlist':
      return 'var(--info)'
    case 'theme':
    case 'template':
      return 'var(--accent)'
    case 'session':
    case 'schedule':
      return 'var(--fg-muted)'
    case 'song':
      return 'var(--danger)'
    default:
      return 'var(--info)'
  }
}

export const CommandPalette: React.FC = () => {
  const open = useStore((st) => st.searchOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const items = useStore((st) => st.items)
  const playlists = useStore((st) => st.playlists)
  const themes = useStore((st) => st.themes)
  const templates = useStore((st) => st.templates)
  const schedules = useStore((st) => st.schedules)
  const translation = useStore((st) => st.translation)
  const threshold = useStore((st) => st.settings?.bible.threshold ?? 80)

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
            mode: 'auto',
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
  }, [open, trimmed, short, translation, threshold, reload])

  /* "Title and slide content" off = titles only, so drop slide-body matches. */
  const filtered = useMemo(() => {
    if (scopeContent) return hits
    const lower = trimmed.toLowerCase()
    return hits.filter((h) => h.kind !== 'slide' && h.title.toLowerCase().includes(lower))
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
          const pl = st.playlists.find((p) => p.id === hit.id)
          if (live && pl?.itemIds[0]) await st.goLiveSlide(pl.itemIds[0], 0)
          else st.setActivePlaylist(hit.id)
          st.setScreen('service')
          break
        }
        case 'theme': {
          const theme = st.themes.find((t) => t.id === hit.id)
          if (live && theme) await st.goLive({ type: 'message', text: theme.sampleText })
          else st.setSettingsPage('themes')
          break
        }
        case 'template':
          st.setSettingsPage('templates')
          break
        case 'session':
        case 'schedule':
          if (live) await window.autosermon['timer:startSession'](hit.id)
          st.setScreen('timer')
          break
        default: {
          const index = hit.slideIndex ?? 0
          if (live) {
            await st.goLiveSlide(hit.id, index)
          } else {
            st.setActiveItem(hit.id)
            st.selectSlide(index)
            st.setScreen('service')
          }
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
    } else if (e.key === 'Enter') {
      const row = flat[active]
      if (row) {
        e.preventDefault()
        run(row, e.shiftKey)
      }
    }
  }

  const indexed = useMemo(
    () =>
      items.length +
      items.reduce((n, i) => n + i.slides.length, 0) +
      playlists.length +
      themes.length +
      templates.length +
      schedules.reduce((n, sc) => n + sc.sessions.length, 0),
    [items, playlists, themes, templates, schedules]
  )

  if (!open) return null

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

        <div className={s.palList} ref={listRef} id="palette-results" role="listbox" aria-label="Results">
          {error && (
            <div className={s.errorBox} style={{ margin: 8 }}>
              <span style={{ flex: 1 }}>Search is unavailable. {error}</span>
              <Button size="xs" onClick={() => setReload((n) => n + 1)} title="Run the search again">
                Retry
              </Button>
            </div>
          )}

          {!error && sections.length === 0 && (
            <div className={s.palState}>
              {short ? (
                <>
                  <span>Search items, slides, playlists, themes and scripture.</span>
                  <span className="mono" style={{ color: 'var(--fg-faint)' }}>
                    Try “Amazing Grace”, “John 3:16” or “for God so loved”
                  </span>
                </>
              ) : busy ? (
                <span>Searching…</span>
              ) : (
                <>
                  <span>No results for “{trimmed}”.</span>
                  <Button
                    size="sm"
                    title="Run a full scripture search on this phrase"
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
                const sub = isVerseRow(row) ? row.verse.verse.text : row.hit.sub
                const kind = isVerseRow(row)
                  ? row.verse.verse.translation.toLowerCase()
                  : row.hit.kind + (row.hit.slideIndex !== undefined ? ` ${row.hit.slideIndex + 1}` : '')
                const color = isVerseRow(row) ? 'var(--success)' : dotFor(row.hit.kind, row.hit.color)
                return (
                  <button
                    key={row.key}
                    type="button"
                    data-idx={idx}
                    id={`palette-option-${idx}`}
                    role="option"
                    aria-selected={idx === active}
                    className={cx(s.palRow, idx === active && s.palRowOn)}
                    title={`${title} — Enter to open, Shift+Enter to go live`}
                    onMouseEnter={() => setActive(idx)}
                    onClick={(e) => run(row, e.shiftKey)}
                  >
                    <span className={s.palDot} style={{ background: color }} />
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

        <div className={s.palFoot}>
          <label className={s.palCheck} title="Search slide text as well as titles">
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
          <span>
            · artist always included · {indexed} item{indexed === 1 ? '' : 's'} indexed
          </span>
          <span className="spacer" />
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
