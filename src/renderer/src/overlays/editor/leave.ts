/**
 * "Discard and close" in an editor's question as the window is being left.
 *
 * Main's close asks the first editor holding unsaved edits (hooks/useUnsavedWork.ts).
 * When another editor holds edits as well, it is asked next, so its edits do
 * not go with the window on the first editor's say-so; the last one to agree
 * lets the window go.
 */
import { leaveNow, leaveRequested, markUnsavedWork } from '@/hooks/useUnsavedWork'
import { useStore } from '@/store'

export function discardAndLeave(key: string, quit: boolean): void {
  if (!useStore.getState().unsavedWork.some((k) => k !== key)) {
    void leaveNow(quit)
    return
  }
  // This editor has agreed: the next one holding edits asks its own question.
  markUnsavedWork(key, false)
  leaveRequested(quit)
}
