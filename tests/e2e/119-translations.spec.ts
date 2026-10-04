/**
 * Bible translations window: the catalogue, search, the language filter, the
 * row menu, a third-party catalog source and importing a file — driven
 * through the real bible service.
 *
 * Buying a licensed translation through the real store is already covered
 * end to end in 98-bible-store.spec.ts; this covers the window's own
 * controls on the free, built-in catalogue, so nothing here downloads a real
 * translation over the network — the one extra translation these tests need
 * is imported from a local file.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, launch, storeState, type Harness } from './helpers'

let h: Harness
let scratch: string

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-119t-'))
  h = await launch()
  await goTo(h.page, 'bible')
})
test.afterAll(async () => {
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

/** Answers the next file picker with these paths (or cancels it when none). */
async function pick(paths: string[]): Promise<void> {
  await h.app.evaluate((_, p) => {
    if (p) process.env.AUTOSERMON_E2E_OPEN_PATHS = p
    else delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  }, paths.length ? JSON.stringify(paths) : '')
}

const row = (id: string): Locator => h.page.locator(`[data-translation="${id}"]`)

/** Opens the window the way an operator does: from the Bible screen's picker. */
const openModal = async (): Promise<void> => {
  await h.page.getByTitle('Change Bible translation').click()
  await h.page.getByRole('button', { name: 'Get more translations' }).click()
  await expect(h.page.getByRole('dialog', { name: 'Bible translations' })).toBeVisible()
}
const closeModal = async (): Promise<void> => {
  await h.page.keyboard.press('Escape')
  await expect.poll(() => storeState<boolean>(h.page, 'translationsModal')).toBe(false)
}

test('"Get more translations" opens the window on the Official tab with what is installed', async () => {
  await openModal()
  await expect(row('KJV')).toBeVisible()
  await expect(row('KJV').getByRole('button', { name: /^Installed/ })).toBeVisible()
  await closeModal()
})

test('search narrows the list to a match by name or id, and clearing it brings the rest back', async () => {
  await openModal()
  await h.page.getByLabel('Search translations').fill('Young')
  await expect(row('YLT')).toBeVisible()
  await expect(row('KJV')).toHaveCount(0)

  await h.page.getByLabel('Search translations').fill('nothing matches this at all')
  await expect(h.page.getByText(/No translations match/)).toBeVisible()
  await expect(row('YLT')).toHaveCount(0)

  await h.page.getByLabel('Search translations').fill('')
  await expect(row('KJV')).toBeVisible()
  await expect(row('YLT')).toBeVisible()
  await closeModal()
})

test('the language filter narrows the list to that language’s group', async () => {
  await openModal()
  // JPS (Jewish Publication Society) is catalogued under "he-en"; the rest
  // the window ships knowing about are English.
  await expect(row('JPS')).toBeVisible()
  await h.page.getByLabel('Filter by language').selectOption({ label: 'English' })
  await expect(row('JPS')).toHaveCount(0)
  await expect(row('KJV')).toBeVisible()

  await h.page.getByLabel('Filter by language').selectOption({ value: 'all' })
  await expect(row('JPS')).toBeVisible()
  await closeModal()
})

test('Remove is disabled while it is the operator’s only translation', async () => {
  await openModal()
  await row('KJV').getByRole('button', { name: /^Installed/ }).click()
  await expect(h.page.getByRole('menuitem', { name: 'Remove', exact: true })).toBeDisabled()
  await h.page.keyboard.press('Escape') // the dropdown
  await closeModal()
})

test('a catalog source that cannot be read says so, and Retry asks again', async () => {
  await openModal()
  await h.page.getByRole('tab', { name: 'Third party' }).click()
  await h.page.getByLabel('Catalog source URL').fill('http://127.0.0.1:1/catalog.json')
  await h.page.getByRole('button', { name: 'Add source' }).click()
  await expect(h.page.getByText(/Could not read that catalog/)).toBeVisible({ timeout: 15_000 })

  await h.page.getByRole('button', { name: 'Retry' }).click()
  await expect(h.page.getByText(/Could not read that catalog/)).toBeVisible({ timeout: 15_000 })
  await closeModal()
})

test('a cancelled Import tab picker imports nothing', async () => {
  await pick([])
  await openModal()
  await h.page.getByRole('tab', { name: 'Import' }).click()
  await h.page.getByRole('button', { name: 'Import files' }).click()
  await h.page.waitForTimeout(300)
  await expect(h.page.getByRole('status')).toHaveCount(0)
  await closeModal()
})

test.describe('the row menu, on a translation installed only for this test', () => {
  const ID = 'ZTEST119'

  test.beforeAll(async () => {
    const file = join(scratch, `${ID.toLowerCase()}.json`)
    writeFileSync(file, JSON.stringify({ verses: [{ b: 1, c: 1, v: 1, t: 'Test verse text.' }] }))
    await pick([file])
    await openModal()
    await h.page.getByRole('tab', { name: 'Import' }).click()
    await h.page.getByRole('button', { name: 'Import files' }).click()
    await expect(h.page.getByText(/^Imported ZTEST119 —/)).toBeVisible()
    // Import lands back on the Official tab, where the new row now shows.
    await expect(row(ID)).toBeVisible()
    await pick([])
  })
  test.afterAll(async () => {
    await closeModal()
  })

  test('Use as default translation changes the setting', async () => {
    await row(ID).getByRole('button', { name: /^Installed/ }).click()
    // A checkable item (it shows a tick once chosen) is a menuitemcheckbox,
    // not a plain menuitem — the same distinction a screen reader relies on.
    await h.page.getByRole('menuitemcheckbox', { name: 'Use as default translation' }).click()
    await expect.poll(() => storeState<string>(h.page, 'settings.bible.defaultTranslation')).toBe(ID)
    await expect(row(ID).getByText('Default')).toBeVisible()
  })

  test('Star this translation marks it, and Remove star clears it', async () => {
    await row(ID).getByRole('button', { name: /^Installed/ }).click()
    await h.page.getByRole('menuitem', { name: 'Star this translation' }).click()
    await expect.poll(() => storeState<string[]>(h.page, 'settings.bible.starred')).toContain(ID)
    await expect(row(ID).getByTitle('Starred')).toBeVisible()

    await row(ID).getByRole('button', { name: /^Installed/ }).click()
    await h.page.getByRole('menuitem', { name: 'Remove star' }).click()
    await expect.poll(() => storeState<string[]>(h.page, 'settings.bible.starred')).not.toContain(ID)
  })

  test('Remove asks first, and removing it hands the default back to KJV', async () => {
    await row(ID).getByRole('button', { name: /^Installed/ }).click()
    await h.page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
    const confirm = h.page.getByRole('dialog', { name: 'Remove translation' })
    await expect(confirm).toBeVisible()

    // Cancel first: nothing changes.
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(row(ID)).toBeVisible()

    await row(ID).getByRole('button', { name: /^Installed/ }).click()
    await h.page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
    await h.page.getByRole('dialog', { name: 'Remove translation' }).getByRole('button', { name: 'Remove' }).click()

    await expect(row(ID)).toHaveCount(0)
    await expect.poll(() => storeState<string>(h.page, 'settings.bible.defaultTranslation')).toBe('KJV')
  })
})
