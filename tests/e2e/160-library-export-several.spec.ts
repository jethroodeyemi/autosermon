/**
 * Export… on several picked library rows, 17 Oct: one .asitem each, into one
 * folder, where it used to save the first and say only one could be exported.
 * Under test the folder picker's answer is a fixed folder, emptied first.
 */
import { expect, test, type Page } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeId, textSlide } from '../../src/shared/defaults'
import { invoke, launch, type Harness } from './helpers'
import type { Folder, ServiceItem } from '../../src/shared/types'

let h: Harness
let page: Page

const P = 'e160'
const OUT = join(tmpdir(), 'autosermon-e2e-out', 'items')
// Two of one name: the second file takes a number rather than replacing the first.
const NAMES = [`${P} Grace`, `${P} Grace`, `${P} Holy`]
let ids: string[] = []
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)
const row = (id: string) => page.locator(`[data-lib-item="${id}"]:visible`)
const files = (): string[] => (existsSync(OUT) ? readdirSync(OUT).filter((f) => f.endsWith('.asitem')).sort() : [])

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  const folder: Folder = { id: `${P}-songs`, name: `${P} Songs`, parentId: null }
  await invoke(page, 'library:saveFolder', folder)
  ids = []
  for (const name of NAMES) {
    const item: ServiceItem = {
      id: makeId(),
      kind: 'song',
      name,
      color: '#e0407a',
      slides: [textSlide(`${name} line`)],
      arrangement: null,
      folderId: folder.id,
      themeId: null,
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(page, 'library:saveItem', item)
    ids.push(item.id)
  }
  await store('refreshLibrary')
  await store('setScreen', 'service')
  await store('setLeftTab', 'library')
  await store('setLibraryView', { kind: 'folder', id: folder.id })
  await expect(row(ids[2]!)).toBeVisible()
})

test.afterAll(async () => {
  await h?.close()
})

test('Export… on picked rows writes one file each into one folder', async () => {
  await row(ids[0]!).click()
  await row(ids[2]!).click({ modifiers: ['Shift'] })
  await row(ids[1]!).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Export…' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Exported 3 presentations to' })).toBeVisible({ timeout: 15_000 })
  expect(files()).toEqual([`${P} Grace 2.asitem`, `${P} Grace.asitem`, `${P} Holy.asitem`].sort())
})

test('each file imports back as its own item', async () => {
  const before = new Set(((await invoke<{ items: ServiceItem[] }>(page, 'library:snapshot')).items).map((i) => i.id))
  const res = await invoke<{ ok: boolean; created: { items: string[] } }>(page, 'doc:import', files().map((f) => join(OUT, f)))
  expect(res.ok).toBe(true)
  expect(res.created.items).toHaveLength(3)
  const made = (await invoke<{ items: ServiceItem[] }>(page, 'library:snapshot')).items.filter((i) => !before.has(i.id))
  expect(made.map((i) => i.name).sort()).toEqual([...NAMES].sort())
})
