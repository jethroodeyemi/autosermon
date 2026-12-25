/**
 * Settings → Bible & AI → Translations: the installed list, Default
 * translation, Remove, and the Browse window's own refresh (BIB-5).
 *
 * Two translations besides the bundled KJV are imported from local JSON, the
 * same way 124-settings-bible-detection seeds WEB: no network, no store.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { answerOpenPicker, openPage, rowOf, selectRow, setting } from './settings-kit'

let h: Harness

/** Writes a minimal one-verse translation JSON `bible:importFile` reads. */
function writeTranslation(id: string, name: string): string {
  const file = join(mkdtempSync(join(tmpdir(), `spec124-${id}-`)), `${id}.json`)
  writeFileSync(
    file,
    JSON.stringify({
      translation: { id, name, language: 'en', copyright: 'Public domain.' },
      verses: [{ b: 43, c: 3, v: 16, t: `For God so loved the world (${id}).` }]
    })
  )
  return file
}

const setOverlay = (patch: Record<string, boolean>): Promise<void> =>
  h.page.evaluate((p) => (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: Record<string, boolean>) => void } } }).__STORE__.getState().setOverlay(p), patch)

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'bible:importFile', [writeTranslation('WEB', 'World English Bible')])
})

test.afterAll(async () => {
  await h?.close()
})

test.beforeEach(async () => {
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  await openPage(h, 'version')
  await openPage(h, 'bible', 'Translations')
  await expect(selectRow(h.page, 'Default translation')).toBeVisible()
})

test('Default translation: the select lists every installed version and changing it moves the Bible tab', async () => {
  const select = selectRow(h.page, 'Default translation')
  await expect(select).toHaveValue('KJV')
  const values = await select.locator('option').allTextContents()
  expect(values.some((v) => v.startsWith('KJV'))).toBe(true)
  expect(values.some((v) => v.startsWith('WEB'))).toBe(true)

  await select.selectOption('WEB')
  await expect.poll(() => setting(h, 'bible.defaultTranslation')).toBe('WEB')
  await expect(rowOf(h.page, 'World English Bible')).toContainText('Default')
})

test('Remove: enabled above one translation, refused at the last, and the bundled KJV is no exception', async () => {
  const rows = h.page.locator('[class*="listRow"]')
  await expect(rows).toHaveCount(2)

  const webRow = rows.filter({ hasText: 'World English Bible' })
  const kjvRow = rows.filter({ hasText: 'King James' })
  await expect(webRow.getByRole('button', { name: 'Remove' })).toBeEnabled()
  // Above one, even the bundled KJV can go.
  await expect(kjvRow.getByRole('button', { name: 'Remove' })).toBeEnabled()

  await webRow.getByRole('button', { name: 'Remove' }).click()
  await expect(h.page.getByRole('dialog')).toContainText('Remove “World English Bible”?')
  await h.page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(rows).toHaveCount(1)
  await expect(kjvRow.getByRole('button', { name: 'Remove' })).toBeDisabled()

  // Put it back for the tests after this one. A fresh mount rereads the list;
  // the page is left open deliberately elsewhere (BIB-5), so this cleanup must not rely on it.
  await invoke(h.page, 'bible:importFile', [writeTranslation('WEB', 'World English Bible')])
  await openPage(h, 'version')
  await openPage(h, 'bible', 'Translations')
  await expect(rows).toHaveCount(2)
})

test('the Browse window rereads the list on its own close (BIB-5)', async () => {
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  const rows = h.page.locator('[class*="listRow"]')
  await expect(rows).toHaveCount(2)

  const file = writeTranslation('NASB1977IMPORT', 'Spec Import Bible')
  await answerOpenPicker(h, [file])
  await rowOf(h.page, 'More translations').getByRole('button', { name: 'Browse' }).click()
  const modal = h.page.getByRole('dialog', { name: 'Bible translations' })
  await expect(modal).toBeVisible()
  await modal.getByRole('tab', { name: 'Import' }).click()
  await modal.getByRole('button', { name: 'Import files' }).click()
  // A successful import moves the window itself to Official, where the new row shows installed.
  await expect(modal.getByText('Spec Import Bible')).toBeVisible()
  await answerOpenPicker(h, [])

  // Closed without reopening Settings: the page behind it still has to notice.
  await h.page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  await expect.poll(() => rows.count()).toBe(3)
  await expect(rows.filter({ hasText: 'Spec Import Bible' })).toBeVisible()

  await rows.filter({ hasText: 'Spec Import Bible' }).getByRole('button', { name: 'Remove' }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(rows).toHaveCount(2)
})

test('More translations: Browse opens the translations window', async () => {
  await rowOf(h.page, 'More translations').getByRole('button', { name: 'Browse' }).click()
  await expect(h.page.getByRole('dialog', { name: 'Bible translations' })).toBeVisible()
  await h.page.keyboard.press('Escape')
})
