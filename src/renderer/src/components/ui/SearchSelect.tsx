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
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from './index'
import s from './ui.module.css'
import p from './searchSelect.module.css'

export interface SearchOption {
  value: string
  label: string
  /** The heading it is listed under: a folder's name. */
  group?: string
  /** A second, dimmer line: what it is, how many slides. */
  sub?: string
}

const norm = (text: string): string => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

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
}> = ({ value, options, onChange, 'aria-label': label, placeholder = 'Choose', none, disabled, size = 'md', className }) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [place, setPlace] = useState<{ left: number; top: number; width: number; maxHeight: number; up: boolean } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const chosen = (none && none.value === value ? none : options.find((o) => o.value === value)) ?? null

  const shown = useMemo(() => {
    const q = norm(query.trim())
    const found = q ? options.filter((o) => norm(`${o.label} ${o.group ?? ''} ${o.sub ?? ''}`).includes(q)) : options
    return none && !q ? [none, ...found] : found
  }, [none, options, query])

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
    if (!open) return
    setActive(Math.max(0, shown.findIndex((o) => o.value === value)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    setActive((a) => (a >= shown.length ? 0 : a))
  }, [shown.length])

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (panel.current?.contains(t) || button.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [open])

  const close = (): void => {
    setOpen(false)
    setQuery('')
    button.current?.focus()
  }
  const pick = (o: SearchOption): void => {
    onChange(o.value)
    close()
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      // Only this list: the dialog under it stays open.
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (shown.length) setActive((a) => (a + 1) % shown.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (shown.length) setActive((a) => (a - 1 + shown.length) % shown.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const o = shown[active]
      if (o) pick(o)
    } else if (e.key === 'Tab') {
      close()
    }
  }

  let lastGroup: string | undefined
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
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            setOpen(true)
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
            data-keeps-escape=""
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
              placeholder="Search"
              aria-label={`Search ${label.toLowerCase()}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div ref={list} className={p.list} role="listbox" aria-label={label}>
              {shown.length === 0 && <div className={p.empty}>No matches</div>}
              {shown.map((o, i) => {
                const heading = o.group !== undefined && o.group !== lastGroup && o !== none ? o.group : null
                if (o !== none) lastGroup = o.group
                return (
                  <React.Fragment key={`${o.value}-${i}`}>
                    {heading !== null && <div className={p.group}>{heading}</div>}
                    <div
                      role="option"
                      data-idx={i}
                      data-value={o.value}
                      aria-selected={o.value === value}
                      className={cx(p.option, i === active && p.optionOn, o.value === value && p.optionChosen)}
                      onMouseMove={() => active !== i && setActive(i)}
                      onClick={() => pick(o)}
                    >
                      <span className={p.optionLabel}>{o.label}</span>
                      {o.sub && <span className={p.optionSub}>{o.sub}</span>}
                    </div>
                  </React.Fragment>
                )
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
