/**
 * Licensed Bible translations, bought and installed through the real
 * translations window against a stand-in store.
 *
 * The stand-in (cloud-gateway.ts) sells one translation, TST — a few chapters
 * of the public-domain KJV relabelled, never a publisher's text — and lists the
 * six licensed translations (NIV, NKJV, …) as not on sale, as the real store
 * does until a publisher's licence is in place. Nothing reaches Stripe or the
 * site: checkout returns a made-up url, which is captured where the app would
 * open the browser, and `bibles.own` / `bibles.refund` play the webhook.
 *
 * In order, because each step needs the last:
 *   1. an entry that is not on sale shows no Buy;
 *   2. Buy opens a checkout url;
 *   3. the store marks it owned and Install appears without a restart;
 *   4. Install works, and the notice is shown;
 *   5. a TST verse shows in the Bible screen, and outputs carry "TST";
 *   6. the file on disk is not plaintext;
 *   7. export is refused;
 *   8. a refund removes it at the next revalidation (a restart).
 */
import { expect, test, type Locator } from '@playwright/test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import {
  TST_CHECKOUT,
  TST_NOTICE,
  signedInProfile,
  startCloudGateway,
  type CloudGateway
} from './cloud-gateway'
import type { BibleTranslation, ProgramState, Verse } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let gw: CloudGateway
let h: Harness
let profile = ''
let biblesDir = ''

const launchStore = async (captureBrowser = false): Promise<Harness> => {
  const harness = await launch({ userData: profile, env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: gw.url } })
  if (!captureBrowser) return harness
  /*
   * Patched in the MAIN process: `window.autosermon` is frozen by the
   * contextBridge, and shell.openExternal is where checkout really leaves.
   */
  await harness.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __OPENED__?: string[] }
    box.__OPENED__ = []
    shell.openExternal = async (url: string): Promise<void> => {
      box.__OPENED__!.push(url)
    }
  })
  return harness
}

const opened = async (): Promise<string[]> =>
  h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ ?? [])

const translations = (): Promise<BibleTranslation[]> => invoke<BibleTranslation[]>(h.page, 'bible:translations')

/** The translations window, opened the way an operator opens it: Bible → translation → Get more translations. */
async function openWindow(): Promise<Locator> {
  await goTo(h.page, 'bible')
  await h.page.getByTitle('Change Bible translation').click()
  await h.page.getByRole('button', { name: 'Get more translations' }).click()
  const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Loading catalog…')).toHaveCount(0, { timeout: 20_000 })
  return dialog
}

const row = (dialog: Locator, id: string): Locator => dialog.locator(`[data-translation="${id}"]`)

test.beforeAll(async () => {
  gw = await startCloudGateway('standard')
  profile = signedInProfile(gw)
  h = await launchStore(true)
  const info = await invoke<{ paths: { bibles: string } }>(h.page, 'app:info')
  biblesDir = info.paths.bibles
})

test.afterAll(async () => {
  await h?.close()
  await gw?.close()
})

test('a licensed translation not yet on sale is listed with its publisher and no Buy', async () => {
  const dialog = await openWindow()
  for (const [id, publisher] of [
    ['NIV', 'Biblica'],
    ['NKJV', 'Thomas Nelson'],
    ['NLT', 'Tyndale'],
    ['MSG', 'NavPress'],
    ['AMP', 'Lockman'],
    ['AMPC', 'Lockman']
  ]) {
    const entry = row(dialog, id)
    await expect(entry, id).toBeVisible()
    await expect(entry, id).toContainText(publisher)
    await expect(entry, id).toContainText('Not yet available')
    await expect(entry.getByRole('button', { name: /Buy/ }), `${id} must not be buyable`).toHaveCount(0)
    await expect(entry.getByRole('button', { name: 'Install' }), `${id} must not be installable`).toHaveCount(0)
  }
  // The free ones are still there beside them.
  await expect(row(dialog, 'KJV')).toBeVisible()
})

test('Buy opens checkout in the browser, for this account', async () => {
  const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
  const buy = row(dialog, 'TST').getByRole('button', { name: /^Buy/ })
  await expect(buy).toBeVisible()
  await expect(buy).toContainText('1.00')
  await buy.click()
  await expect.poll(opened, { timeout: 15_000 }).toEqual([TST_CHECKOUT])
  expect(gw.bibles.checkouts).toEqual([{ id: 'TST', auth: `Bearer ${gw.token}` }])
  // Not bought yet: nothing to install, and nothing downloaded.
  await expect(row(dialog, 'TST').getByRole('button', { name: 'Install' })).toHaveCount(0)
  expect(gw.bibles.downloads).toEqual([])
})

test('once the store says it is owned, Install appears without a restart', async () => {
  gw.bibles.own('TST')
  const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
  // The window asks again every few seconds after Buy, and on focus.
  await expect(row(dialog, 'TST').getByRole('button', { name: 'Install' })).toBeVisible({ timeout: 20_000 })
  await expect(row(dialog, 'TST')).toContainText(TST_NOTICE)
})

test('Install downloads it with the device token and marks it licensed', async () => {
  const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
  await row(dialog, 'TST').getByRole('button', { name: 'Install' }).click()
  await expect(row(dialog, 'TST').getByRole('button', { name: /Installed/ })).toBeVisible({ timeout: 30_000 })
  await expect(row(dialog, 'TST')).toContainText(TST_NOTICE)
  expect(gw.bibles.downloads).toEqual([{ id: 'TST', auth: `Bearer ${gw.token}`, status: 200 }])

  const tst = (await translations()).find((t) => t.id === 'TST')
  expect(tst).toMatchObject({ installed: true, licensed: true, source: 'licensed', copyright: TST_NOTICE })
})

test('a TST verse shows in the Bible screen, and every output carries the abbreviation', async () => {
  const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
  // Use it, from the row's own menu, as an operator would.
  await row(dialog, 'TST').getByRole('button', { name: /Installed/ }).click()
  await h.page.getByRole('menuitemcheckbox', { name: 'Use as default translation' }).click()
  await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('TST')
  await dialog.getByTitle('Close').click()
  await expect(dialog).toHaveCount(0)

  const reference = h.page.getByLabel('Bible reference')
  await reference.fill('John 3')
  await reference.press('Enter')
  await expect(h.page.getByText('For God so loved the world', { exact: false }).first()).toBeVisible({ timeout: 15_000 })
  const chapter = await storeState<Verse[]>(h.page, 'chapterVerses')
  expect(chapter.length).toBe(36)
  expect(new Set(chapter.map((v) => v.translation))).toEqual(new Set(['TST']))

  // Shown with "Show translation name" off, the abbreviation still goes out.
  const [verse] = await invoke<Verse[]>(h.page, 'bible:chapter', 'TST', 'John', 3)
  await invoke(h.page, 'program:show', { type: 'scripture', verses: [verse], ref: 'John 3:1', translation: 'TST', licensed: false })
  const state = await invoke<ProgramState>(h.page, 'program:state')
  expect(state.content).toMatchObject({ type: 'scripture', translation: 'TST', licensed: true })
  await invoke(h.page, 'program:clear')
})

test('the text on disk is sealed, not plaintext', async () => {
  const names = readdirSync(biblesDir)
  expect(names).toContain('TST.aslic')
  expect(names, 'no open copy beside the sealed one').not.toContain('TST.json')
  const bytes = readFileSync(join(biblesDir, 'TST.aslic'))
  for (const phrase of ['For God so loved the world', 'In the beginning God created', 'The LORD is my shepherd', '"verses"']) {
    expect(bytes.includes(Buffer.from(phrase, 'utf8')), `"${phrase}" readable in the file`).toBe(false)
    expect(bytes.includes(Buffer.from(phrase, 'utf16le')), `"${phrase}" readable in the file as UTF-16`).toBe(false)
  }
  // The manifest records it as licensed, and holds no verse text either.
  const manifest = readFileSync(join(biblesDir, 'translations.json'), 'utf8')
  expect(manifest).toContain('"licensed":true')
  expect(manifest).not.toContain('For God so loved')
})

test('export is refused, and nothing is written', async () => {
  const before = readdirSync(biblesDir).sort()
  const result = await invoke<{ canceled: boolean; path: string | null }>(h.page, 'doc:export', 'bible', ['TST'])
  expect(result).toEqual({ canceled: true, path: null })
  expect(readdirSync(biblesDir).sort()).toEqual(before)
  // A backup carries the library, never a translation's text. A scripture
  // theme's sample words (John 3:16 as it ships, shown while it is designed)
  // are its own, not read from any translation, so they are left out here.
  const library = JSON.stringify(await invoke(h.page, 'library:snapshot'), (key, value) => (key === 'sampleText' ? undefined : value))
  expect(library).not.toContain('For God so loved')
})

test('a refund removes it at the next revalidation, and the default moves off it', async () => {
  expect((await invoke<{ bible: { defaultTranslation: string } }>(h.page, 'settings:get')).bible.defaultTranslation).toBe('TST')
  gw.bibles.refund('TST')

  // Restart: the check runs shortly after start. Close without deleting the profile.
  await h.app.close()
  h = await launchStore()

  await expect
    .poll(async () => (await translations()).some((t) => t.id === 'TST'), { timeout: 30_000 })
    .toBe(false)
  expect(existsSync(join(biblesDir, 'TST.aslic'))).toBe(false)
  const settings = await invoke<{ bible: { defaultTranslation: string } }>(h.page, 'settings:get')
  expect(settings.bible.defaultTranslation).not.toBe('TST')
  await expect(h.page.getByText('TST was refunded and has been removed.')).toBeVisible({ timeout: 10_000 })
})

test('with the store unreachable, nothing is removed and nothing can be bought', async () => {
  // Buy and install again, then take the store away: offline must never cost a church its Bible.
  gw.bibles.licences.TST = 'owned'
  await invoke(h.page, 'bible:install', 'TST')
  expect((await translations()).some((t) => t.id === 'TST' && t.licensed)).toBe(true)
  await h.app.close()
  await gw.close()

  h = await launchStore()
  await h.page.waitForTimeout(8_000)
  expect((await translations()).some((t) => t.id === 'TST' && t.licensed), 'kept offline').toBe(true)
  const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'TST', 'Genesis', 1)
  expect(verses[0]?.text).toContain('In the beginning')
  const catalog = await invoke<BibleTranslation[]>(h.page, 'bible:catalog')
  expect(catalog.find((t) => t.id === 'NIV')?.store?.state).toBe('unreachable')
})
