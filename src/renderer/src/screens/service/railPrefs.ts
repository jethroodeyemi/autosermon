/**
 * Small per-desk preferences for the rail pane: which tab, grid or list, how
 * big the thumbnails are. Kept in this computer's storage, like the editor's
 * own preferences; a private window or blocked storage simply forgets them.
 */
import { useCallback, useState } from 'react'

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

export function usePref<T>(key: string, fallback: T, valid: (v: unknown) => v is T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => read(key, fallback, valid))
  const set = useCallback(
    (next: T) => {
      setValue(next)
      try {
        window.localStorage.setItem(key, JSON.stringify(next))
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

export const isNumberIn =
  (lo: number, hi: number) =>
  (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
