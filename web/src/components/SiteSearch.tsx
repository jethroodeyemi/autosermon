'use client'

/**
 * Site search: the header's Search button, the dialog it opens, and the
 * shortcuts (Ctrl+K or ⌘K anywhere, / when not typing in a field).
 *
 * The dialog is a combobox over a listbox: focus stays in the input, ↑ and ↓
 * move `aria-activedescendant`, Enter opens the active result, Esc closes, and
 * focus goes back to whatever opened it. It is a native modal <dialog>, so the
 * page behind is inert while it is up.
 *
 * Other controls open the same dialog with `openSiteSearch` (the docs sidebar
 * has one), passing themselves so focus can return to them.
 */
import { useRouter } from 'next/navigation'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { prepare, search, type Prepared, type SearchResult, type Segment } from '@/lib/search'
import { SEARCH_INDEX, SEARCH_PAGES } from '@/lib/search-index'
import s from './search.module.css'

const OPEN_EVENT = 'site-search:open'

/** Opens the search dialog; focus returns to `from` when it closes. */
export function openSiteSearch(from?: HTMLElement | null): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: from ?? null }))
}

/*
 * The index ships with the page: every search is answered in the browser and
 * nothing is fetched. It is about 45 KB compressed, the text of the docs.
 *
 * It is not split into a chunk loaded on demand because that saves nothing:
 * the header already imports lib/content.ts for its links, and webpack keeps
 * whatever any chunk uses of a module in the one copy the header loads.
 */
let prepared: Prepared[] | null = null

/** The index folded for matching, once, on first use (a few milliseconds). */
const preparedIndex = (): Prepared[] => (prepared ??= prepare(SEARCH_INDEX))

/** What the dialog lists before anything is typed. */
const PAGES: SearchResult[] = SEARCH_PAGES.map((entry) => ({
  entry,
  score: 0,
  title: [{ text: entry.title, hit: false }],
  snippet: []
}))

/** "⌘K" on Apple devices, "Ctrl K" elsewhere; null until the browser has said which. */
function useShortcutLabel(): string | null {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    setLabel(/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? '⌘K' : 'Ctrl K')
  }, [])
  return label
}

/** True when a key press there is typing, so / must not steal it. */
function isField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function SearchIcon({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" aria-hidden focusable="false">
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** The shortcut hint, hidden until it is known so a Mac never flashes "Ctrl K". */
function ShortcutHint(): React.JSX.Element {
  const label = useShortcutLabel()
  return (
    <kbd className={s.kbd} aria-hidden style={label ? undefined : { visibility: 'hidden' }}>
      {label ?? 'Ctrl K'}
    </kbd>
  )
}

function Marked({ segments }: { segments: Segment[] }): React.JSX.Element {
  return (
    <>
      {segments.map((seg, i) =>
        seg.hit ? (
          <mark key={i} className={s.mark}>
            {seg.text}
          </mark>
        ) : (
          <Fragment key={i}>{seg.text}</Fragment>
        )
      )}
    </>
  )
}

/** A search box for a sidebar. It opens the same dialog as the header. */
export function SearchField(): React.JSX.Element {
  return (
    <button
      type="button"
      className={s.field}
      aria-label="Search"
      aria-haspopup="dialog"
      onClick={(e) => openSiteSearch(e.currentTarget)}
    >
      <SearchIcon className={s.icon} />
      <span className={s.fieldLabel}>Search</span>
      <ShortcutHint />
    </button>
  )
}

/** The header's Search button and the dialog. Mount once per page. */
export function SiteSearch(): React.JSX.Element {
  const router = useRouter()
  const uid = useId()
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  /** What had focus before the dialog opened; it gets it back on close. */
  const returnTo = useRef<HTMLElement | null>(null)
  /** Mirrors `open` for listeners that outlive a render. */
  const isOpen = useRef(false)
  /** A press that started on the backdrop, so a drag out of the input does not close. */
  const backdropPress = useRef(false)

  const listId = `${uid}-list`
  const optionId = (i: number): string => `${uid}-opt-${i}`

  const show = useCallback((from?: HTMLElement | null) => {
    if (isOpen.current) return
    const focused = document.activeElement
    returnTo.current = from ?? (focused instanceof HTMLElement && focused !== document.body ? focused : null)
    isOpen.current = true
    setActive(0)
    setOpen(true)
  }, [])

  const hide = useCallback(() => {
    if (!isOpen.current) return
    isOpen.current = false
    setOpen(false)
  }, [])

  useEffect(() => setMounted(true), [])

  // Folds the index while the page is idle, so the first keystroke does not.
  useEffect(() => {
    if (!('requestIdleCallback' in window)) return
    const id = window.requestIdleCallback(() => preparedIndex(), { timeout: 5000 })
    return () => window.cancelIdleCallback(id)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing) return
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (isOpen.current) hide()
        else show()
        return
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isOpen.current && !isField(e.target)) {
        e.preventDefault()
        show()
      }
    }
    const onOpen = (e: Event): void => {
      const from = e instanceof CustomEvent && e.detail instanceof HTMLElement ? e.detail : null
      show(from)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(OPEN_EVENT, onOpen)
    }
  }, [show, hide])

  // The <dialog> follows `open`.
  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      input.current?.focus()
      input.current?.select()
    } else if (!open && d.open) {
      d.close()
    }
  }, [open, mounted])

  const onClosed = (): void => {
    isOpen.current = false
    setOpen(false)
    const to = returnTo.current
    returnTo.current = null
    if (to?.isConnected) to.focus({ preventScroll: true })
  }

  const hasQuery = query.trim() !== ''

  const results: SearchResult[] = useMemo(() => (hasQuery ? search(preparedIndex(), query) : PAGES), [hasQuery, query])

  const current = Math.min(active, Math.max(0, results.length - 1))

  const activeId = results.length > 0 ? optionId(current) : undefined

  // Keeps the active result in view as the arrow keys move it.
  useEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [open, activeId, results])

  /** Opens a result. Same-page anchors are a fragment navigation, which also tells the page. */
  const go = (href: string): void => {
    const url = new URL(href, window.location.href)
    hide()
    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      // The router does not scroll for a URL it is already on, and no router
      // navigation fires hashchange, which is what opens an FAQ answer.
      if (url.hash && url.hash !== window.location.hash) window.location.hash = url.hash
      else if (url.hash) document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView()
      else window.scrollTo({ top: 0 })
      return
    }
    router.push(href)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    const n = results.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (n > 0) setActive((current + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const r = results[current]
      if (r) go(r.entry.href)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      hide()
    }
  }

  const count = results.length
  const announce =
    hasQuery ? (count ? `${count} result${count === 1 ? '' : 's'}` : `No results for “${query.trim()}”`) : ''

  const panel = (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-label="Search"
      onCancel={(e) => {
        e.preventDefault()
        hide()
      }}
      onClose={onClosed}
      onPointerDown={(e) => {
        backdropPress.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropPress.current && e.target === e.currentTarget) hide()
        backdropPress.current = false
      }}
    >
      <div className={s.bar}>
        <SearchIcon className={s.barIcon} />
        <input
          ref={input}
          className={s.input}
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded={count > 0}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          placeholder="Search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={100}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className={s.cancel} onClick={hide}>
          Cancel
        </button>
      </div>

      <div className={s.body}>
        {!hasQuery && count > 0 && (
          <div className={s.group} aria-hidden>
            Pages
          </div>
        )}
        <ul id={listId} role="listbox" aria-label={hasQuery ? 'Results' : 'Pages'} className={s.list} hidden={count === 0}>
          {results.map((r, i) => (
            <li
              key={`${r.entry.href}|${r.entry.title}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === current}
              aria-labelledby={`${optionId(i)}-t`}
              aria-describedby={hasQuery ? `${optionId(i)}-c` : undefined}
              className={s.option}
              onPointerMove={() => {
                if (i !== current) setActive(i)
              }}
            >
              <a
                href={r.entry.href}
                tabIndex={-1}
                className={s.link}
                // Keeps focus in the input, so the arrow keys still work after a click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  e.preventDefault()
                  go(r.entry.href)
                }}
              >
                {hasQuery && (
                  <span id={`${optionId(i)}-c`} className={s.crumb}>
                    {r.entry.crumb}
                  </span>
                )}
                <span id={`${optionId(i)}-t`} className={s.title}>
                  <Marked segments={r.title} />
                </span>
                {r.snippet.length > 0 && (
                  <span className={s.snippet}>
                    <Marked segments={r.snippet} />
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
        {hasQuery && count === 0 && <p className={s.none}>No results for “{query.trim()}”</p>}
      </div>

      <div className={s.foot} aria-hidden>
        <span>
          <kbd className={s.kbd}>↑</kbd>
          <kbd className={s.kbd}>↓</kbd>
          Move
        </span>
        <span>
          <kbd className={s.kbd}>↵</kbd>
          Open
        </span>
        <span>
          <kbd className={s.kbd}>Esc</kbd>
          Close
        </span>
      </div>

      <p className={s.srOnly} aria-live="polite">
        {announce}
      </p>
    </dialog>
  )

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={s.trigger}
        aria-label="Search"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K /"
        onClick={() => show(trigger.current)}
      >
        <SearchIcon className={s.icon} />
        <span className={s.triggerLabel}>Search</span>
        <ShortcutHint />
      </button>
      {/* Portalled out of the header, whose backdrop blur would otherwise contain it. */}
      {mounted && createPortal(panel, document.body)}
    </>
  )
}
