/**
 * Stock: media a church can use before it has built a library.
 *
 * A source in the media bin's sidebar, beside the church's own shelves. Its
 * tiles look like every other tile in the bin, but its contents are searched
 * rather than owned, and nothing is on this machine until the operator saves
 * it. Saving hands the file to the ordinary importer, so from that moment it
 * is theirs and behaves like everything else.
 *
 * Its search sits in the bin's header while it is open. The header search of
 * the app covers what the church already has; this searches somebody else's
 * library, over the network, and the two are not the same question.
 */
import { tr } from '@shared/i18n'
import { rich } from '@/lib/rich'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { StockKind, StockResult } from '@shared/ipc'
import { useStore } from '@/store'
import {
  Button,
  CheckIcon,
  DownloadIcon,
  InputGroup,
  SearchIcon,
  Segmented,
  Spinner,
  cx,
  useToast
} from '@/components/ui'
import { bytes } from '@/components/media/shared'
import { filterByName, formatDuration } from '@/lib/mediaBin'
import s from './mediaBin.module.css'

/** Something to look at before a word has been typed. */
/** What the shelf is asked for, in the English it answers best, and what each is called. */
const SUGGESTIONS = [
  { search: 'light', get label() { return tr('light') } },
  { search: 'clouds', get label() { return tr('clouds') } },
  { search: 'mountains', get label() { return tr('mountains') } },
  { search: 'stained glass', get label() { return tr('stained glass') } },
  { search: 'candles', get label() { return tr('candles') } },
  { search: 'sunrise', get label() { return tr('sunrise') } }
]

export interface StockShelfProps {
  /** The bin's own header controls — sidebar, back, forward, where — which this view's search sits beside. */
  nav: React.ReactNode
  /** The bin's Filter, applied to the results by title. */
  filter: string
}

/**
 * A download always lands in the library at large, never on the shelf that
 * happened to be open before.
 *
 * Stock is not a folder — it is a search — so "the current shelf" while it is
 * open is whichever one the operator looked at last, which is not a choice
 * they made about this file. Downloads were being filed there and going
 * missing. Unfiled means it appears in All media, which is where someone who
 * has just downloaded something goes to look for it.
 */
export const StockShelf: React.FC<StockShelfProps> = ({ nav, filter }) => {
  const media = useStore((st) => st.media)
  const { push } = useToast()

  const [kind, setKind] = useState<StockKind>('image')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<StockResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  /**
   * Titles already in the library that came from here.
   *
   * The importer dedupes by content, so downloading the same picture twice is
   * harmless — but offering it as though it were new is not, because the
   * operator cannot tell what they already have.
   */
  const held = useMemo(
    () =>
      new Set(
        media
          .filter((a) => (a.credit ?? '').includes('Wikimedia Commons'))
          .map((a) => a.name.trim().toLowerCase())
      ),
    [media]
  )

  const shown = useMemo(() => (results ? filterByName(results, filter, (r) => r.title) : null), [results, filter])

  /** Only the newest search may write results; an earlier one is stale. */
  const run = useRef(0)

  const search = useCallback(async (text: string, want: StockKind) => {
    const terms = text.trim()
    if (!terms) {
      setResults(null)
      setError(null)
      return
    }
    const mine = ++run.current
    setBusy(true)
    setError(null)
    try {
      const found = await window.autosermon['stock:search'](want, terms)
      if (run.current !== mine) return
      setResults(found)
    } catch (err) {
      if (run.current !== mine) return
      setResults([])
      // Offline on a Sunday is ordinary, so this is a sentence, not a stack.
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (run.current === mine) setBusy(false)
    }
  }, [])

  // Switching between stills and motion re-runs whatever was asked for.
  useEffect(() => {
    if (query.trim()) void search(query, kind)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  const save = useCallback(
    async (result: StockResult) => {
      setSaving(result.id)
      try {
        const res = await window.autosermon['stock:save'](result, null)
        if (!res.ok) {
          push('error', res.error ?? tr('That file could not be saved.'))
          return
        }
        // Not read back here: the save announces itself, and the store reads the media for it.
        push('success', tr('“{title}” downloaded to All media.', { title: result.title }))
      } catch (err) {
        push('error', tr('Could not save that file. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      } finally {
        setSaving(null)
      }
    },
    [push]
  )

  return (
    <>
      <div className={s.binHead}>
        {nav}
        <div className={s.stockBar}>
          <Segmented<StockKind>
            size="xs"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'image', label: tr('Stills') },
              { value: 'video', label: tr('Motion') }
            ]}
          />
          <form
            className={s.stockForm}
            onSubmit={(e) => {
              e.preventDefault()
              void search(query, kind)
            }}
          >
            <InputGroup style={{ height: 22 }}>
              <SearchIcon size={12} color="var(--fg-subtle)" />
              <input
                value={query}
                placeholder={tr('Search free media…')}
                aria-label={tr('Search stock media')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </InputGroup>
          </form>
          <Button size="xs" disabled={busy || !query.trim()} onClick={() => void search(query, kind)}>
            {busy ? <Spinner /> : null}
            {tr('Search')}
          </Button>
        </div>
      </div>

      <div className={cx(s.dockGrid, s.stockGrid)} data-stock-grid>
        {shown === null ? (
          <div className={s.stockEmpty}>
            <p className={s.dockEmptyText}>
              {rich('Try {words}.', {
                words: SUGGESTIONS.map((word, i) => (
                  <React.Fragment key={word.search}>
                    {i > 0 && ', '}
                    <button
                      type="button"
                      className={s.stockSuggest}
                      onClick={() => {
                        setQuery(word.search)
                        void search(word.search, kind)
                      }}
                    >
                      {word.label}
                    </button>
                  </React.Fragment>
                ))
              })}
            </p>
          </div>
        ) : error ? (
          <div className={s.stockEmpty}>
            <p className={s.dockEmptyText}>{error}</p>
            <Button size="xs" onClick={() => void search(query, kind)}>
              {tr('Try again')}
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <div className={s.stockEmpty}>
            <p className={s.dockEmptyText}>
              {results && results.length > 0 ? tr('Nothing matches “{text}”', { text: filter.trim() }) : tr('Nothing found for “{text}”', { text: query.trim() })}
            </p>
          </div>
        ) : (
          shown.map((r) => {
            const downloaded = held.has(r.title.trim().toLowerCase())
            const busyHere = saving === r.id
            const length = r.kind === 'video' ? formatDuration(r.duration) : ''
            return (
              <button
                key={r.id}
                type="button"
                className={cx(s.dockCell, s.stockCell, busyHere && s.dockCellDragging)}
                title={`${r.title}\n${r.author || tr('Unknown author')}${r.licence ? ` · ${r.licence}` : ''}\n${
                  downloaded ? tr('In your media · click to download again') : tr('Click to download')
                }`}
                disabled={saving !== null}
                onClick={() => void save(r)}
              >
                <span className={s.dockThumb}>
                  {r.thumb && <img src={r.thumb} alt="" draggable={false} loading="lazy" decoding="async" />}
                  {length ? <span className={s.stockDuration}>{length}</span> : null}
                  {/*
                    Every other tile in this bin puts what you click on the
                    screen. These do not — they fetch a file — and nothing said
                    so, so the badge does.
                  */}
                  <span className={cx(s.stockGet, downloaded && s.stockGetHave)} aria-hidden>
                    {busyHere ? <Spinner /> : downloaded ? <CheckIcon size={12} /> : <DownloadIcon size={12} />}
                  </span>
                </span>
                <span className={s.dockName}>{r.title}</span>
                <span className={s.stockMeta}>
                  {busyHere
                    ? tr('Downloading…')
                    : downloaded
                      ? tr('In your media')
                      : r.licence || (r.bytes ? bytes(r.bytes) : '')}
                </span>
              </button>
            )
          })
        )}
      </div>
    </>
  )
}
