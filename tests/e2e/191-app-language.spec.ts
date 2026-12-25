/**
 * The app in another language: chosen in Settings → General, used after a
 * restart by the window, the menus and the pages phones open, with the names
 * the app looks for (folders, song groups) still kept in English.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Folder, Settings } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

test('Settings → General keeps the language, and asks for a restart', async () => {
  const h = await launch()
  try {
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState(): { setSettingsPage(p: string): void } } }).__STORE__.getState().setSettingsPage('version'))
    await h.page.getByRole('combobox', { name: 'Language' }).selectOption('es')
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).appLanguage).toBe('es')
    await expect(h.page.getByText('Restart to change the language')).toBeVisible()
  } finally {
    await h.close()
  }
})

for (const [language, words] of Object.entries({
  es: { page: 'Presentación', folder: 'Canciones', file: 'Archivo' },
  de: { page: 'Präsentation', folder: 'Lieder', file: 'Datei' },
  ko: { page: '프레젠테이션', folder: '찬양', file: '파일' }
})) {
  test(`opens in ${language} when that is the language saved`, async () => {
    const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({ appLanguage: language }))
    const h: Harness = await launch({ userData })
    try {
      await h.page.locator('header').getByRole('button', { name: words.page, exact: true }).click()
      await expect(h.page.getByText(words.folder, { exact: true }).first()).toBeVisible()
      // What is stored is what every copy of the app looks for.
      expect(((await invoke<{ folders?: Folder[] }>(h.page, 'library:parts', ['folders'], null)).folders ?? []).map((f) => f.name)).toContain('Songs')
      const menus = await h.app.evaluate(({ Menu }) => (Menu.getApplicationMenu()?.items ?? []).map((m) => m.label.replace('&', '')))
      expect(menus.some((m) => m.startsWith(words.file)), menus.join(', ')).toBe(true)
    } finally {
      await h.close()
    }
  })
}
