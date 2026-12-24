/**
 * Small per-desk preferences for the rail pane: grid or list, how big the
 * thumbnails are, which timers and which message are open. Kept in this
 * computer's storage, like the editor's own preferences; a private window or
 * blocked storage simply forgets them.
 */
import { useCallback, useRef, useState } from 'react'

const read = <T,>(key: string, fallback: T, valid: (v: unknown) => v is T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return fallback
    const parsed: unknown = JSON.parse(raw)
    return valid(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

export function usePref<T>(
  key: string,
  fallback: T,
  valid: (v: unknown) => v is T
): [T, (next: T | ((was: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => read(key, fallback, valid))
  // As last set, drawn yet or not: what a change to it starts from.
  const latest = useRef(value)
  const set = useCallback(
    (next: T | ((was: T) => T)) => {
      latest.current = typeof next === 'function' ? (next as (was: T) => T)(latest.current) : next
      setValue(latest.current)
      try {
        window.localStorage.setItem(key, JSON.stringify(latest.current))
      } catch {
        /* storage unavailable: the choice lasts until the window closes */
      }
    },
    [key]
  )
  return [value, set]
}

export const isOneOf =
  <T extends string>(...options: T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (options as string[]).includes(v)

export const isIdOrNone = (v: unknown): v is string | null => v === null || typeof v === 'string'

export const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string')

export const isNumberIn =
  (lo: number, hi: number) =>
  (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
