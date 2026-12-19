/**
 * Theme editors one click away.
 *
 * Asked from the desk (7 Oct): reaching a theme's editor meant Settings ›
 * Themes and a tab. The header's Themes menu lists every kind with its
 * themes and opens the one clicked; a message's right-click menu opens the
 * theme it wears. Themes come by category (19 Dec): Theme › a category › the
 * theme, and the ones verses and AI notes are set in are themes like any
 * other, in categories of their own, edited in the same editor. And the
 * Automatic switching control on the Stream page filled its width with its
 * three choices rather than leaving a gap.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, menuEntry, pickTheme, storeState, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Message, MessageTheme, Theme } from '../../src/shared/types'

let h: Harness
let asked: Theme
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
/** The header's Themes menu, open. */
const openThemesMenu = async (): Promise<void> => {
  await h.page.locator('[data-themes-menu]').click()
  await expect(h.page.getByRole('menu').first()).toBeVisible()
}
/** A kind other than themes (Message themes, Props, Stage layouts), then one of them. */
const themesMenu = async (kind: string, name: string): Promise<void> => {
  await openThemesMenu()
  await menuEntry(h.page, kind).first().hover()
  await menuEntry(h.page, name, h.page.locator(`[role="menu"][aria-label="${kind}"]`)).click()
}
/** Theme › a category › a theme. */
const themeIn = async (category: string, name: string): Promise<void> => {
  await openThemesMenu()
  await menuEntry(h.page, 'Theme').first().hover()
  await pickTheme(h.page, null, category, name)
}
const themeEditor = () => h.page.locator('[data-screen-label="Slide editor"]')

test.beforeAll(async () => {
  h = await launch()
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const first = snap.themes.find((t) => t.id === 'layout-scripture')!
  // A scripture theme of the church's own, filed with the ones that ship.
  asked = { ...first, id: 'e148-look', name: 'e148 Lower band', system: false, categoryId: 'category-scripture', createdAt: Date.now(), updatedAt: Date.now() }
  await invoke(h.page, 'library:saveTheme', asked)
  corner = snap.messageThemes[snap.messageThemes.length - 1]!
  await expect
    .poll(() => storeState<Theme[]>(h.page, 'themes').then((t) => t.some((x) => x.id === asked.id)))
    .toBe(true)
})

test.afterAll(async () => {
  await h?.close()
})

test('the header’s Themes menu lists the themes by category, and opens a scripture theme in the theme editor', async () => {
  await goTo(h.page, 'service')
  await openThemesMenu()
  // One entry for themes: no kinds of their own for verses and notes.
  const kinds = (await h.page.getByRole('menu').first().locator(':scope > div > button[role^="menuitem"]').allTextContents()).map((t) =>
    t.replace(/[\s›]+$/, '')
  )
  expect(kinds).toEqual(['Theme', 'Message themes', 'Props', 'Stage layouts', 'Manage themes…'])
  await menuEntry(h.page, 'Theme').first().hover()
  const themes = h.page.locator('[role="menu"][aria-label="Theme"]')
  await expect(themes).toBeVisible()
  const categories = (await themes.locator(':scope > div > button[role^="menuitem"]').allTextContents()).map((t) =>
    t.replace(/[\s✓›]+$/, '')
  )
  expect(categories).toEqual(expect.arrayContaining(['System', 'Scripture', 'AI notes']))
  await h.page.keyboard.press('Escape')

  await themeIn('Scripture', asked.name)
  await expect(themeEditor()).toBeVisible()
  await expect.poll(() => storeState(h.page, 'editorThemeId')).toBe(asked.id)
  await closeEditors()
  await expect(themeEditor()).toHaveCount(0)
})

test('and every other kind opens its own editor on the theme clicked', async () => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  // A slide theme that ships, filed under System.
  const slideTheme = snap.themes.find((t) => t.active && t.system && !t.categoryId)!
  await themeIn('System', slideTheme.name)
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
