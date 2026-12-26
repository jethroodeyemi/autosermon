/**
 * A dropdown with a search field, for a choice among hundreds.
 *
 * A church's playlists, presentations and items run to thousands, and a
 * native <select> of them was a scroll through all of it with nothing to find
 * one by (12 Oct). This opens a list grouped by folder with a field that
 * narrows it as you type; ↑ ↓ move, Enter picks, Esc closes.
 *
 * Drawn above everything, anchored to its button, so a dialog that scrolls
 * does not cut it off.
 *
 * With a whole library in it, opening the list built a row for every item
 * (about 10,000 elements for 3,000 songs) and each row the pointer crossed
 * drew all of them again. The list now draws the first rows and more as it is
 * scrolled, and a row draws again only when its own highlight changes.
 */
import { appLanguage, tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { pointerMoved } from '@/lib/pointer'
import { cx, useEscapeLayer } from './index'
import { filterOptions, optionHeadings, type SearchOption } from './searchOptions'
import s from './ui.module.css'
import p from './searchSelect.module.css'

export type { SearchOption } from './searchOptions'

/** Rows drawn at first, and added each time the list is scrolled near its end. */
export const LIST_STEP = 200

const OptionRow = React.memo(function OptionRow({
  option,
  index,
  heading,
  on,
  chosen,
  onHover,
  onPick
}: {
  option: SearchOption
  index: number
  heading: string | null
  on: boolean
  chosen: boolean
  onHover: (index: number, e: React.MouseEvent) => void
  onPick: (option: SearchOption) => void
}) {
  return (
    <>
      {heading !== null && <div className={p.group}>{heading}</div>}
      <div
        role="option"
        data-idx={index}
        data-value={option.value}
        aria-selected={chosen}
        className={cx(p.option, on && p.optionOn, chosen && p.optionChosen)}
        onMouseMove={(e) => onHover(index, e)}
        onClick={() => onPick(option)}
      >
        <span className={p.optionLabel}>{option.label}</span>
        {option.sub && <span className={p.optionSub}>{option.sub}</span>}
      </div>
    </>
  )
})

export const SearchSelect: React.FC<{
  value: string
  options: SearchOption[]
  onChange: (value: string) => void
  'aria-label': string
  /** The button's words when nothing is picked. */
  placeholder?: string
  /** A choice listed above the rest, never filtered out: None, No trigger. */
  none?: SearchOption
  disabled?: boolean
  size?: 'sm' | 'md'
  className?: string
}> = ({ value, options, onChange, 'aria-label': label, placeholder = tr('Choose'), none, disabled, size = 'md', className }) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [limit, setLimit] = useState(LIST_STEP)
  const [place, setPlace] = useState<{ left: number; top: number; width: number; maxHeight: number; up: boolean } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // Set when the keyboard moves the highlight, which the list then scrolls to; a row under the pointer is already in view.
  const follow = useRef(false)

  const chosen = (none && none.value === value ? none : options.find((o) => o.value === value)) ?? null

  const shown = useMemo(() => filterOptions(options, query, none), [none, options, query])
  const headings = useMemo(() => optionHeadings(shown, none), [shown, none])
  const drawn = Math.min(shown.length, limit)

  // Placed below the button, or above when there is more room there.
  useLayoutEffect(() => {
    if (!open || !button.current) return
    const box = button.current.getBoundingClientRect()
    const below = window.innerHeight - box.bottom - 8
    const above = box.top - 8
    const up = below < 240 && above > below
    setPlace({ left: box.left, top: up ? box.top - 4 : box.bottom + 4, width: Math.max(box.width, 260), maxHeight: Math.min(420, up ? above : below), up })
  }, [open])

  useEffect(() => {
    if (!follow.current) return
    const row = list.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)
    if (!row) return
    follow.current = false
    row.scrollIntoView({ block: 'nearest' })
  }, [active, place, drawn, shown])

  /*
   * Every way it closes starts the next opening afresh. A click outside used to
   * keep what was typed, and the list opened again already narrowed, short
   * of the item the operator was looking for.
   */
  const shut = useCallback((refocus: boolean): void => {
    setOpen(false)
    setQuery('')
    setLimit(LIST_STEP)
    if (refocus) button.current?.focus()
  }, [])

  const close = useCallback(() => shut(true), [shut])

  const openList = (): void => {
    // Opened on the choice already made, drawn far enough down to show it.
    const at = Math.max(0, filterOptions(options, '', none).findIndex((o) => o.value === value))
    setQuery('')
    setActive(at)
    setLimit(Math.max(LIST_STEP, at + 1 + LIST_STEP / 4))
    follow.current = true
    setOpen(true)
  }

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (panel.current?.contains(t) || button.current?.contains(t)) return
      shut(false)
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [open, shut])

  // Escape closes this list, and the dialog it is in stays open.
  useEscapeLayer(open, close)

  const pick = (o: SearchOption): void => {
    onChange(o.value)
    close()
  }
  const picks = useRef(pick)
  picks.current = pick
  const onPick = useCallback((o: SearchOption) => picks.current(o), [])

  // Only a pointer that really moved points at a row: one the list drew under a resting pointer does not.
  const onHover = useCallback((index: number, e: React.MouseEvent) => {
    if (pointerMoved(e)) setActive(index)
  }, [])

  const moveTo = (index: number): void => {
    follow.current = true
    if (index >= limit) setLimit(index + 1 + LIST_STEP / 4)
    setActive(index)
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (shown.length) moveTo((active + 1) % shown.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (shown.length) moveTo((active - 1 + shown.length) % shown.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const o = shown[active]
      if (o) pick(o)
    } else if (e.key === 'Tab') {
      close()
    }
  }

  const more = shown.length - drawn
  const showMore = (): void => setLimit((l) => l + LIST_STEP)

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        data-value={value}
        disabled={disabled}
        className={cx(s.select, size === 'md' && s.selectMd, p.trigger, className)}
        onClick={() => (open ? shut(false) : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            openList()
          }
        }}
      >
        <span className={cx(p.triggerText, !chosen && p.placeholder)}>{chosen?.label ?? placeholder}</span>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open &&
        place &&
        createPortal(
          <div
            ref={panel}
            className={p.panel}
            style={{
              left: place.left,
              width: place.width,
              ...(place.up ? { bottom: window.innerHeight - place.top } : { top: place.top }),
              maxHeight: place.maxHeight
            }}
            onKeyDown={onKey}
          >
            <input
              autoFocus
              className={p.search}
              placeholder={tr('Search')}
              aria-label={tr('Search {label}', { label: appLanguage() === 'en' ? label.toLowerCase() : label })}
              value={query}
              onChange={(e) => {
                // A new search starts on its first match, from the top of the list.
                setQuery(e.target.value)
                setActive(0)
                setLimit(LIST_STEP)
                follow.current = true
              }}
            />
            <div
              ref={list}
              className={p.list}
              role="listbox"
              aria-label={label}
              onScroll={(e) => {
                const el = e.currentTarget
                if (more > 0 && el.scrollTop + el.clientHeight > el.scrollHeight - 240) showMore()
              }}
            >
              {shown.length === 0 && <div className={p.empty}>{tr('No matches')}</div>}
              {shown.slice(0, drawn).map((o, i) => (
                <OptionRow
                  key={`${o.value}-${i}`}
                  option={o}
                  index={i}
                  heading={headings[i]}
                  on={i === active}
                  chosen={o.value === value}
                  onHover={onHover}
                  onPick={onPick}
                />
              ))}
              {more > 0 && (
                <button
                  type="button"
                  className={p.more}
                  // The search field keeps the keyboard.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={showMore}
                >
                  {trn(Math.min(more, LIST_STEP), 'Show {n} more', 'Show {n} more')}
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
