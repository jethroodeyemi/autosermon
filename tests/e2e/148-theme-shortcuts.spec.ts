/**
 * Theme editors one click away.
 *
 * Asked from the desk (7 Oct): reaching a theme's editor meant Settings ›
 * Themes and a tab. The header's Themes menu lists every kind with its
 * themes and opens the one clicked; a message's right-click menu opens the
 * theme it wears. And the Automatic switching control on the Stream page
 * filled its width with its three choices rather than leaving a gap.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { DisplayLayout, Message, MessageTheme } from '../../src/shared/types'

let h: Harness
let asked: DisplayLayout
let first: DisplayLayout
let corner: MessageTheme

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const closeEditors = async (): Promise<void> => {
  await h.page.evaluate(() => {
    const st = (window as unknown as Win).__STORE__.getState()
    st.closeOverlays(false)
    st.closeOverlayEditor()
    st.closeStageEditor()
  })
}
const themesMenu = async (kind: string, name: string): Promise<void> => {
  await h.page.locator('[data-themes-menu]').click()
  await h.page.getByRole('menuitem', { name: new RegExp(`^${kind}`) }).hover()
  await h.page.getByRole('menuitem', { name, exact: true }).click()
}
const lookEditor = (): Locator => h.page.locator('[data-screen-label="Output theme editor"]')
const lookShown = (): Promise<string | null> =>
  lookEditor().locator('aside[aria-label="Themes"] button[aria-pressed="true"]').getAttribute('title')

test.beforeAll(async () => {
  h = await launch()
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  first = snap.layouts.find((l) => l.target === 'scripture')!
  // A second scripture theme, so the one asked for is not the one the editor opens on anyway.
  asked = { ...first, id: 'e148-look', name: 'e148 Lower band', system: false } as DisplayLayout
  await invoke(h.page, 'library:saveLayout', asked)
  corner = snap.messageThemes[snap.messageThemes.length - 1]!
  await h.page.waitForTimeout(400)
})

test.afterAll(async () => {
  await h?.close()
})

test('the header’s Themes menu opens the scripture theme clicked, and only that once', async () => {
  await goTo(h.page, 'service')
  await themesMenu('Scripture themes', asked.name)
  await expect(lookEditor()).toBeVisible()
  await expect.poll(lookShown).toBe(asked.name)
  // Taken once: the editor opened another way lands where it always has.
  expect(await storeState(h.page, 'layoutThemeId')).toBeNull()
  await closeEditors()
  await expect(lookEditor()).toHaveCount(0)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ layoutOpen: true }))
  await expect(lookEditor()).toBeVisible()
  await expect.poll(lookShown).not.toBe(asked.name)
  await closeEditors()
})

test('and every other kind opens its own editor on the theme clicked', async () => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const slideTheme = snap.themes.find((t) => t.active)!
  await themesMenu('Slide themes', slideTheme.name)
  await expect.poll(() => storeState(h.page, 'editorThemeId')).toBe(slideTheme.id)
  await closeEditors()

  await themesMenu('Message themes', corner.name)
  await expect.poll(() => storeState(h.page, 'overlayEditor')).toEqual({ kind: 'messageTheme', id: corner.id })
  await closeEditors()

  const prop = snap.props[0]!
  await themesMenu('Props', prop.name)
  await expect.poll(() => storeState(h.page, 'overlayEditor')).toEqual({ kind: 'prop', id: prop.id })
  await closeEditors()

  const stage = snap.stageLayouts[0]!
  await themesMenu('Stage layouts', stage.name)
  await expect.poll(() => storeState<{ layoutId: string } | null>(h.page, 'stageEditor').then((s) => s?.layoutId)).toBe(stage.id)
  await closeEditors()

  await h.page.locator('[data-themes-menu]').click()
  await h.page.getByRole('menuitem', { name: 'Manage themes…' }).click()
  await expect.poll(() => storeState(h.page, 'settingsPage')).toBe('themes')
})

test('a message’s right-click menu opens the theme it wears', async () => {
  const now = Date.now()
  const message = await invoke<Message>(h.page, 'messages:save', {
    id: 'e148-message',
    name: 'e148 Car park',
    text: 'A car is blocking the gate',
    themeId: corner.id,
    dismiss: 'manual',
    fields: [],
    createdAt: now,
    updatedAt: now
  })
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Messages' }).click()
  await h.page.locator(`[data-message-row="${message.id}"]`).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Edit theme', exact: true }).click()
  await expect.poll(() => storeState(h.page, 'overlayEditor')).toEqual({ kind: 'messageTheme', id: corner.id })
  await closeEditors()
})

test('the Automatic switching control fills its width with its three choices', async () => {
  await goTo(h.page, 'stream')
  const control = h.page.locator('section[aria-label="Automatic switching"] [role="tablist"]')
  await expect(control).toBeVisible()
  const box = (await control.boundingBox())!
  const tabs = control.getByRole('tab')
  await expect(tabs).toHaveCount(3)
  const last = (await tabs.nth(2).boundingBox())!
  // The last choice ends at the control's edge, give or take its border and padding: no gap after it.
  expect(box.x + box.width - (last.x + last.width)).toBeLessThan(6)
})
