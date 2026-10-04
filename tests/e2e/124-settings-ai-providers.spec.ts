/**
 * Settings → AI providers: every control, driven the way a person drives it.
 *
 * A stand-in OpenAI-compatible model and a stand-in Ollama server answer for
 * the real ones, and the rest of the internet is refused, so a click can never
 * reach a real provider. A control is followed to what it changes: the setting
 * main holds, the model the provider is actually sent (read from the requests
 * the stand-in received), the text on the card, and what the shell is asked to
 * open.
 */
import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { NO_AI_KEYS, invoke, launch, type Harness } from './helpers'
import { startFakeModel, type FakeModel } from './fake-model'
import { button, flip, ipcCalls, openPage, recordShell, restoreFetch, selectRow, setAccount, setting, shellCalls, spyIpc, stubFetch, toast } from './settings-kit'

test.describe.configure({ mode: 'serial' })

let h: Harness
let model: FakeModel
let ollama: FakeOllama

interface FakeOllama {
  url: string
  /** The models /api/tags lists; null makes the server answer with an error. */
  models: string[] | null
  close: () => Promise<void>
}

/** A server that speaks the one Ollama call the app makes to list models. */
async function startFakeOllama(models: string[] | null): Promise<FakeOllama> {
  const fake: FakeOllama = { url: '', models, close: async () => undefined }
  const server: Server = createServer((req, res) => {
    if (req.url?.startsWith('/api/tags') && fake.models) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ models: fake.models.map((name) => ({ name })) }))
      return
    }
    res.writeHead(fake.models ? 404 : 500)
    res.end('{}')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  fake.close = () => new Promise<void>((done) => server.close(() => done()))
  return fake
}

/** Nothing listens here, so an Ollama pointed at it is not connected. */
const DEAD_OLLAMA = 'http://127.0.0.1:20159'

const card = (name: string) => h.page.locator('section:not(:has(section))').filter({ hasText: new RegExp(`^\\s*${name}`) })

/** The model the provider was sent in the last chat request. */
const lastModel = (): string | undefined => model.requests.at(-1)?.model

/** Asks the app for a completion with no provider or model named, as its AI features do. */
const ask = async (): Promise<void> => {
  await invoke(h.page, 'ai:complete', { messages: [{ role: 'user', content: 'Say OK.' }] })
}

/** Back to a fresh install's AI settings, then the page opened from scratch. */
async function fresh(): Promise<void> {
  for (const id of ['openai', 'anthropic', 'gemini', 'groq']) await invoke(h.page, 'settings:clearSecret', id)
  await invoke(h.page, 'settings:patch', {
    ai: {
      defaultProvider: '',
      defaultModel: '',
      assistantEnabled: true,
      providers: {
        openai: { baseUrl: `${model.url}/v1`, defaultModel: '' },
        ollama: { baseUrl: DEAD_OLLAMA, defaultModel: '' }
      }
    }
  })
  model.requests.length = 0
  await invoke(h.page, 'ai:providers', true)
  await openPage(h, 'version')
  await openPage(h, 'ai')
  await expect(button(h.page, 'Refresh')).toBeVisible()
}

/** Types a key into a provider's card and presses Save, as a person does. */
async function saveKey(name: string, key: string): Promise<void> {
  const field = card(name).locator('input[title="API key"]')
  await field.fill(key)
  await button(card(name), 'Save').click()
  await expect(card(name).getByText('Key saved')).toBeVisible()
}

test.beforeAll(async () => {
  model = await startFakeModel({ models: ['fake-small', 'fake-large'] })
  ollama = await startFakeOllama(['llama-a'])
  h = await launch({ env: NO_AI_KEYS })
  // Everything but this computer is refused: a click here can never reach a real provider.
  await stubFetch(h)
})

test.afterAll(async () => {
  await restoreFetch(h).catch(() => undefined)
  await h?.close()
  await model?.close()
  await ollama?.close()
})

test.beforeEach(async () => {
  await fresh()
})

/* ------------------------------------------------------------- defaults */

test.describe('Defaults', () => {
  test('with no provider connected the page says so and the Default model is locked', async () => {
    await expect(h.page.getByText('No AI provider connected')).toBeVisible()
    await expect(selectRow(h.page, 'Default model')).toBeDisabled()
    await expect(h.page.getByText('Choose a default provider first')).toBeVisible()
  })

  test('Default provider: choosing one saves it, badges its card, and the app uses it', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await expect(selectRow(h.page, 'Default provider').locator('option').first()).toHaveText('First connected')
    await expect(h.page.getByText('Using OpenAI')).toBeVisible()

    await selectRow(h.page, 'Default provider').selectOption({ label: 'OpenAI' })

    await expect.poll(() => setting<string>(h, 'ai.defaultProvider')).toBe('openai')
    await expect(card('OpenAI').getByText('Default', { exact: true })).toBeVisible()
    await expect(button(card('OpenAI'), 'Default provider')).toBeDisabled()
    await expect(h.page.getByText('Using OpenAI')).toHaveCount(0)
    await ask()
    expect(model.requests.length, 'the request went to the provider that was chosen').toBe(1)

    await selectRow(h.page, 'Default provider').selectOption({ label: 'First connected' })
    await expect.poll(() => setting<string>(h, 'ai.defaultProvider')).toBe('')
    await expect(card('OpenAI').getByText('Default', { exact: true })).toHaveCount(0)
  })

  test('Default provider: AutoSermon Cloud is listed first among the cards and can be chosen', async () => {
    const cards = h.page.locator('section:not(:has(section))')
    await expect(cards.filter({ hasText: /^\s*AutoSermon Cloud/ })).toHaveCount(1)
    await selectRow(h.page, 'Default provider').selectOption({ label: 'AutoSermon Cloud' })
    await expect.poll(() => setting<string>(h, 'ai.defaultProvider')).toBe('cloud')
    await expect(card('AutoSermon Cloud').getByText('Default', { exact: true })).toBeVisible()
  })

  test('Default model: it is locked until the chosen provider is connected, then it is the model every request is sent', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await selectRow(h.page, 'Default provider').selectOption({ label: 'First connected' })
    await expect(selectRow(h.page, 'Default model'), 'with "First connected" there is no one provider to give a model to').toBeDisabled()

    await selectRow(h.page, 'Default provider').selectOption({ label: 'OpenAI' })
    await expect(selectRow(h.page, 'Default model')).toBeEnabled()
    await expect(selectRow(h.page, 'Default model').locator('option')).toHaveText([
      'Provider default (recommended)',
      'fake-large',
      'fake-small'
    ])

    await selectRow(h.page, 'Default model').selectOption('fake-small')

    await expect.poll(() => setting<string>(h, 'ai.defaultModel')).toBe('fake-small')
    await ask()
    expect(lastModel(), 'the request carries the model that was chosen').toBe('fake-small')

    await selectRow(h.page, 'Default model').selectOption({ label: 'Provider default (recommended)' })
    await expect.poll(() => setting<string>(h, 'ai.defaultModel')).toBe('')
    await ask()
    expect(lastModel(), 'back to the provider’s own, the first it lists').toBe('fake-large')
  })

  test('Default model: for a provider that is chosen but not connected it is locked, empty, and says why', async () => {
    await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'groq', defaultModel: 'leftover-model' } })
    await openPage(h, 'version')
    await openPage(h, 'ai')

    await expect(selectRow(h.page, 'Default model')).toBeDisabled()
    await expect(selectRow(h.page, 'Default model')).toHaveValue('')
    await expect(h.page.getByText('Groq is not connected')).toBeVisible()
  })

  test('Default model: changing the provider forgets the model, which belonged to the old one', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await selectRow(h.page, 'Default provider').selectOption({ label: 'OpenAI' })
    await selectRow(h.page, 'Default model').selectOption('fake-large')
    await expect.poll(() => setting<string>(h, 'ai.defaultModel')).toBe('fake-large')

    await selectRow(h.page, 'Default provider').selectOption({ label: 'First connected' })

    await expect.poll(() => setting<string>(h, 'ai.defaultModel')).toBe('')
  })

  test('AI assistant: the switch turns the assistant off, and asking it then points at this page', async () => {
    await flip(h.page, 'AI assistant')
    await expect.poll(() => setting<boolean>(h, 'ai.assistantEnabled')).toBe(false)
    const refused = await invoke<{ text: string }>(h.page, 'ai:assistant', 'hello', {}, 'conv-off')
    expect(refused.text).toContain('turned off')

    await flip(h.page, 'AI assistant')
    await expect.poll(() => setting<boolean>(h, 'ai.assistantEnabled')).toBe(true)
  })

  test('Refresh asks every provider again, past what was remembered', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await expect(card('OpenAI').locator('select[title="Model"]')).toContainText('fake-small')
    const before = model.modelListCalls
    model.models = ['fake-small', 'fake-large', 'fake-new']

    await button(h.page, 'Refresh').click()

    await expect.poll(() => model.modelListCalls, 'Refresh went back to the provider').toBeGreaterThan(before)
    await expect(card('OpenAI').locator('select[title="Model"]')).toContainText('fake-new')
    model.models = ['fake-small', 'fake-large']
  })
})

/* ---------------------------------------------------------------- cards */

test.describe('Provider cards', () => {
  test('API key: Save keeps the key, shows Key saved, and the card reads Configured; Enter saves too', async () => {
    await expect(button(card('OpenAI'), 'Save'), 'nothing to save yet').toBeDisabled()
    await card('OpenAI').locator('input[title="API key"]').fill('   ')
    await expect(button(card('OpenAI'), 'Save'), 'spaces are not a key').toBeDisabled()

    await saveKey('OpenAI', 'sk-spec-not-a-real-key')

    await expect.poll(() => setting<boolean>(h, 'ai.providers.openai.hasKey')).toBe(true)
    await expect(toast(h.page, 'API key saved.').first()).toBeVisible()
    await expect(card('OpenAI').getByText('Configured')).toBeVisible()
    await expect(card('OpenAI').locator('input[title="API key"]'), 'the key is never shown again').toHaveCount(0)

    const field = card('Groq').locator('input[title="API key"]')
    await field.fill('gsk_spec_not_a_real_key')
    await field.press('Enter')
    await expect.poll(() => setting<boolean>(h, 'ai.providers.groq.hasKey')).toBe(true)
  })

  test('API key: Clear forgets the key, and a Connected result from before does not outlive it', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await button(card('OpenAI'), 'Test').click()
    await expect(card('OpenAI').getByText('Connected', { exact: true })).toBeVisible()

    await button(card('OpenAI'), 'Clear').click()

    await expect.poll(() => setting<boolean>(h, 'ai.providers.openai.hasKey')).toBe(false)
    await expect(toast(h.page, 'API key removed.').first()).toBeVisible()
    await expect(card('OpenAI').getByText('Not configured')).toBeVisible()
    await expect(card('OpenAI').getByText('Connected', { exact: true }), 'the old test result is gone with the key').toHaveCount(0)
    await expect(card('OpenAI').locator('input[title="API key"]')).toBeVisible()
  })

  test('Test: a working provider says Connected with its time and models, and the screen toasts once', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    // The test before pressed Test too: its toast goes first, so the one counted is this press's.
    await expect(toast(h.page, 'OpenAI connected. 2 models available.')).toHaveCount(0)
    await button(card('OpenAI'), 'Test').click()

    await expect(card('OpenAI').getByText('Connected', { exact: true })).toBeVisible()
    await expect(card('OpenAI')).toContainText(/Responded in \d+ ms · 2 models/)
    await expect(toast(h.page, 'OpenAI connected. 2 models available.')).toHaveCount(1)
    await expect(toast(h.page, /is reachable/), 'the page does not repeat what main said').toHaveCount(0)
  })

  test('Test: a provider that is not set up says Failed with the reason', async () => {
    await button(card('Groq'), 'Test').click()

    await expect(card('Groq').getByText('Failed', { exact: true })).toBeVisible()
    await expect(card('Groq').locator('xpath=.//span[contains(@style,"fg-subtle")]').first()).not.toHaveText('')
  })

  test('Test: AutoSermon Cloud asks its provider when signed in, and Sign in goes to Account when not', async () => {
    await setAccount(h, { signedIn: false, active: false, plan: 'free', email: null })
    await button(card('AutoSermon Cloud'), 'Sign in').click()
    expect(await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { settingsPage: string } } }).__STORE__.getState().settingsPage)).toBe('account')

    await setAccount(h, { signedIn: true, active: true, plan: 'standard', email: 'media@church.org' })
    await spyIpc(h, ['ai:testProvider'])
    await openPage(h, 'version')
    await openPage(h, 'ai')
    await button(card('AutoSermon Cloud'), 'Test').click()
    await expect.poll(async () => (await ipcCalls(h, 'ai:testProvider')).length).toBe(1)
    expect((await ipcCalls(h, 'ai:testProvider'))[0]).toEqual(['cloud'])
    await expect(card('AutoSermon Cloud').getByText('Failed', { exact: true }), 'the gateway is refused in this run').toBeVisible()
  })

  test('Model: the provider’s own choice is the model it is sent', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await selectRow(h.page, 'Default provider').selectOption({ label: 'OpenAI' })

    await card('OpenAI').locator('select[title="Model"]').selectOption('fake-small')

    await expect.poll(() => setting<string>(h, 'ai.providers.openai.defaultModel')).toBe('fake-small')
    await ask()
    expect(lastModel()).toBe('fake-small')
  })

  test('Model and Default model: whichever was chosen last is the model in force', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await selectRow(h.page, 'Default provider').selectOption({ label: 'OpenAI' })
    await card('OpenAI').locator('select[title="Model"]').selectOption('fake-small')

    await selectRow(h.page, 'Default model').selectOption('fake-large')
    await expect(card('OpenAI').locator('select[title="Model"]'), 'the card shows the model in force').toHaveValue('fake-large')
    await ask()
    expect(lastModel()).toBe('fake-large')

    await card('OpenAI').locator('select[title="Model"]').selectOption('fake-small')
    await expect.poll(() => setting<string>(h, 'ai.defaultModel'), 'the later choice does not lose to the earlier').toBe('')
    await expect(selectRow(h.page, 'Default model')).toHaveValue('')
    await ask()
    expect(lastModel()).toBe('fake-small')
  })

  test('Make default: it makes the provider the default and the provider’s own model applies', async () => {
    await saveKey('OpenAI', 'sk-spec-not-a-real-key')
    await card('OpenAI').locator('select[title="Model"]').selectOption('fake-small')
    await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'groq', defaultModel: 'pinned-elsewhere' } })
    await openPage(h, 'version')
    await openPage(h, 'ai')

    await button(card('OpenAI'), 'Make default').click()

    await expect.poll(() => setting<string>(h, 'ai.defaultProvider')).toBe('openai')
    expect(await setting<string>(h, 'ai.defaultModel'), 'no model is pinned behind the operator’s back').toBe('')
    await expect(toast(h.page, 'OpenAI is now the default provider.').first()).toBeVisible()
    await expect(button(card('OpenAI'), 'Default provider')).toBeDisabled()
    await ask()
    expect(lastModel(), 'the card’s Model is the one in force').toBe('fake-small')
  })

  test('Retry: a provider whose models did not load can be asked again', async () => {
    ollama.models = []
    await invoke(h.page, 'settings:patch', { ai: { providers: { ollama: { baseUrl: ollama.url } } } })
    await openPage(h, 'version')
    await openPage(h, 'ai')
    await expect(card('Ollama').getByText('Could not load Ollama models')).toBeVisible()

    ollama.models = ['llama-a', 'llama-b']
    await button(card('Ollama'), /Retry/).click()

    await expect(card('Ollama').locator('select[title="Model"]')).toContainText('llama-b')
    await expect(card('Ollama').getByText('Could not load Ollama models')).toHaveCount(0)
    ollama.models = ['llama-a']
  })

  test('Get a key and Download Ollama open the provider’s page in the browser', async () => {
    await recordShell(h)
    const links: Array<[string, string, RegExp]> = [
      ['OpenAI', 'Get a key', /platform\.openai\.com/],
      ['Anthropic', 'Get a key', /platform\.claude\.com/],
      ['Gemini', 'Get a key', /aistudio\.google\.com/],
      ['Groq', 'Get a key', /console\.groq\.com/],
      ['Ollama', 'Download Ollama', /ollama\.com\/download/]
    ]
    for (const [name, label, url] of links) {
      await button(card(name), label).click()
      await expect.poll(async () => (await shellCalls(h)).external.at(-1) ?? '', `${name}: ${label}`).toMatch(url)
    }
    expect((await shellCalls(h)).external).toHaveLength(links.length)
  })

  test('Ollama Base URL: pointing it somewhere else looks there at once, not five minutes later', async () => {
    ollama.models = ['llama-a']
    const other = await startFakeOllama(['llama-b', 'llama-c'])
    try {
      await invoke(h.page, 'settings:patch', { ai: { providers: { ollama: { baseUrl: ollama.url } } } })
      await openPage(h, 'version')
      await openPage(h, 'ai')
      await expect(card('Ollama').locator('select[title="Model"]')).toContainText('llama-a')

      const url = card('Ollama').locator('input[title="Base URL"]')
      await url.fill(other.url)
      await url.press('Enter')

      await expect.poll(() => setting<string>(h, 'ai.providers.ollama.baseUrl')).toBe(other.url)
      await expect(card('Ollama').locator('select[title="Model"]')).toContainText('llama-c')
      await expect(card('Ollama').locator('select[title="Model"]')).not.toContainText('llama-a')

      await url.fill(DEAD_OLLAMA)
      await url.press('Enter')
      await expect(card('Ollama').getByText('Not configured')).toBeVisible()
      await expect(card('Ollama').locator('select[title="Model"]'), 'no server, no model list').toHaveCount(0)
    } finally {
      await other.close()
    }
  })

  test('Ollama Base URL: a result from the old address is dropped', async () => {
    await invoke(h.page, 'settings:patch', { ai: { providers: { ollama: { baseUrl: ollama.url } } } })
    await openPage(h, 'version')
    await openPage(h, 'ai')
    await button(card('Ollama'), 'Test').click()
    await expect(card('Ollama').getByText('Connected', { exact: true })).toBeVisible()

    const url = card('Ollama').locator('input[title="Base URL"]')
    await url.fill(DEAD_OLLAMA)
    await url.press('Enter')

    await expect(card('Ollama').getByText('Connected', { exact: true })).toHaveCount(0)
  })
})
