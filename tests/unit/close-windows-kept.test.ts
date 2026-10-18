/**
 * Closing the windows over an editor that holds edits not yet saved.
 *
 * Escape on the palette, or the assistant's close_windows, closed the theme
 * editor and the stage layout editor with their drafts, and the assistant
 * said it had kept an editor when the edits it saw were in one already shut.
 * What is pinned here:
 *
 *  - closeOverlays(true) keeps the theme editor while it holds edits, as it
 *    keeps the slide editor, and closes it otherwise;
 *  - close_windows keeps the stage layout editor the same way, and says it
 *    kept one only when an editor holding edits is still open.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../src/renderer/src/store'
import { runAssistantCall } from '../../src/renderer/src/overlays/assistant/windowActions'

const summary = async (): Promise<unknown> => (await runAssistantCall({ name: 'close_windows', args: {} })).result?.summary

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: {} }
  useStore.setState({
    searchOpen: false,
    editorOpen: false,
    layoutOpen: false,
    overlayEditor: null,
    stageEditor: null,
    unsavedWork: []
  })
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('closing the windows', () => {
  it('keeps the theme editor while it holds edits, and closes it when it does not', () => {
    useStore.setState({ searchOpen: true, layoutOpen: true, unsavedWork: ['layout-editor'] })
    useStore.getState().closeOverlays(true)
    expect(useStore.getState()).toMatchObject({ searchOpen: false, layoutOpen: true })

    useStore.getState().closeOverlays()
    expect(useStore.getState().layoutOpen, 'a close that is not asked to keep anything').toBe(false)

    useStore.setState({ layoutOpen: true, unsavedWork: [] })
    useStore.getState().closeOverlays(true)
    expect(useStore.getState().layoutOpen).toBe(false)
  })

  it('leaves the editors holding edits open, and says so', async () => {
    useStore.setState({ layoutOpen: true, stageEditor: { layoutId: null }, unsavedWork: ['layout-editor', 'stage-editor'] })
    expect(await summary()).toBe('Closed the open windows, except an editor with unsaved edits')
    expect(useStore.getState().layoutOpen).toBe(true)
    expect(useStore.getState().stageEditor).toEqual({ layoutId: null })
  })

  it('closes the rest, and does not claim to keep an editor that is not open', async () => {
    useStore.setState({ layoutOpen: true, stageEditor: { layoutId: null }, unsavedWork: ['slide-editor'] })
    expect(await summary()).toBe('Closed the open windows')
    expect(useStore.getState().layoutOpen).toBe(false)
    expect(useStore.getState().stageEditor).toBeNull()
  })
})
