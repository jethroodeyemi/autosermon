/**
 * Keyboards that are not English: a word being composed (Korean, Japanese,
 * Chinese) keeps its keys, on a dialog and in a slide's own words, and a
 * shortcut is the key it is on however the keyboard names it.
 *
 * Typed through the browser's own input, as an input method does it: the keys
 * of a half-made word say 229, and its letters come and go before they stand.
 */
import { expect, test, type CDPSession } from '@playwright/test'
import { goTo, launch, libraryReady, storeState, type Harness } from './helpers'
import type { ServiceItem, TextLayer } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
let cdp: CDPSession

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch()
  await libraryReady(h.page)
  await goTo(h.page, 'service')
  cdp = await h.page.context().newCDPSession(h.page)
})
test.afterAll(async () => h?.close())

/** A word on its way: what is there so far, underlined, the caret after it. */
const composing = (text: string): Promise<unknown> =>
  cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })

/** A key an input method takes for itself while a word is being made. */
const takenKey = async (key: string, code: string): Promise<void> => {
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: 229 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: 229 })
}

const stands = (text: string): Promise<unknown> => cdp.send('Input.insertText', { text })

/** A key on another alphabet's keyboard. */
const pressed = async (key: string, code: string, vk: number, held = 0): Promise<void> => {
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers: held })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: held })
}
const CTRL = process.platform === 'darwin' ? 4 : 2

test('the Enter that picks a word does not press the dialog’s button', async () => {
  const { page } = h
  await page.getByRole('button', { name: 'New playlist or folder', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New playlist', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New playlist' })
  const name = dialog.locator('input').first()
  await name.fill('')
  await name.focus()

  await composing('ㅇ')
  await composing('예')
  await takenKey('Enter', 'Enter')
  await expect(dialog, 'the dialog took the Enter that picked the word').toBeVisible()
  // And the Escape that lets a word go is not Cancel.
  await takenKey('Escape', 'Escape')
  await expect(dialog, 'the dialog took the Escape that let the word go').toBeVisible()

  await stands('예배')
  await expect(name).toHaveValue('예배')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await storeState<Array<{ name: string }>>(page, 'playlists')).map((p) => p.name)).toContain('예배')
})

test('a word is composed in the slide where it stands', async () => {
  const { page } = h
  const item = (await storeState<ServiceItem[]>(page, 'items')).find((i) => i.slides.some((s) => s.layers.some((l) => l.kind === 'text')))!
  const at = item.slides.findIndex((s) => s.layers.some((l) => l.kind === 'text'))
  const layerId = item.slides[at]!.layers.find((l) => l.kind === 'text')!.id
  await page.evaluate(([id, i]) => (window as unknown as { __STORE__: { getState: () => { openEditor: (id: string, at: number) => void } } }).__STORE__.getState().openEditor(id as string, i as number), [
    item.id,
    at
  ] as const)
  const words = page.locator(`[data-slide-layer="${layerId}"]`).last()
  await words.dblclick()
  const editing = page.locator('[data-editing-text]')
  await expect(editing).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')

  // Japanese: read in kana, turned into its characters, picked with Enter.
  for (const so of ['か', 'かみ', '神']) await composing(so)
  await takenKey('Enter', 'Enter')
  await stands('神')
  for (const so of ['は', 'はあ', 'はあい', 'は愛']) await composing(so)
  await stands('は愛です')
  await expect(editing).toHaveText('神は愛です')
  // One line: the Enter that picked the word was not a line break.
  const saved = async (): Promise<string> => {
    const now = (await storeState<ServiceItem[]>(page, 'items')).find((i) => i.id === item.id)!
    return (now.slides[at]!.layers.find((l) => l.id === layerId) as TextLayer).text
  }
  await expect.poll(saved).toBe('神は愛です')
  // Told from its letters, for the font and where its lines break.
  await expect(page.locator('[lang="ja"]', { has: editing })).toHaveCount(1)

  // Korean over it, a letter at a time in one syllable.
  await page.keyboard.press('ControlOrMeta+a')
  for (const [parts, done] of [[['ㅅ', '사'], '사'], [['ㄹ', '라', '랑'], '랑']] as const) {
    for (const so of parts) await composing(so)
    await stands(done)
  }
  await expect(editing).toHaveText('사랑')
  await expect.poll(saved).toBe('사랑')
  await expect(page.locator('[lang="ko"]', { has: editing })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(editing).toHaveCount(0)
})

test('Ctrl+Z on a Russian keyboard takes the words back', async () => {
  const { page } = h
  const shown = page.locator('[data-slide-layer] [lang="ko"]')
  await expect(shown.first()).toBeVisible()
  await pressed('я', 'KeyZ', 90, CTRL)
  await expect(shown).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays())
})

test('Ctrl+K and a shortcut that is a letter alone work on a Russian keyboard', async () => {
  const { page } = h
  await pressed('л', 'KeyK', 75, CTRL)
  const search = page.getByRole('dialog').filter({ has: page.getByRole('combobox') }).first()
  await expect(search).toBeVisible()
  // In a box its keys are the letters they type.
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ф', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'ф' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ф', code: 'KeyA', windowsVirtualKeyCode: 65 })
  await expect(search.getByRole('combobox')).toHaveValue('ф')
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)

  const auto = (): Promise<boolean> => storeState<boolean>(page, 'autoLive')
  const was = await auto()
  await page.locator('body').click({ position: { x: 700, y: 60 } })
  await pressed('ф', 'KeyA', 65)
  await expect.poll(auto).toBe(!was)
  await pressed('ф', 'KeyA', 65)
  await expect.poll(auto).toBe(was)
})
