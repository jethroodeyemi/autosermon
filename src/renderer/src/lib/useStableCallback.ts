import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * A function whose identity never changes and which always runs the latest
 * `fn` it was given.
 *
 * For handing event handlers to memoised children: a new arrow on every
 * render of the parent defeats `React.memo` on every child it reaches, and a
 * slide grid is three hundred children. Only for handlers called from events
 * and effects, never during render — the latest `fn` is installed after the
 * render that produced it commits.
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: A) => latest.current(...args), [])
}
