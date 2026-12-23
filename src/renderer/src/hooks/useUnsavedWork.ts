/**
 * An editor with edits not yet saved, and what leaving it costs.
 *
 * The editor registers while it holds unsaved edits. Two things follow: the
 * assistant saves it before closing it or opening another in its place, and
 * closing the window or Exit saves it first (main/closeGuard.ts). The editor's
 * question, "Discard unsaved changes?", is for edits that could not be saved.
 */
import { useEffect, useRef } from 'react'
import { useStore } from '@/store'

export interface UnsavedEditor {
  /** Saves what is unsaved; false when it could not be. */
  save: () => Promise<boolean>
  /** Puts "Discard unsaved changes?" to the operator as the window is being left (or the app quit). */
  ask: (quit: boolean) => void
}

/** Each registered editor, by key. */
const editors = new Map<string, () => UnsavedEditor>()

/** Registers the editor `key` until the function returned is called, which lets go of what it held. */
export function registerEditor(key: string, editor: () => UnsavedEditor): () => void {
  editors.set(key, editor)
  return () => {
    editors.delete(key)
    markUnsavedWork(key, false)
  }
}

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

/** Saves what the editor `key` holds; true when nothing of it is left unsaved. */
export async function saveUnsavedWork(key: string): Promise<boolean> {
  if (!useStore.getState().unsavedWork.includes(key)) return true
  const editor = editors.get(key)
  if (!editor || !(await editor().save())) return false
  markUnsavedWork(key, false)
  return true
}

/**
 * Main saying the window is being closed (or the app quit): each editor with
 * edits saves them, and the first that cannot asks. With none left, it goes.
 */
export async function leaveRequested(quit: boolean): Promise<void> {
  for (const key of useStore.getState().unsavedWork.filter((k) => editors.has(k))) {
    if (await saveUnsavedWork(key)) continue
    editors.get(key)?.().ask(quit)
    return
  }
  await leaveNow(quit)
}

/** `key` holds unsaved edits while `unsaved` is true, and this is how it saves them or asks about them. */
export function useUnsavedWork(key: string, unsaved: boolean, editor: UnsavedEditor): void {
  const latest = useRef(editor)
  latest.current = editor
  useEffect(() => registerEditor(key, () => latest.current), [key])
  useEffect(() => {
    markUnsavedWork(key, unsaved)
  }, [key, unsaved])
}
