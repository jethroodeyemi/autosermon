/**
 * An editor with edits not yet saved, and what leaving it costs.
 *
 * The editor registers while it holds unsaved edits. Three things follow:
 * another overlay's Escape no longer closes it (the store's closeOverlays), the
 * assistant's close_windows leaves it open, and closing the window or Exit asks
 * the editor's own question instead of dropping the edits (main/closeGuard.ts).
 */
import { useEffect, useRef } from 'react'
import { useStore } from '@/store'

/** The question each registered editor asks, by key. */
const askers = new Map<string, (quit: boolean) => void>()

/** Records that `key` holds unsaved edits (or no longer does), here and in main. */
export function markUnsavedWork(key: string, on: boolean): void {
  const st = useStore.getState()
  if (st.unsavedWork.includes(key) === on) return
  const next = on ? [...st.unsavedWork, key] : st.unsavedWork.filter((k) => k !== key)
  st.setOverlay({ unsavedWork: next })
  void window.autosermon['app:setUnsaved'](next.length > 0).catch(() => undefined)
}

/** Leaves for good: the window closes, or the app quits, with nothing held back. */
export async function leaveNow(quit: boolean): Promise<void> {
  useStore.getState().setOverlay({ unsavedWork: [] })
  await window.autosermon['app:setUnsaved'](false).catch(() => undefined)
  await window.autosermon[quit ? 'app:quit' : 'window:close']()
}

/** Main saying the window is being closed (or the app quit): the editor with edits asks, else it goes. */
export function leaveRequested(quit: boolean): void {
  const key = useStore.getState().unsavedWork.find((k) => askers.has(k))
  if (key) askers.get(key)?.(quit)
  else void leaveNow(quit)
}

/**
 * `key` holds unsaved edits while `unsaved` is true. `ask` puts the question
 * "Discard unsaved changes?" to the operator when the window is being left.
 */
export function useUnsavedWork(key: string, unsaved: boolean, ask: (quit: boolean) => void): void {
  const asking = useRef(ask)
  asking.current = ask
  useEffect(() => {
    askers.set(key, (quit) => asking.current(quit))
    return () => {
      askers.delete(key)
      markUnsavedWork(key, false)
    }
  }, [key])
  useEffect(() => {
    markUnsavedWork(key, unsaved)
  }, [key, unsaved])
}
