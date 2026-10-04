/**
 * Settings → Transcription → Transcription tab: the mode, the cloud provider
 * and its key, the language, and the address of another AutoSermon.
 *
 * Every control is driven the way an operator does and followed to what it
 * changes: the setting main holds, the section that appears, the encrypted key
 * store, and what Test sends to the other computer. The local models and the
 * speech engine are in 124-settings-transcription-local; the Microphone and
 * Advanced tabs are in 124-settings-transcription-input.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import {
  button,
  card,
  enter,
  failIpc,
  ipcCalls,
  openPage,
  rowOf,
  selectRow,
  setting,
  spyIpc,
  stubFetch,
  textRow,
  toast
} from './settings-kit'

let h: Harness
let asr: FakeAsr

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  // No request leaves this computer: a click that starts a download must not reach the internet.
  await stubFetch(h, [])
  await spyIpc(h, ['transcribe:testRemote', 'settings:setSecret', 'settings:clearSecret', 'transcribe:localModels'])
})

test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

/** The page the operator is on, with its Transcription tab showing. */
const open = async (): Promise<void> => {
  await openPage(h, 'transcription', 'Transcription')
  await expect(card(h.page, 'Transcription mode')).toBeVisible()
}

/** The Speech engine line of the Local section. */
const engineRow = () => h.page.locator('[class*="listRow"]').filter({ hasText: /^Speech engine/ })

const mode = (name: 'Cloud' | 'Local' | 'Remote') => h.page.getByRole('tab', { name, exact: true })

/** Pretends transcription is in the given state, as main's events would say. */
const pretend = (state: 'idle' | 'starting'): Promise<void> =>
  h.page.evaluate((next) => {
    const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { transcription: object } } }).__STORE__
    store.setState({ transcription: { ...store.getState().transcription, state: next } })
  }, state)

test.describe('mode', () => {
  test('Cloud, Local and Remote each save the mode and show their own section', async () => {
    await open()

    await mode('Cloud').click()
    await expect.poll(() => setting(h, 'transcription.mode')).toBe('cloud')
    await expect(selectRow(h.page, 'Provider')).toBeVisible()
    await expect(engineRow()).toHaveCount(0)
    await expect(textRow(h.page, 'Server address')).toHaveCount(0)

    await mode('Remote').click()
    await expect.poll(() => setting(h, 'transcription.mode')).toBe('remote')
    await expect(textRow(h.page, 'Server address')).toBeVisible()
    await expect(selectRow(h.page, 'Provider')).toHaveCount(0)

    await mode('Local').click()
    await expect.poll(() => setting(h, 'transcription.mode')).toBe('local')
    await expect(engineRow()).toBeVisible()
    await expect(textRow(h.page, 'Server address')).toHaveCount(0)
  })

  test('the current mode is the selected tab after the page is opened again', async () => {
    await open()
    await mode('Remote').click()
    await expect.poll(() => setting(h, 'transcription.mode')).toBe('remote')

    await openPage(h, 'recorder')
    await open()
    await expect(mode('Remote')).toHaveAttribute('aria-selected', 'true')
    await expect(mode('Local')).toHaveAttribute('aria-selected', 'false')

    await mode('Local').click()
    await expect.poll(() => setting(h, 'transcription.mode')).toBe('local')
  })

  test('while transcription is starting, the mode and the language say they apply at the next start', async () => {
    await open()
    await expect(h.page.getByText('Applies the next time transcription starts')).toHaveCount(0)
    await expect(h.page.getByText('Takes full effect the next time transcription starts')).toHaveCount(0)

    await pretend('starting')
    try {
      await expect(h.page.getByText('Applies the next time transcription starts')).toBeVisible()
      await expect(h.page.getByText('Takes full effect the next time transcription starts')).toBeVisible()
    } finally {
      await pretend('idle')
    }
    await expect(h.page.getByText('Applies the next time transcription starts')).toHaveCount(0)
  })

  test('AI providers opens the AI providers page', async () => {
    await open()
    await button(rowOf(card(h.page, 'Transcription mode'), 'AI providers'), 'Open').click()
    await expect.poll(() => h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { settingsPage: string } } }).__STORE__.getState().settingsPage)).toBe('ai')
    await expect(h.page.locator('section h1').first()).toHaveText(/AI providers/i)
  })
})

test.describe('language', () => {
  test('the choice is saved, and every language offered is accepted', async () => {
    await open()
    const language = selectRow(h.page, 'Recognition language')
    const offered = await language.locator('option').evaluateAll((all) => (all as HTMLOptionElement[]).map((o) => o.value))
    expect(offered).toContain('en')
    expect(offered).toContain('es')

    for (const code of ['es', 'en-GB', 'fr', 'en']) {
      await language.selectOption(code)
      await expect.poll(() => setting(h, 'transcription.language'), { message: `${code} was not saved` }).toBe(code)
    }
  })

  test('the speech models are read again for the new language', async () => {
    await open()
    await mode('Local').click()
    await expect(engineRow()).toBeVisible()
    const before = (await ipcCalls(h, 'transcribe:localModels')).length

    await selectRow(h.page, 'Recognition language').selectOption('de')
    await expect.poll(async () => (await ipcCalls(h, 'transcribe:localModels')).length).toBeGreaterThan(before)

    await selectRow(h.page, 'Recognition language').selectOption('en')
    await expect.poll(() => setting(h, 'transcription.language')).toBe('en')
  })

  test('a language the default model cannot hear says which model is used instead', async () => {
    test.skip(process.platform === 'darwin', 'the NVIDIA models are not offered on a Mac')
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'local', localModel: 'nvidia-nemotron-parakeet', language: 'en' } })
    await open()
    await expect(h.page.getByText(/is English only/)).toHaveCount(0)

    await selectRow(h.page, 'Recognition language').selectOption('es')
    await expect(h.page.getByText(/is English only; install Small for Spanish/)).toBeVisible()

    await selectRow(h.page, 'Recognition language').selectOption('en')
    await expect(h.page.getByText(/is English only/)).toHaveCount(0)
  })
})

test.describe('cloud provider and key', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'cloud', cloudProvider: 'openai' } })
  })

  test('the provider is saved, and the key row is named for it', async () => {
    await open()
    const provider = selectRow(h.page, 'Provider')
    await expect(rowOf(card(h.page, 'Transcription mode'), 'OpenAI API key')).toBeVisible()

    await provider.selectOption('groq')
    await expect.poll(() => setting(h, 'transcription.cloudProvider')).toBe('groq')
    await expect(rowOf(card(h.page, 'Transcription mode'), 'Groq API key')).toBeVisible()

    await provider.selectOption('gemini')
    await expect.poll(() => setting(h, 'transcription.cloudProvider')).toBe('gemini')
    await expect(rowOf(card(h.page, 'Transcription mode'), 'Google Gemini API key')).toBeVisible()

    await provider.selectOption('openai')
    await expect.poll(() => setting(h, 'transcription.cloudProvider')).toBe('openai')
  })

  test('AutoSermon Cloud is listed but cannot be chosen until it is available', async () => {
    await open()
    const option = selectRow(h.page, 'Provider').locator('option[value="autosermon"]')
    await expect(option).toBeDisabled()
    await expect(option).toHaveText(/AutoSermon Cloud \(coming soon\)/)
  })

  test('Save stays off until a key is typed, then stores it and shows Key saved', async () => {
    await open()
    await selectRow(h.page, 'Provider').selectOption('openai')
    const row = rowOf(card(h.page, 'Transcription mode'), 'OpenAI API key')
    const save = row.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeDisabled()

    await row.locator('input[title="API key"]').fill('sk-test-0001')
    await expect(save).toBeEnabled()
    await save.click()

    await expect(toast(h.page, 'API key saved.')).toBeVisible()
    await expect(row.getByText('Key saved')).toBeVisible()
    expect(await setting(h, 'ai.providers.openai.hasKey')).toBe(true)
    expect(await ipcCalls(h, 'settings:setSecret')).toEqual([['openai', 'sk-test-0001']])
  })

  test('Clear removes the stored key and brings the field back', async () => {
    await open()
    const row = rowOf(card(h.page, 'Transcription mode'), 'OpenAI API key')
    await expect(row.getByText('Key saved')).toBeVisible()

    await row.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(toast(h.page, 'API key removed.')).toBeVisible()
    await expect(row.locator('input[title="API key"]')).toBeVisible()
    expect(await setting(h, 'ai.providers.openai.hasKey')).toBe(false)
    expect((await ipcCalls(h, 'settings:clearSecret')).at(-1)).toEqual(['openai'])
  })

  test('Enter in the key field saves it, and each provider keeps its own key', async () => {
    await open()
    await selectRow(h.page, 'Provider').selectOption('groq')
    const row = rowOf(card(h.page, 'Transcription mode'), 'Groq API key')
    const field = row.locator('input[title="API key"]')
    await field.fill('gsk-test-0002')
    await field.press('Enter')
    await expect(row.getByText('Key saved')).toBeVisible()
    expect(await setting(h, 'ai.providers.groq.hasKey')).toBe(true)
    expect(await setting(h, 'ai.providers.openai.hasKey'), 'saving Groq must not touch OpenAI').toBe(false)

    await row.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(row.locator('input[title="API key"]')).toBeVisible()
    await selectRow(h.page, 'Provider').selectOption('openai')
  })

  test('a key that cannot be stored is reported and stays in the field', async () => {
    await open()
    await selectRow(h.page, 'Provider').selectOption('openai')
    const row = rowOf(card(h.page, 'Transcription mode'), 'OpenAI API key')
    const field = row.locator('input[title="API key"]')
    await field.fill('sk-test-0003')
    await failIpc(h, 'settings:setSecret', 1)
    await row.getByRole('button', { name: 'Save', exact: true }).click()

    await expect(toast(h.page, /Could not save the key\..*Simulated failure/)).toBeVisible()
    await expect(field).toHaveValue('sk-test-0003')
    expect(await setting(h, 'ai.providers.openai.hasKey')).toBe(false)
  })

  test('a key that cannot be removed is reported and stays saved', async () => {
    await open()
    const row = rowOf(card(h.page, 'Transcription mode'), 'OpenAI API key')
    await row.locator('input[title="API key"]').fill('sk-test-0004')
    await row.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(row.getByText('Key saved')).toBeVisible()

    await failIpc(h, 'settings:clearSecret', 1)
    await row.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(toast(h.page, /Could not remove the key\..*Simulated failure/)).toBeVisible()
    await expect(row.getByText('Key saved')).toBeVisible()
    expect(await setting(h, 'ai.providers.openai.hasKey')).toBe(true)

    await row.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(row.locator('input[title="API key"]')).toBeVisible()
  })
})

test.describe('remote server', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: '' } })
  })

  test('Test with nothing typed asks for the address and does not connect', async () => {
    await open()
    const before = (await ipcCalls(h, 'transcribe:testRemote')).length
    await button(h.page, 'Test').click()
    await expect(toast(h.page, /Enter the other computer.s address first/)).toBeVisible()
    expect((await ipcCalls(h, 'transcribe:testRemote')).length).toBe(before)
  })

  test('Test connects to the address in the field, saved or not', async () => {
    await open()
    const field = textRow(h.page, 'Server address')
    await field.fill(asr.url)
    // No Enter and no click elsewhere: the button takes the focus and must still test what is typed.
    await button(h.page, 'Test').click()

    const status = rowOf(card(h.page, 'Transcription mode'), 'Connection')
    await expect(status.getByText('Reachable')).toBeVisible()
    await expect(status.getByText(/Responded in \d+ ms/)).toBeVisible()
    expect((await ipcCalls(h, 'transcribe:testRemote')).at(-1)).toEqual([asr.url])
  })

  test('Enter saves the address, and Escape puts the saved one back', async () => {
    await open()
    const field = textRow(h.page, 'Server address')
    await enter(field, asr.url)
    await expect.poll(() => setting(h, 'transcription.remoteUrl')).toBe(asr.url)

    await field.fill('10.9.9.9:1')
    await field.press('Escape')
    await expect(field).toHaveValue(asr.url)
    expect(await setting(h, 'transcription.remoteUrl')).toBe(asr.url)
  })

  test('an address nothing answers on tests as Unreachable', async () => {
    await open()
    const field = textRow(h.page, 'Server address')
    await field.fill('127.0.0.1:1')
    await button(h.page, 'Test').click()

    const status = rowOf(card(h.page, 'Transcription mode'), 'Connection')
    await expect(status.getByText('Unreachable')).toBeVisible()
    expect((await ipcCalls(h, 'transcribe:testRemote')).at(-1)).toEqual(['127.0.0.1:1'])
    await field.press('Escape')
  })

  test('a second test replaces the result of the first', async () => {
    await open()
    const field = textRow(h.page, 'Server address')
    await field.fill(asr.url)
    await button(h.page, 'Test').click()
    const status = rowOf(card(h.page, 'Transcription mode'), 'Connection')
    await expect(status.getByText('Reachable')).toBeVisible()

    await field.fill('127.0.0.1:1')
    await button(h.page, 'Test').click()
    await expect(status.getByText('Unreachable')).toBeVisible()
    await expect(status.getByText('Reachable', { exact: true })).toHaveCount(0)
  })
})
