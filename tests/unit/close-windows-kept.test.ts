/**
 * Closing the windows over an editor that holds edits not yet saved.
 *
 * Escape on the palette, or the assistant's close_windows, closed the theme
 * editor and the stage layout editor with their drafts, and the assistant
 * said it had kept an editor when the edits it saw were in one already shut.
 * What is pinned here:
 *
 *  - closeOverlays('unsaved') keeps the theme editor (the slide editor opened
 *    on a theme, which scripture and AI notes themes are edited in too) while
 *    it holds edits, and closes it otherwise; closeOverlays('editors'), what
 *    Escape on the palette does, keeps it either way;
 *  - close_windows has each editor save what it holds and closes it, keeps
 *    one that could not (the stage layout editor the same way), and says it
 *    kept one only when an editor holding edits is still open.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../src/renderer/src/store'
import { registerEditor } from '../../src/renderer/src/hooks/useUnsavedWork'
import { runAssistantCall } from '../../src/renderer/src/overlays/assistant/windowActions'

const summary = async (): Promise<unknown> => (await runAssistantCall({ name: 'close_windows', args: {} })).result?.summary

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: { 'app:setUnsaved': async () => undefined } }
  useStore.setState({
    searchOpen: false,
    editorOpen: false,
    editorThemeId: null,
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
    useStore.getState().openThemeEditor('layout-scripture')
    useStore.setState({ searchOpen: true, unsavedWork: ['slide-editor'] })
    useStore.getState().closeOverlays('unsaved')
    expect(useStore.getState()).toMatchObject({ searchOpen: false, editorOpen: true, editorThemeId: 'layout-scripture' })

    useStore.getState().closeOverlays()
    expect(useStore.getState().editorOpen, 'a close that is not asked to keep anything').toBe(false)

    useStore.getState().openThemeEditor('layout-scripture')
    useStore.setState({ unsavedWork: [] })
    useStore.getState().closeOverlays('unsaved')
    expect(useStore.getState().editorOpen).toBe(false)
  })

  it('leaves an editor open under the palette, with edits or without', () => {
    useStore.getState().openThemeEditor('layout-scripture')
    useStore.setState({ searchOpen: true, unsavedWork: [] })
    useStore.getState().closeOverlays('editors')
    expect(useStore.getState()).toMatchObject({ searchOpen: false, editorOpen: true, editorThemeId: 'layout-scripture' })
    useStore.getState().closeOverlays()
  })

  it('saves what an open editor holds, and closes it', async () => {
    let saves = 0
    const close = registerEditor('slide-editor', () => ({
      save: async () => ++saves > 0,
      ask: () => undefined
    }))
    useStore.getState().openThemeEditor('layout-scripture')
    useStore.setState({ unsavedWork: ['slide-editor'] })
    expect(await summary()).toBe('Closed the open windows')
    expect(saves).toBe(1)
    expect(useStore.getState()).toMatchObject({ editorOpen: false, unsavedWork: [] })
    close()
  })

  it('leaves an editor open whose edits cannot be saved, and says so', async () => {
    useStore.getState().openThemeEditor('layout-scripture')
    useStore.setState({ stageEditor: { layoutId: null }, unsavedWork: ['slide-editor', 'stage-editor'] })
    expect(await summary()).toBe('Closed the open windows, except an editor whose changes could not be saved')
    expect(useStore.getState().editorOpen).toBe(true)
    expect(useStore.getState().stageEditor).toEqual({ layoutId: null })
  })

  it('closes the rest, and does not claim to keep an editor that is not open', async () => {
    useStore.setState({ stageEditor: { layoutId: null }, unsavedWork: ['slide-editor'] })
    expect(await summary()).toBe('Closed the open windows')
    expect(useStore.getState().editorOpen).toBe(false)
    expect(useStore.getState().stageEditor).toBeNull()
  })
})
