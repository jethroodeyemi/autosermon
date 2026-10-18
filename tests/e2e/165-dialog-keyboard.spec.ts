/**
 * A dialog has the keyboard while it is open, Escape closes only the newest
 * thing open, and the toast stack stays a few lines high.
 *
 * Dialogs never took the focus. Opened from a menu entry the focus fell to the
 * page, and opened from a button it stayed on the button, so Space, the arrows
 * and the section letters pressed in one moved the live slide (spec 121 only
 * passed by focusing a button in the dialog first). Every dialog and menu heard
 * Escape for itself, so Esc in a confirm closed the window under it as well.
 * See components/ui/index.tsx (Modal, ToastProvider) and components/ui/escape.ts.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import type { MediaAsset, ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import { goTo, invoke, launch, type Harness } from './helpers'
import { blurFocus } from './keys'

let h: Harness

test.describe.configure({ mode: 'serial', timeout: 2 * 60_000 })

const grouped = (text: string, group: string): Slide => ({ ...textSlide(text), group })

const song: ServiceItem = {
  id: makeId(),
  kind: 'song',
  name: '165 Dialog Keys Song',
  color: '#3a7bd5',
  slides: [
    grouped('line one of song A', 'Verse 1'),
    grouped('line two of song A', 'Chorus'),
    grouped('line three of song A', 'Bridge')
  ],
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
}

/** A one-pixel PNG with bytes of its own, so it imports as a file of its own. */
const PNG = Buffer.concat([
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
  Buffer.from('165')
])

let picture: MediaAsset

const liveIndex = async (): Promise<number | null> => {
  const c = (await invoke<ProgramState>(h.page, 'program:state')).content
  return c?.type === 'slide' ? c.slideIndex : null
}
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )
const card = (index: number) => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()
const focusInDialog = (): Promise<boolean> =>
  h.page.evaluate(() => !!document.activeElement?.closest('[role="dialog"][aria-modal="true"]'))

/** Toasts said by main, as a failing import says them, one event each. */
const toastFromMain = (messages: string[]): Promise<void> =>
  h.app.evaluate(({ BrowserWindow }, said) => {
    for (const w of BrowserWindow.getAllWindows()) {
      for (const message of said) w.webContents.send('autosermon:event', { type: 'toast', level: 'error', message })
    }
  }, messages)
const toasts = () => h.page.locator('[data-toast-stack] [role="status"]')

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'settings:patch', { songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true } })
  await invoke(h.page, 'library:saveItem', song)
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-165-'))
  const file = join(dir, '165-picture.png')
  writeFileSync(file, PNG)
  ;[picture] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(picture, 'the fixture picture did not import').toBeTruthy()
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test.describe('the deck keys are not for a dialog, wherever the focus was', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'service')
    await store('setActiveItem', song.id)
    await expect(card(song.slides.length - 1)).toBeVisible({ timeout: 8000 })
    await store('goLiveSlide', song.id, 0)
    await expect.poll(liveIndex).toBe(0)
  })
  test.afterEach(async () => {
    await store('closeOverlays')
  })

  test('the shortcut sheet opened with ? takes the keyboard, and Space, PageDown, → and C leave the live slide', async () => {
    await blurFocus(h.page)
    await h.page.keyboard.press('?')
    const dialog = h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(dialog).toBeVisible()
    await expect.poll(focusInDialog, 'the dialog left the keyboard on the page').toBe(true)

    for (const key of ['Space', 'PageDown', 'ArrowRight', 'c']) await h.page.keyboard.press(key)
    await h.page.waitForTimeout(400)
    expect(await liveIndex(), 'a key pressed in the dialog moved the live slide').toBe(0)
    await expect(dialog).toBeVisible()

    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await h.page.keyboard.press('ArrowRight')
    await expect.poll(liveIndex, 'with the dialog gone → moves the live slide again').toBe(1)
  })

  test('closing the dialog gives the keyboard back to what had it', async () => {
    await card(1).focus()
    await h.page.keyboard.press('?')
    const dialog = h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(dialog).toBeVisible()
    await expect.poll(focusInDialog).toBe(true)
    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(card(1)).toBeFocused()
  })

  test('the Media window opened over the deck takes the keyboard too', async () => {
    await blurFocus(h.page)
    await store('setOverlay', { mediaModal: 'library' })
    const media = h.page.getByRole('dialog', { name: 'Add media' })
    await expect(media).toBeVisible()
    await expect.poll(focusInDialog).toBe(true)
    for (const key of ['PageDown', 'Space', 'ArrowRight']) await h.page.keyboard.press(key)
    await h.page.waitForTimeout(400)
    expect(await liveIndex(), 'a key pressed in the Media window moved the live slide').toBe(0)
  })
})

test('Escape in a confirm closes the confirm, and the window it was asked from stays open', async () => {
  await store('setOverlay', { mediaModal: 'library' })
  const media = h.page.getByRole('dialog', { name: 'Add media' })
  await expect(media).toBeVisible()
  await media.locator('button[aria-pressed]', { hasText: picture.name }).first().click()
  await media.getByRole('button', { name: 'Delete', exact: true }).click()

  const ask = h.page.getByRole('dialog', { name: 'Delete this media file?' })
  await expect(ask).toBeVisible()
  // A deletion waits on Cancel, so Enter never deletes.
  await expect(ask.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

  await h.page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await expect(media, 'Escape in the confirm closed the Media window too').toBeVisible()
  const kept = await invoke<{ media: MediaAsset[] }>(h.page, 'library:snapshot')
  expect(kept.media.some((a) => a.id === picture.id), 'Escape deleted the file').toBe(true)

  await h.page.keyboard.press('Escape')
  await expect(media).toBeHidden()
})

test('a burst of toasts shows the newest four, and the same words count up on one toast', async () => {
  const burst = Array.from({ length: 7 }, (_, i) => `Could not import 165-file-${i}.png: no space left`)
  await toastFromMain(burst)
  await expect(toasts()).toHaveCount(4)
  await expect(toasts().last()).toContainText(burst[6])
  // At least the three past the four shown; a toast from earlier may still be up.
  // The count runs straight into "Dismiss all" in the text, so no word boundary after it.
  await expect(h.page.locator('[data-toast-stack]')).toContainText(/\b([3-9]|\d{2,}) more/)

  await toastFromMain(['Same words for 165', 'Same words for 165', 'Same words for 165'])
  const same = toasts().filter({ hasText: 'Same words for 165' })
  await expect(same).toHaveCount(1)
  await expect(same).toHaveAttribute('data-count', '3')
  await expect(same).toContainText('×3')

  await h.page.getByRole('button', { name: 'Dismiss all' }).click()
  await expect(toasts()).toHaveCount(0)
})
