/**
 * Disable, on a slide's right-click menu (21 Dec), as ProPresenter has it.
 *
 * A disabled slide is marked on the deck and passed over by Next, Previous
 * and the stage's next slide. A click still puts it up. A selection is
 * disabled together, and Enable puts it back.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { saveNow } from './saving'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { ProgramState, ServiceItem } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
const ITEM = '182-item'

const card = (index: number) => h.page.locator(`[data-slide-index="${index}"]`).first()
const menuItem = (name: RegExp) => h.page.locator('[role="menuitem"]').filter({ hasText: name }).first()
const saved = async (): Promise<ServiceItem> => {
  const item = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}
const disabled = async (): Promise<number[]> => (await saved()).slides.flatMap((s, i) => (s.disabled ? [i] : []))
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const live = async (): Promise<number | null> => {
  const { content } = await program()
  return content?.type === 'slide' ? content.slideIndex : null
}
const next = async (): Promise<string | null> => {
  const state = await program()
  return state.next?.type === 'slide' ? state.next.slide.id : null
}
const choose = async (index: number, name: RegExp): Promise<void> => {
  await card(index).click({ button: 'right' })
  await menuItem(name).click()
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
}

test.beforeAll(async () => {
  h = await launch({ userData: mkdtempSync(join(tmpdir(), 'autosermon-182-')) })
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: '182 Notices',
    color: '#8b9cf5',
    slides: ['One', 'Two', 'Three', 'Four', 'Five'].map((t, i) => textSlide(t, { id: `182-${i}` })),
    tags: [],
    createdAt: now,
    updatedAt: now
  } satisfies ServiceItem)
  await goTo(h.page, 'service')
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as { __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } } }).__STORE__.getState()
    await store.refreshLibrary()
    store.setActiveItem(id)
  }, ITEM)
  await expect(card(4)).toBeVisible()
})

test.afterAll(async () => {
  await h?.close()
})

test('Disable marks the slide, and Next and Previous pass over it', async () => {
  await choose(1, /^Disable/)
  await expect(card(1)).toHaveAttribute('data-slide-disabled', 'true')
  await expect.poll(disabled).toEqual([1])

  await card(0).click()
  await expect.poll(live).toBe(0)
  expect(await next(), 'the stage’s next slide').toBe('182-2')
  await h.page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(2)
  await h.page.keyboard.press('ArrowLeft')
  await expect.poll(live).toBe(0)
})

test('a click still puts it up, and Next goes on from it', async () => {
  await card(1).click()
  await expect.poll(live).toBe(1)
  expect(await next()).toBe('182-2')
  await h.page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(2)
})

test('a selection is disabled together, then enabled together', async () => {
  await card(2).click()
  await card(3).click({ modifiers: ['Shift'] })
  await choose(3, /^Disable 2 slides/)
  await expect.poll(disabled).toEqual([1, 2, 3])
  await card(0).click()
  await expect.poll(next).toBe('182-4')

  await card(2).click()
  await card(3).click({ modifiers: ['Shift'] })
  await choose(2, /^Enable 2 slides/)
  await expect.poll(disabled).toEqual([1])
  await expect(card(2)).not.toHaveAttribute('data-slide-disabled', 'true')
})

test('the list view and the slide editor mark it too', async () => {
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setView: (v: string) => void } } }).__STORE__.getState().setView('list')
  })
  await expect(card(1)).toHaveAttribute('data-slide-disabled', 'true')
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setView: (v: string) => void } } }).__STORE__.getState().setView('grid')
  })

  await card(1).click({ button: 'right' })
  await menuItem(/^Edit slide/).click()
  const row = h.page.locator('[data-editor-slide="182-1"]')
  await expect(row).toHaveAttribute('data-slide-disabled', 'true')
  await row.click({ button: 'right' })
  await menuItem(/^Enable/).click()
  await expect(row).not.toHaveAttribute('data-slide-disabled', 'true')
  await saveNow(h.page)
  await expect.poll(disabled).toEqual([])
})
