/**
 * The Stock shelf: media a church can use before it has built a library.
 *
 * It looks and behaves like any other shelf in the dock — same grid, same
 * tiles, same tooltips — but its contents are searched rather than owned, and
 * nothing is on this machine until the operator saves it. Saving hands the
 * file to the ordinary importer, so from that moment it is theirs and behaves
 * like everything else.
 *
 * The search box is here rather than in the header on purpose. The header
 * search covers what the church already has; this searches somebody else's
 * library, over the network, and the two are not the same question.
 */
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
import s from './service.module.css'


/** Something to look at before a word has been typed. */
const SUGGESTIONS = ['light', 'clouds', 'mountains', 'stained glass', 'candles', 'sunrise']

const runtime = (seconds: number | undefined): string => {
  if (!seconds || !Number.isFinite(seconds)) return ''
  const m = Math.floor(seconds / 60)
  const sec = Math.round(seconds % 60)
  return `${m}:${String(sec).padStart(2, '0')}`
}

/**
 * A download always lands in the library at large, never on the shelf that
 * happened to be open behind this one.
 *
 * Stock is not a folder — it is a search — so "the current shelf" while it is
 * open is whichever one the operator looked at last, which is not a choice
 * they made about this file. Downloads were being filed there and going
 * missing. Unfiled means it appears in All media, which is where someone who
 * has just downloaded something goes to look for it.
 */
export const StockShelf: React.FC = () => {
  const refreshLibrary = useStore((st) => st.refreshLibrary)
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

  /** Only the newest search may write results; an earlier one is stale. */
  const run = useRef(0)

  const search = useCallback(
    async (text: string, want: StockKind) => {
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
    },
    []
  )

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
          push('error', res.error ?? 'That file could not be saved.')
          return
        }
        await refreshLibrary()
        push('success', `“${result.title}” downloaded to All media.`)
      } catch (err) {
        push('error', `Could not save that file. ${err instanceof Error ? err.message : ''}`.trim())
      } finally {
        setSaving(null)
      }
    },
    [push, refreshLibrary]
  )

  return (
    <div className={cx(s.dockGrid, 'scroll')} style={{ alignContent: 'flex-start' }}>
      <div className={s.stockBar}>
        <Segmented<StockKind>
          size="xs"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'image', label: 'Stills', title: 'Photographs and artwork' },
            { value: 'video', label: 'Motion', title: 'Short clips' }
          ]}
        />
        <form
          className={s.stockForm}
          onSubmit={(e) => {
            e.preventDefault()
            void search(query, kind)
          }}
        >
          <InputGroup>
            <SearchIcon size={12} color="var(--fg-subtle)" />
            <input
              value={query}
              placeholder="Search free media…"
              aria-label="Search stock media"
              onChange={(e) => setQuery(e.target.value)}
            />
          </InputGroup>
        </form>
        <Button size="xs" disabled={busy || !query.trim()} onClick={() => void search(query, kind)}>
          {busy ? <Spinner /> : null}
          Search
        </Button>
      </div>

      {results === null ? (
        <div className={s.stockEmpty}>
          <p className={s.dockEmptyText}>
            Free media from Wikimedia Commons, saved into your own library when you pick one. Try{' '}
            {SUGGESTIONS.map((word, i) => (
              <React.Fragment key={word}>
                {i > 0 && ', '}
                <button
                  type="button"
                  className={s.stockSuggest}
                  onClick={() => {
                    setQuery(word)
                    void search(word, kind)
                  }}
                >
                  {word}
                </button>
              </React.Fragment>
            ))}
            .
          </p>
          {kind === 'video' && (
            <p className={s.dockEmptyText}>
              Commons holds documentary and amateur footage rather than worship loops, so motion results are
              a mixed bag.
            </p>
          )}
        </div>
      ) : error ? (
        <div className={s.stockEmpty}>
          <p className={s.dockEmptyText}>{error}</p>
          <Button size="xs" onClick={() => void search(query, kind)}>
            Try again
          </Button>
        </div>
      ) : results.length === 0 ? (
        <div className={s.stockEmpty}>
          <p className={s.dockEmptyText}>Nothing found for “{query.trim()}”.</p>
        </div>
      ) : (
        results.map((r) => {
          const downloaded = held.has(r.title.trim().toLowerCase())
          const busyHere = saving === r.id
          return (
            <button
              key={r.id}
              type="button"
              className={cx(s.dockCell, s.stockCell, busyHere && s.dockCellDragging)}
              title={`${r.title}\n${r.author || 'Unknown author'}${r.licence ? ` · ${r.licence}` : ''}\n${
                downloaded ? 'Already in your media — downloads again' : 'Download into your media library'
              }`}
              disabled={saving !== null}
              onClick={() => void save(r)}
            >
              <span className={s.dockThumb}>
                {r.thumb && <img src={r.thumb} alt="" draggable={false} />}
                {r.kind === 'video' && r.duration ? (
                  <span className={s.stockDuration}>{runtime(r.duration)}</span>
                ) : null}
                {/*
                  Every other tile in this dock puts what you click on the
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
                  ? 'Downloading…'
                  : downloaded
                    ? 'In your media'
                    : r.licence || (r.bytes ? bytes(r.bytes) : '')}
              </span>
            </button>
          )
        })
      )}
    </div>
  )
}
