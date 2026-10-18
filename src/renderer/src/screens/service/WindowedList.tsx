/**
 * The Library tab's lower list: every row when it is short, only those on
 * screen when it is long (listWindow.ts says which).
 *
 * It keeps its own scroll position as state, so scrolling draws this list
 * again and nothing around it. Rows are the caller's: each one it draws
 * carries `data-row-at` with its index, which is how the list finds the row
 * with the keyboard focus and keeps it in the page while the list scrolls
 * away from it, as the browser would have kept it before.
 */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FIRST_ROWS, WINDOW_FROM, drawnRuns, revealTop, rowOffsets, rowsToDraw, spacerHeight, type RowRange } from './listWindow'

export interface WindowedListHandle {
  /** Scrolls row `index` into view, nearest, whether or not it is drawn. */
  reveal: (index: number) => void
}

export interface WindowedListProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  count: number
  /** Each row's height with what follows it before the next; every row is ROW_PITCH when left out. */
  pitch?: (index: number) => number
  /** The React key of row `index`, which also names it while it is pinned. */
  rowKey: (index: number) => string
  renderRow: (index: number) => React.ReactNode
  /** Rows that stay in the page however far the list is scrolled, by key: the one being dragged. */
  pinnedKeys?: readonly string[]
  /** Called after each draw of a long list, to measure rows the CSS does not give a fixed height. */
  onDraw?: (list: HTMLDivElement) => void
  spacerClassName?: string
}

export const WindowedList = forwardRef<WindowedListHandle, WindowedListProps>(function WindowedList(
  { count, pitch, rowKey, renderRow, pinnedKeys, onDraw, spacerClassName, onScroll, onFocus, ...rest },
  ref
) {
  const listRef = useRef<HTMLDivElement>(null)
  const windowed = count > WINDOW_FROM
  const offsets = useMemo(() => rowOffsets(count, pitch), [count, pitch])
  // Read by the scroll and resize handlers, which outlive the render that made them.
  const offsetsRef = useRef(offsets)
  offsetsRef.current = offsets

  const [range, setRange] = useState<RowRange>(FIRST_ROWS)
  const sync = useCallback(() => {
    const el = listRef.current
    // Hidden with its page (App.tsx Freeze) it measures nothing: what is drawn stays.
    if (!el || el.clientHeight === 0) return
    const top = el.scrollTop
    const height = el.clientHeight
    setRange((cur) => rowsToDraw(cur, offsetsRef.current, top, height))
  }, [])
  useLayoutEffect(() => {
    if (windowed) sync()
  }, [windowed, offsets, sync])
  useEffect(() => {
    const el = listRef.current
    if (!el || !windowed || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(sync)
    watch.observe(el)
    return () => watch.disconnect()
  }, [windowed, sync])
  useLayoutEffect(() => {
    if (windowed && listRef.current) onDraw?.(listRef.current)
  })

  /*
   * The row last given the focus stays in the page. Taken out, it would take
   * the focus with it: Ctrl+A, Esc and Delete would stop reaching the list,
   * and a dialog closed over it would have nowhere to hand the focus back.
   */
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const focusIn = (e: React.FocusEvent<HTMLDivElement>): void => {
    onFocus?.(e)
    if (!windowed) return
    const at = (e.target as HTMLElement).closest?.('[data-row-at]')?.getAttribute('data-row-at')
    const index = at === null || at === undefined ? NaN : Number(at)
    if (!Number.isInteger(index) || index < 0 || index >= count) return
    const key = rowKey(index)
    setFocusKey((cur) => (cur === key ? cur : key))
  }

  useImperativeHandle(
    ref,
    () => ({
      reveal: (index) => {
        const el = listRef.current
        if (!el || index < 0 || index >= count) return
        if (!windowed) {
          el.querySelector<HTMLElement>(`[data-row-at="${index}"]`)?.scrollIntoView({ block: 'nearest' })
          return
        }
        const to = revealTop(offsetsRef.current, index, el.scrollTop, el.clientHeight)
        if (to === null) return
        el.scrollTop = to
        // Drawn now, not on the scroll event a frame later.
        sync()
      }
    }),
    [count, windowed, sync]
  )

  const rows: React.ReactNode[] = []
  if (!windowed) {
    for (let i = 0; i < count; i++) rows.push(renderRow(i))
  } else {
    const keys = [focusKey, ...(pinnedKeys ?? [])].filter((k): k is string => !!k)
    const pinned: number[] = []
    if (keys.length) {
      const wanted = new Set(keys)
      for (let i = 0; i < count && pinned.length < wanted.size; i++) if (wanted.has(rowKey(i))) pinned.push(i)
    }
    const spacer = (from: number, to: number): React.ReactNode => (
      <div
        key={`spacer:${from}`}
        className={spacerClassName}
        data-list-spacer
        aria-hidden
        style={{ height: spacerHeight(offsets, from, to) }}
      />
    )
    let at = 0
    for (const [from, to] of drawnRuns(count, range, pinned)) {
      if (from > at) rows.push(spacer(at, from))
      for (let i = from; i < to; i++) rows.push(renderRow(i))
      at = to
    }
    if (count > at) rows.push(spacer(at, count))
  }

  return (
    <div
      {...rest}
      ref={listRef}
      onScroll={(e) => {
        onScroll?.(e)
        if (windowed) sync()
      }}
      onFocus={focusIn}
    >
      {rows}
    </div>
  )
})
