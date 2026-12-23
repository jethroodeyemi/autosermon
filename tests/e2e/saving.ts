/**
 * Saving in the editors: what they say of it, saving at once, leaving, and a
 * library that will not save.
 *
 * An item's slides save by themselves a moment after an edit, so the word in
 * the header goes from "Saving…" to "Saved" while a test looks at it. A theme,
 * a prop, a message theme and a stage layout say "Unsaved changes" until they
 * are saved (Ctrl+S, or Save on the ⋯ menu), or until the editor is left.
 */
import type { Locator, Page } from '@playwright/test'
import type { ServiceItem } from '../../src/shared/types'
import type { Harness } from './helpers'

type Scope = Locator | Page

/** The editor took an edit: the library has it or is about to, or it waits for Save. */
export const edited = (scope: Scope): Locator => scope.getByText(/^(Unsaved changes|Saving…|Saved)$/)

/** An edit the library does not have yet. */
export const unsaved = (scope: Scope): Locator => scope.getByText(/^(Unsaved changes|Saving…)$/)

/** What the editor holds is in the library. */
export const allSaved = (scope: Scope): Locator => scope.getByText('Saved', { exact: true })

/** Ctrl+S in the editor that is open. The field being typed in is left first, as a click elsewhere leaves it. */
export async function saveNow(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  await page.keyboard.press('ControlOrMeta+s')
}

/** The editor's one button to leave by: what is unsaved is saved, and it closes. */
export const doneButton = (editor: Locator): Locator => editor.getByRole('button', { name: 'Done', exact: true })

/** The editor's ⋯ menu: Save as theme…, Discard changes, and Save where changes wait for it. */
export const moreButton = (editor: Locator): Locator => editor.getByRole('button', { name: 'More', exact: true })

export interface Asked {
  key: string
  /** The item as it was sent, for library:saveItem. */
  item?: ServiceItem
}

/**
 * Makes the library refuse what the window sends it to save, as a full disk
 * does, or take it again. The page's own bridge is frozen, so this stands in
 * front of the main process's one invoke handler; once there it stays, and
 * only what it refuses changes.
 */
export async function refuseSaves(h: Harness, on: boolean, keys: readonly string[] = ['library:saveItem']): Promise<void> {
  await h.app.evaluate(({ ipcMain }, refused) => {
    type Handler = (e: unknown, key: string, ...args: unknown[]) => unknown
    const g = globalThis as unknown as { __saving?: { refused: string[]; slow: number; asked: Array<{ key: string; item?: unknown }> } }
    const first = !g.__saving
    g.__saving = { refused, slow: 0, asked: [] }
    if (!first) return
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const real = map.get('autosermon:invoke')
    if (!real) throw new Error('the invoke handler is not where the test looks for it')
    map.set('autosermon:invoke', async (e, key, ...args) => {
      const watch = g.__saving!
      watch.asked.push(key === 'library:saveItem' ? { key, item: args[0] } : { key })
      if (watch.refused.includes(key)) throw new Error('The disk is full.')
      if (watch.slow > 0 && key === 'library:saveItem') await new Promise((resolve) => setTimeout(resolve, watch.slow))
      return real(e, key, ...args)
    })
  }, on ? [...keys] : [])
}

/** Makes the library take `ms` to save an item, until refuseSaves next runs. */
export async function slowSaves(h: Harness, ms: number): Promise<void> {
  await refuseSaves(h, false)
  await h.app.evaluate((_electron, slow) => {
    ;(globalThis as unknown as { __saving: { slow: number } }).__saving.slow = slow
  }, ms)
}

/** What the window has asked main for since refuseSaves last ran, in order. */
export const asked = (h: Harness): Promise<Asked[]> =>
  h.app.evaluate(() => ((globalThis as unknown as { __saving?: { asked: Asked[] } }).__saving?.asked ?? []) as never)

/** The copies of an item sent to be saved since refuseSaves last ran, in order. */
export const sentToSave = async (h: Harness, id: string): Promise<ServiceItem[]> =>
  (await asked(h)).flatMap((c) => (c.key === 'library:saveItem' && c.item?.id === id ? [c.item] : []))
