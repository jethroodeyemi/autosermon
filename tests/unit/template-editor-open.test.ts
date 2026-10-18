/**
 * A text import template picked in the command palette, or named to the
 * assistant, opens in its editor. The palette only opened the Templates page,
 * and the operator had to find the template there again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../src/renderer/src/store'
import { runAssistantCall } from '../../src/renderer/src/overlays/assistant/windowActions'

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: {} }
  useStore.setState({ screen: 'service', settingsPage: 'account', settingsTab: 'x', templateEditId: null })
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('opening a template in its editor', () => {
  it('opens Settings on the Templates page with that template noted for the page to take', () => {
    useStore.getState().openTemplateEditor('tpl-a')
    expect(useStore.getState()).toMatchObject({ screen: 'settings', settingsPage: 'templates', settingsTab: null, templateEditId: 'tpl-a' })
  })

  it('is what the assistant’s open_template_editor does', async () => {
    const res = await runAssistantCall({ name: 'open_template_editor', args: { templateId: 'tpl-b' } })
    expect(res.ok).toBe(true)
    expect(useStore.getState()).toMatchObject({ settingsPage: 'templates', templateEditId: 'tpl-b' })
  })
})
