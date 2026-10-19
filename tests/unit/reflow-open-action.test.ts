/**
 * The assistant's open_reflow_editor over a reflow editor already open.
 *
 * Opening another item in its place remounted the editor on that item and
 * dropped the operator's unsaved words without asking; and asked again for
 * the same item at another slide, it said it had opened the editor while the
 * keyboard stayed where it was. What is pinned here:
 *
 *  - another item is refused while the open one holds unsaved edits, and
 *    opened in its place when it holds none;
 *  - the same item at a slide is a new request the open editor follows (a new
 *    object, so the editor sees it), its draft kept;
 *  - the same item with no slide leaves it as it is, and says so.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceItem } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'
import { runAssistantCall } from '../../src/renderer/src/overlays/assistant/windowActions'

const item = (id: string, name: string): ServiceItem => ({
  id,
  kind: 'presentation',
  name,
  color: '#8b9cf5',
  tags: [],
  slides: [],
  createdAt: 0,
  updatedAt: 0
})

const open = (args: Record<string, unknown>) => runAssistantCall({ name: 'open_reflow_editor', args })

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: {} }
  useStore.setState({
    items: [item('it-a', 'Zorp talk'), item('it-b', 'Blick notes')],
    activeItemId: 'it-a',
    selectedSlideIndex: 0,
    editorOpen: false,
    reflow: null,
    unsavedWork: []
  })
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('open_reflow_editor over an open reflow editor', () => {
  it('refuses another item while the open one holds unsaved edits', async () => {
    useStore.setState({ reflow: { itemId: 'it-a', slide: 1 }, unsavedWork: ['reflow-editor'] })
    const before = useStore.getState().reflow
    const res = await open({ itemId: 'it-b' })
    expect(res).toMatchObject({ ok: false, error: 'The reflow editor has unsaved changes. Save or close it first.' })
    expect(useStore.getState().reflow).toBe(before)
  })

  it('opens another item in its place when nothing there is unsaved', async () => {
    useStore.setState({ reflow: { itemId: 'it-a', slide: 1 } })
    const res = await open({ itemId: 'it-b', slide: 0 })
    expect(res.ok).toBe(true)
    expect(useStore.getState().reflow).toEqual({ itemId: 'it-b', slide: 0 })
  })

  it('moves the same item to the slide asked for, as a new request, its unsaved edits kept', async () => {
    useStore.setState({ reflow: { itemId: 'it-a', slide: 1 }, unsavedWork: ['reflow-editor'] })
    const before = useStore.getState().reflow
    const res = await open({ itemId: 'it-a', slide: 3 })
    expect(res).toMatchObject({ ok: true, result: { summary: 'Moved to slide 4 in the reflow editor' } })
    expect(useStore.getState().reflow).toEqual({ itemId: 'it-a', slide: 3 })
    expect(useStore.getState().reflow).not.toBe(before)
    expect(useStore.getState().unsavedWork).toEqual(['reflow-editor'])

    // The same slide again is still a request: the operator may have moved on since.
    const again = useStore.getState().reflow
    await open({ itemId: 'it-a', slide: 3 })
    expect(useStore.getState().reflow).not.toBe(again)
  })

  it('leaves the same item where it is when no slide is asked for, and says it is open', async () => {
    useStore.setState({ reflow: { itemId: 'it-a', slide: 2 } })
    const before = useStore.getState().reflow
    const res = await open({ itemId: 'it-a' })
    expect(res).toMatchObject({ ok: true, result: { summary: 'The reflow editor is already open on Zorp talk' } })
    expect(useStore.getState().reflow).toBe(before)
  })

  it('opens the deck’s item at its selected slide when no slide is asked for', async () => {
    useStore.setState({ selectedSlideIndex: 2 })
    await open({ itemId: 'it-a' })
    expect(useStore.getState().reflow).toEqual({ itemId: 'it-a', slide: 2 })
    useStore.setState({ reflow: null })
    await open({ itemId: 'it-b' })
    expect(useStore.getState().reflow).toEqual({ itemId: 'it-b', slide: 0 })
  })
})
