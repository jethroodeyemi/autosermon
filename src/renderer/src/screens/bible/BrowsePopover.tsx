/**
 * "Browse Bible" — the three-column books / chapters / verses drill-down that
 * hangs under the Bible tab's control row.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { BibleBook } from '@shared/types'
import { Button, Popover, Spinner, cx } from '@/components/ui'
import s from './bible.module.css'

export interface BrowsePopoverProps {
  open: boolean
  onClose: () => void
  translation: string
  /** Where the reference form currently points, so the columns open there. */
  book: string
  chapter: number
  onPick: (book: string, chapter: number, verse: number) => void
  onInstall: () => void
}

export const BrowsePopover: React.FC<BrowsePopoverProps> = ({
  open,
  onClose,
  translation,
  book,
  chapter,
  onPick,
  onInstall
}) => {
  const [books, setBooks] = useState<BibleBook[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [selBook, setSelBook] = useState(book)
  const [selChapter, setSelChapter] = useState(chapter)
  const [filter, setFilter] = useState('')
  const bookRef = useRef<HTMLButtonElement>(null)
  const chapterRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    setSelBook(book)
    setSelChapter(chapter)
    setFilter('')
  }, [open, book, chapter])

  useEffect(() => {
    if (!open) return
    let alive = true
    setError(null)
    window.autosermon['bible:books'](translation)
      .then((list) => {
        if (alive) setBooks(list)
      })
      .catch((err: unknown) => {
        if (alive) {
          setBooks([])
          setError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      alive = false
    }
  }, [open, translation, reload])

  // Scroll the current book and chapter into view whenever the popover opens.
  useEffect(() => {
    if (!open || !books) return
    bookRef.current?.scrollIntoView({ block: 'nearest' })
    chapterRef.current?.scrollIntoView({ block: 'nearest' })
  }, [open, books, selBook, selChapter])

  const shownBooks = useMemo(() => {
    if (!books) return []
    const q = filter.trim().toLowerCase()
    if (!q) return books
    return books.filter((b) => b.name.toLowerCase().includes(q) || b.abbr.toLowerCase().includes(q))
  }, [books, filter])

  /*
   * The reference form hands over whatever it parsed out of free text, which
   * is not always a book's exact, saved name: "Psalm 23" names the book
   * "Psalm", not "Psalms"; "Ps" and "1 Cor" are abbreviations. An exact match
   * alone fell through all three straight to `books[0]` — Genesis, every
   * time — with nothing to say the reference had not actually been found.
   */
  const current = useMemo(() => {
    if (!books) return undefined
    const q = selBook.trim().toLowerCase()
    return (
      books.find((b) => b.name.toLowerCase() === q) ??
      books.find((b) => b.abbr.toLowerCase() === q) ??
      books.find((b) => b.name.toLowerCase().startsWith(q)) ??
      books[0]
    )
  }, [books, selBook])
  const chapterCount = current?.chapters ?? 0
  const verseCount = current?.verseCounts[selChapter - 1] ?? 0

  return (
    <Popover open={open} onClose={onClose} className={s.browse} style={{ right: 0, top: 34 }}>
      <div className={s.browseCol}>
        <div className={s.browseColHead}>{translation} books</div>
        <input
          className={s.browseSearch}
          placeholder="Filter books"
          aria-label="Filter books"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className={cx(s.browseColBody, 'scroll')}>
          {books === null && (
            <p className={s.popNote}>
              <Spinner /> Loading {translation}…
            </p>
          )}
          {books !== null && books.length === 0 && (
            <div className={s.browseEmpty}>
              <p className={s.popNote}>
                {error ? `Could not read ${translation}. ${error}` : `${translation} is not installed`}
              </p>
              <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
              <Button size="xs" onClick={onInstall}>
                Install translations
              </Button>
            </div>
          )}
          {shownBooks.map((b) => {
            // The book the other two columns show, however the reference spelled it ("Psalm", "1 Cor").
            const on = b.index === current?.index
            return (
              <button
                key={b.index}
                type="button"
                ref={on ? bookRef : undefined}
                className={cx(s.browseItem, on && s.browseItemOn)}
                title={`${b.name} · ${b.chapters} chapters`}
                onClick={() => {
                  setSelBook(b.name)
                  setSelChapter(1)
                }}
              >
                {b.name}
                <span className={s.browseChevron}>›</span>
              </button>
            )
          })}
          {books !== null && books.length > 0 && shownBooks.length === 0 && (
            <p className={s.popNote}>No book matches “{filter.trim()}”</p>
          )}
        </div>
      </div>

      <div className={s.browseCol}>
        <div className={s.browseColHead}>{current?.name ?? selBook} chapters</div>
        <div className={cx(s.browseColBody, 'scroll')}>
          {Array.from({ length: chapterCount }, (_, i) => i + 1).map((n) => {
            const on = n === selChapter
            return (
              <button
                key={n}
                type="button"
                ref={on ? chapterRef : undefined}
                className={cx(s.browseItem, s.browseMono, on && s.browseItemOn)}
                title={`${current?.name ?? selBook} ${n}`}
                onClick={() => setSelChapter(n)}
              >
                {n}
                <span className={s.browseChevron}>›</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className={s.browseCol}>
        <div className={s.browseColHead}>
          {current?.name ?? selBook} {selChapter} verses
        </div>
        <div className={cx(s.browseColBody, 'scroll')}>
          {Array.from({ length: verseCount }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              className={cx(s.browseItem, s.browseMono)}
              title={`Load ${current?.name ?? selBook} ${selChapter}:${n}`}
              onClick={() => {
                onPick(current?.name ?? selBook, selChapter, n)
                onClose()
              }}
            >
              {n}
            </button>
          ))}
          {verseCount === 0 && books !== null && books.length > 0 && (
            <p className={s.popNote}>Pick a chapter</p>
          )}
        </div>
      </div>
    </Popover>
  )
}
