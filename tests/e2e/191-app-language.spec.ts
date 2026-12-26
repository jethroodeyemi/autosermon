/**
 * The app in another language: taken up as it is chosen, by the window, the
 * menus, the pages phones open and the words AutoSermon wrote itself (the
 * starter themes, "Main screen"), with nothing restarted and transcription
 * still listening. The names the app looks for (folders, song groups) stay in
 * English underneath.
 *
 * And the sermon's language with it: the app's own until a church has one,
 * asked for when the two part, and bringing a Bible in that language with it.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, startFakeAsr, storeState, type Harness } from './helpers'
import type { Folder, Prop, Settings } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const profile = (settings: object): string => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings))
  return dir
}

const spanishBible = (): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'spec191-')), 'RVX.json')
  const verses = [
    { b: 43, c: 3, v: 16, t: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.' },
    { b: 43, c: 3, v: 17, t: 'Porque no envió Dios a su Hijo al mundo para que condene al mundo, mas para que el mundo sea salvo por él.' },
    { b: 45, c: 8, v: 28, t: 'Y sabemos que a los que a Dios aman, todas las cosas les ayudan a bien, es a saber, a los que conforme al propósito son llamados.' }
  ]
  writeFileSync(file, JSON.stringify({ translation: { id: 'RVX', name: 'RVX' }, verses }))
  return file
}

const settingsOf = (h: Harness): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const menusOf = (h: Harness): Promise<string[]> => h.app.evaluate(({ Menu }) => (Menu.getApplicationMenu()?.items ?? []).map((m) => m.label.replace('&', '')))
const openPage = (h: Harness, page: string): Promise<void> =>
  h.page.evaluate((p) => (window as unknown as { __STORE__: { getState(): { setSettingsPage(p: string): void } } }).__STORE__.getState().setSettingsPage(p), page)
const chooseLanguage = async (h: Harness, code: string): Promise<void> => {
  await h.page.locator('select').filter({ has: h.page.locator('option[value="system"]') }).selectOption(code)
}

test.describe('chosen in Settings → General, by a church set up in English', () => {
  let h: Harness

  test.beforeAll(async () => {
    h = await launch({ userData: profile({ transcription: { language: 'en' } }), fakeAudio: true })
    await invoke(h.page, 'bible:importFile', [spanishBible()])
  })
  test.afterAll(async () => h?.close())

  test('the window, the menus, the phones’ pages and the starter words are in it at once', async () => {
    const props = await storeState<Prop[]>(h.page, 'props')
    const [own, starter] = props
    await invoke(h.page, 'props:save', { ...own, name: 'Ours' })
    await openPage(h, 'version')
    const marked = await h.page.evaluate(() => ((window as unknown as { __SAME__: boolean }).__SAME__ = true))
    expect(marked).toBe(true)

    await chooseLanguage(h, 'es')
    await expect(h.page.locator('header').getByRole('button', { name: 'Presentación', exact: true })).toBeVisible()
    await expect(h.page.getByText('Idioma', { exact: true }).first()).toBeVisible()
    expect(await h.page.evaluate(() => (window as unknown as { __SAME__?: boolean }).__SAME__), 'the window was not loaded again').toBe(true)
    await expect.poll(() => menusOf(h)).toContainEqual(expect.stringMatching(/^Archivo/))

    // What the app wrote is in the new words; what the church wrote is not touched.
    await expect.poll(async () => (await storeState<Prop[]>(h.page, 'props')).find((p) => p.id === starter!.id)?.name).not.toBe(starter!.name)
    expect((await storeState<Prop[]>(h.page, 'props')).find((p) => p.id === own!.id)?.name).toBe('Ours')
    expect((await settingsOf(h)).display.outputs[0]!.name).toBe('Pantalla principal')
    expect(((await invoke<{ folders?: Folder[] }>(h.page, 'library:parts', ['folders'], null)).folders ?? []).map((f) => f.name)).toContain('Songs')

    const { port } = await invoke<{ port: number }>(h.page, 'server:start')
    const remote = await (await fetch(`http://127.0.0.1:${port}/remote`)).text()
    expect(remote).toContain('Control remoto')
    await invoke(h.page, 'server:stop')
  })

  test('which language the sermons are in is asked, and its Bible comes with it', async () => {
    const asked = h.page.getByRole('dialog', { name: 'Idioma del sermón' })
    await expect(asked.getByRole('combobox')).toHaveValue('es')
    await asked.getByRole('button', { name: 'Listo' }).click()
    await expect(asked).toHaveCount(0)
    await expect.poll(async () => (await settingsOf(h)).transcription).toMatchObject({ language: 'es', askLanguage: false })
    await expect.poll(async () => (await settingsOf(h)).bible, { timeout: 15_000 }).toMatchObject({ defaultTranslation: 'RVX', language: 'es' })
    expect(await storeState<string>(h.page, 'translation')).toBe('RVX')
  })

  test('back in English while listening, it goes on listening, and the sermons stay in Spanish', async () => {
    const asr = await startFakeAsr()
    try {
      await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
      await invoke(h.page, 'transcribe:start')
      await asr.connected()
      await expect.poll(() => storeState<string>(h.page, 'transcription.state')).toBe('listening')

      await chooseLanguage(h, 'en')
      await expect(h.page.locator('header').getByRole('button', { name: 'Presentation', exact: true })).toBeVisible()
      const asked = h.page.getByRole('dialog', { name: 'Sermon language' })
      await expect(asked.getByRole('combobox')).toHaveValue('en')
      // Closed, not answered: the sermons are what they were.
      await h.page.keyboard.press('Escape')
      await expect(asked).toHaveCount(0)
      expect((await settingsOf(h)).transcription).toMatchObject({ language: 'es', askLanguage: false })

      expect(await storeState<string>(h.page, 'transcription.state')).toBe('listening')
      asr.say('Abran sus Biblias en Juan capítulo tres, versículo dieciséis.')
      await expect.poll(async () => (await storeState<Array<{ ref: string; verses: Array<{ localBook?: string }> }>>(h.page, 'detections')).map((d) => `${d.ref} ${d.verses[0]?.localBook}`)).toContain('John 3:16 Juan')
      expect((await settingsOf(h)).display.outputs[0]!.name).toBe('Main screen')
    } finally {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
      await asr.close()
    }
  })

  test('on the transcript, before it starts, the sermon’s language can be seen and changed', async () => {
    await h.page.evaluate(() => {
      const st = (window as unknown as { __STORE__: { getState(): { setScreen(s: string): void; newTranscriptSession(): Promise<void> } } }).__STORE__.getState()
      st.setScreen('verses')
      return st.newTranscriptSession()
    })
    const choice = h.page.locator('[data-tour="transcript"]:visible').getByRole('combobox', { name: 'Sermon language' })
    await expect(choice).toHaveValue('es')
    await choice.selectOption('en')
    // And back to the King James, which is here already.
    await expect.poll(async () => (await settingsOf(h)).bible, { timeout: 15_000 }).toMatchObject({ defaultTranslation: 'KJV', language: 'en' })
  })
})

test('setup begins in the computer’s language, can be put in another, and leaves the sermon in it', async () => {
  const h = await launch({ seed: false, userData: profile({ appLanguage: 'de' }) })
  try {
    const setup = h.page.locator('[role="dialog"][aria-modal="true"]')
    await expect(setup.getByRole('heading', { name: 'Willkommen bei AutoSermon' })).toBeVisible()
    await setup.getByRole('combobox', { name: 'Sprache' }).selectOption('en')
    await expect(setup.getByRole('heading', { name: 'Welcome to AutoSermon' })).toBeVisible()
    await setup.getByRole('button', { name: /^Step 3/ }).click()
    await expect(setup.getByRole('combobox', { name: 'Sermon language' })).toHaveValue('en')
    expect((await settingsOf(h)).transcription.language).toBe('')
    await setup.getByRole('button', { name: 'Skip setup' }).click()
    await expect.poll(async () => (await settingsOf(h)).transcription.language).toBe('en')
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
    const h = await launch({ userData: profile({ appLanguage: language, bible: { language } }) })
    try {
      await h.page.locator('header').getByRole('button', { name: words.page, exact: true }).click()
      await expect(h.page.getByText(words.folder, { exact: true }).first()).toBeVisible()
      // What is stored is what every copy of the app looks for.
      expect(((await invoke<{ folders?: Folder[] }>(h.page, 'library:parts', ['folders'], null)).folders ?? []).map((f) => f.name)).toContain('Songs')
      const menus = await menusOf(h)
      expect(menus.some((m) => m.startsWith(words.file)), menus.join(', ')).toBe(true)
    } finally {
      await h.close()
    }
  })
}
