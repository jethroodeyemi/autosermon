/**
 * "Discard and close" in an editor's question as the window is being left.
 *
 * Main asks the first editor holding unsaved edits. Its Discard used to close
 * the window there and then, which took a second editor's edits with it
 * unasked. Pinned here: alone, the editor lets the window go; with another
 * editor holding edits, it lets go of its own hold first and that editor is
 * asked next.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []

vi.mock('../../src/renderer/src/hooks/useUnsavedWork', async () => {
  const { useStore } = await import('../../src/renderer/src/store')
  return {
    markUnsavedWork: (key: string, on: boolean) => {
      calls.push(`mark:${key}:${on}`)
      const st = useStore.getState()
      st.setOverlay({ unsavedWork: on ? [...st.unsavedWork, key] : st.unsavedWork.filter((k) => k !== key) })
    },
    leaveRequested: (quit: boolean) => calls.push(`ask:${quit}:${useStore.getState().unsavedWork.join(',')}`),
    leaveNow: async (quit: boolean) => {
      calls.push(`leave:${quit}`)
    }
  }
})

const { useStore } = await import('../../src/renderer/src/store')
const { discardAndLeave } = await import('../../src/renderer/src/overlays/editor/leave')

afterEach(() => {
  calls.length = 0
  useStore.getState().setOverlay({ unsavedWork: [] })
})

describe('discarding as the window is left', () => {
  it('lets the window go when no other editor holds edits', () => {
    useStore.getState().setOverlay({ unsavedWork: ['layout-editor'] })
    discardAndLeave('layout-editor', false)
    expect(calls).toEqual(['leave:false'])
  })

  it('also when its own hold was already let go', () => {
    discardAndLeave('stage-editor', true)
    expect(calls).toEqual(['leave:true'])
  })

  it('asks the next editor holding edits, after letting go of its own hold', () => {
    useStore.getState().setOverlay({ unsavedWork: ['layout-editor', 'slide-editor'] })
    discardAndLeave('layout-editor', true)
    expect(calls).toEqual(['mark:layout-editor:false', 'ask:true:slide-editor'])
  })
})
