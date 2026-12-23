/**
 * "Discard and close" in an editor's question as the window is being left.
 *
 * Main's close saves each editor holding unsaved edits, and asks about the
 * first that cannot be saved (hooks/useUnsavedWork.ts). When another editor
 * holds edits as well, it has its turn next, so its edits do not go with the
 * window on the first editor's say-so; the last one lets the window go.
 */
import { leaveNow, leaveRequested, markUnsavedWork } from '@/hooks/useUnsavedWork'
import { useStore } from '@/store'

export function discardAndLeave(key: string, quit: boolean): void {
  if (!useStore.getState().unsavedWork.some((k) => k !== key)) {
    void leaveNow(quit)
    return
  }
  // This editor has agreed: the next one holding edits saves them, or asks its own question.
  markUnsavedWork(key, false)
  void leaveRequested(quit)
}
