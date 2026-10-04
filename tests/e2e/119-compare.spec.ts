/**
 * Compare translations: the two card actions the rest of the suite proves
 * are enabled/disabled correctly (40-bible-gaps.spec.ts, 126-bible-ai-rail.spec.ts)
 * but never actually clicks through — Go live and a single card's own Copy,
 * as opposed to Copy all.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { ProgramState } from '../../src/shared/types'

let h: Harness
let page: Page

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  await goTo(page, 'bible')
  await page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
})
test.afterAll(async () => h?.close())

const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')

test('a card\'s Go live sends that one translation to the program output', async () => {
  await invoke(page, 'program:clear')
  await page.evaluate(() => window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'John 3:16' } }))
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const kjvCard = dialog.locator('[class*="cmpCard"]').filter({ hasText: 'KJV' })

  await kjvCard.getByRole('button', { name: /Go live/i }).click()
  await expect.poll(async () => (await program()).content?.type).toBe('scripture')
  const content = (await program()).content as { translation?: string; ref?: string }
  expect(content.translation).toBe('KJV')
  expect(content.ref).toBe('John 3:16')

  await page.keyboard.press('Escape')
  await invoke(page, 'program:clear')
})

test('a card\'s own Copy puts only that translation on the clipboard', async () => {
  await invoke(page, 'system:clipboardWrite', '119-compare-placeholder')
  await page.evaluate(() => window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'John 3:16' } }))
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const kjvCard = dialog.locator('[class*="cmpCard"]').filter({ hasText: 'KJV' })

  await kjvCard.getByRole('button', { name: /^Copy$/ }).click()
  const text = await invoke<string>(page, 'system:clipboardRead')
  expect(text).toContain('John 3:16 (KJV)')
  expect(text).toContain('For God so loved the world')
  // Only the one card's text — not every installed translation, as Copy all would.
  expect(text.split('\n\n').length, 'one block, not every translation').toBe(1)

  await page.keyboard.press('Escape')
})
