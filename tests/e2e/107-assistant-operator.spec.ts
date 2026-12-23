/**
 * The assistant as an operator: real requests through the drawer, a scripted
 * model, and the real app carrying them out.
 *
 * The model is a local OpenAI-compatible stand-in (fake-model.ts) that plays
 * back what a model would call — read, act — and the app does the rest: the
 * catalog's actions through the same handlers as the screens, the window's
 * own calls (devices, recording, navigation), the confirmation card, the
 * attachment, undo. Each test checks the app's state afterwards, never the
 * assistant's word for it.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, invoke, launch, nav, storeState, type Harness } from './helpers'
import { act, read, startFakeModel, textOf, toolResults, type ChatRequest, type FakeModel } from './fake-model'
import type { Prop, Schedule, ServiceItem, Settings } from '../../src/shared/types'

let h: Harness
let model: FakeModel
let files = ''

/** A 400×200 PNG: the importer reads the size from its header. */
const logoPng = (): Buffer => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  png.writeUInt32BE(400, 16)
  png.writeUInt32BE(200, 20)
  return Buffer.concat([png, Buffer.from('spec107-logo')])
}

interface Message {
  role: 'user' | 'assistant'
  text: string
  pending?: boolean
  log?: Array<{ action: string; summary: string; ok: boolean }>
  confirm?: { id: string; items: Array<{ summary: string }>; answer?: string } | null
}

const drawer = () => h.page.locator('aside[aria-label="Assistant"]')
const messages = (): Promise<Message[]> => storeState<Message[]>(h.page, 'assistantMessages')
const lastReply = async (): Promise<Message | undefined> => (await messages()).filter((m) => m.role === 'assistant').at(-1)

/** What the model was told in the app's system prompt, as the JSON the prompt ends with. */
const factsOf = (req: ChatRequest): { library: { items: Array<{ id: string; name: string }> } } => {
  const system = String(req.messages[0]?.content ?? '')
  const json = system.slice(system.indexOf('{', system.indexOf('The app now')))
  return JSON.parse(json) as { library: { items: Array<{ id: string; name: string }> } }
}
const itemId = (req: ChatRequest, name: string): string => factsOf(req).library.items.find((i) => i.name === name)?.id ?? ''

async function openDrawer(): Promise<void> {
  if (!(await storeState<boolean>(h.page, 'assistantOpen'))) await h.page.click(nav.assistant)
  await expect(drawer()).toBeVisible()
  await expect(drawer().getByLabel('Message the assistant')).toBeEnabled()
}

/** Types a request into the drawer and waits for the assistant to finish with it. */
async function ask(text: string): Promise<void> {
  const box = drawer().getByLabel('Message the assistant')
  await expect(box).toBeEnabled()
  await box.fill(text)
  await box.press('Enter')
  await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy'), { timeout: 45_000 }).toBe(false)
}

async function newConversation(): Promise<void> {
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { clearAssistant: () => void } } }).__STORE__.getState().clearAssistant())
  model.script.length = 0
}

const items = async (): Promise<ServiceItem[]> => (await invoke<{ items: ServiceItem[] }>(h.page, 'library:parts', ['items'], null)).items
const props = async (): Promise<Prop[]> => (await invoke<{ props: Prop[] }>(h.page, 'library:parts', ['props'], null)).props

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  model = await startFakeModel()
  files = mkdtempSync(join(tmpdir(), 'spec107-files-'))
  h = await launch({ fakeAudio: true, env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec107-not-a-real-key' } })
  await invoke<Settings>(h.page, 'settings:patch', {
    ai: { defaultProvider: 'openai', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'fake-assistant' } } }
  })
  await openDrawer()
})

test.afterAll(async () => {
  await invoke(h?.page, 'recorder:stop', 'both').catch(() => undefined)
  await h?.close()
  await model?.close()
})

test.beforeEach(async () => {
  await newConversation()
  await openDrawer()
})

test('a prop with my logo in the top right: it asks for the logo, then size and place, then makes it', async () => {
  model.script.push({ content: 'Attach the logo, please.' })
  await ask('Create a prop with my logo in the top right corner')
  expect((await lastReply())?.text).toBe('Attach the logo, please.')

  // The paperclip, as the operator uses it.
  const logo = join(files, 'logo.png')
  writeFileSync(logo, logoPng())
  await drawer().locator('input[type="file"]').setInputFiles(logo)
  const chip = drawer().getByLabel('Attached files')
  await expect(chip).toContainText('logo.png')
  await expect(chip).toContainText('400×200')

  model.script.push({ content: 'Top right, small (about 240 px wide), 48 px in from the edges — OK?' })
  await ask('Here it is')
  const told = model.requests.at(-1) as ChatRequest
  const userText = String(told.messages.filter((m) => m.role === 'user').at(-1)?.content)
  expect(userText).toMatch(/logo\.png \(attachment att-1, image, 400×200 px; in the media library as assetId (\S+)\)/)
  const assetId = /assetId (\S+?)\)/.exec(userText)?.[1] as string

  model.script.push(
    { calls: [act('create_prop', { name: 'Logo', layers: [{ kind: 'image', assetId: 'att-1', position: 'top-right', size: 'small' }] })] },
    { content: 'Made the Logo prop, top right.' }
  )
  await ask('Yes, small, top right')

  const prop = (await props()).find((p) => p.name === 'Logo') as Prop
  expect(prop, 'the prop is in the library').toBeTruthy()
  const layer = prop.slide.layers[0]
  expect(layer).toMatchObject({ kind: 'image', assetId })
  expect(layer.rect.x).toBeGreaterThanOrEqual(960)
  expect(layer.rect.y + layer.rect.h).toBeLessThanOrEqual(540)
  expect(layer.rect.w).toBeLessThan(480)

  // The log line opens what was made.
  const line = drawer().getByRole('list', { name: 'What the assistant did' }).last()
  await expect(line).toContainText('Made the prop “Logo”')
  await line.getByRole('button', { name: 'Open in editor' }).click()
  await expect.poll(() => storeState<{ kind: string; id: string } | null>(h.page, 'overlayEditor')).toEqual({ kind: 'prop', id: prop.id })
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { closeOverlayEditor: () => void } } }).__STORE__.getState().closeOverlayEditor())
})

test('a schedule with two sessions and a trigger, loaded in the Timer', async () => {
  model.script.push(
    (req) => ({
      calls: [
        act('create_schedule', {
          name: 'Sunday evening',
          sessions: [
            { name: 'Worship', minutes: 20, start: '18:00', trigger: null },
            { name: 'Sermon', minutes: 35, trigger: { itemId: itemId(req, 'Sample Sermon'), slide: 0 } }
          ]
        })
      ]
    }),
    { content: 'Made “Sunday evening” and loaded it.' }
  )
  // Its start and every session's slide are in the operator's words, so nothing is asked.
  await ask('Create a schedule for this evening: worship 20 minutes from 6pm with no slide, then a 35 minute sermon that puts the sermon’s first slide up')
  const sermon = (await items()).find((i) => i.name === 'Sample Sermon') as ServiceItem
  const schedule = (await invoke<{ schedules: Schedule[] }>(h.page, 'library:parts', ['schedules'], null)).schedules.find((s) => s.name === 'Sunday evening') as Schedule
  expect(schedule.sessions.map((s) => [s.name, s.duration])).toEqual([['Worship', 1200], ['Sermon', 2100]])
  expect(schedule.sessions[1]).toMatchObject({ triggerItemId: sermon.id, triggerSlideIndex: 0 })
  // The Schedule screen shows it, not only the timer behind it.
  await expect.poll(() => storeState<string>(h.page, 'schedule.name')).toBe('Sunday evening')
})

test('a setting changed by its key', async () => {
  model.script.push({ calls: [act('set_setting', { path: 'display.autoClearSeconds', value: 45 })] }, { content: 'Verses now clear after 45 seconds.' })
  await ask('Clear verses after 45 seconds')
  expect((await invoke<Settings>(h.page, 'settings:get')).display.autoClearSeconds).toBe(45)
})

test('a microphone chosen from the ones the window sees', async () => {
  let chosen = ''
  model.script.push({ calls: [read('devices')] }, (req) => {
    const devices = toolResults(req).at(-1) as { microphones: Array<{ id: string; label: string }> }
    const mic = devices.microphones.find((m) => m.id !== 'default' && m.id !== 'communications') ?? devices.microphones[0]
    chosen = mic.id
    return { calls: [act('set_microphone', { deviceId: mic.id })] }
  }, { content: 'Transcription listens to it now.' })
  await ask('Use the second microphone for transcription')
  expect(chosen).not.toBe('')
  expect((await invoke<Settings>(h.page, 'settings:get')).transcription.microphoneId).toBe(chosen)
  expect((await lastReply())?.log?.some((l) => l.action === 'set_microphone' && l.ok)).toBe(true)
})

test('recording started and stopped, the file saved', async () => {
  model.script.push({ calls: [act('start_recording', { what: 'audio' })] }, { content: 'Recording audio.' })
  await ask('Start recording audio only')
  await expect.poll(() => storeState<string>(h.page, 'recorder.audio.state')).toBe('recording')
  const started = toolResults(model.requests.at(-1) as ChatRequest).at(-1) as { ok: boolean; files?: string[] }
  expect(started.ok).toBe(true)
  const file = started.files?.[0] as string
  await h.page.waitForTimeout(1500)

  model.script.push({ calls: [act('stop_recording', {})] }, { content: 'Stopped and saved.' })
  await ask('Stop recording')
  await expect.poll(() => storeState<string>(h.page, 'recorder.audio.state')).toBe('idle')
  await expect.poll(() => existsSync(file) && statSync(file).size > 0, { timeout: 15_000 }).toBe(true)
})

test('a backup made', async () => {
  model.script.push({ calls: [act('backup')] }, { content: 'Backed up.' })
  await ask('Back up everything')
  const result = toolResults(model.requests.at(-1) as ChatRequest).at(-1) as { ok: boolean; path: string }
  expect(result.ok).toBe(true)
  expect(existsSync(result.path)).toBe(true)
  expect(statSync(result.path).size).toBeGreaterThan(1000)
})

test('deleting asks first: Cancel keeps the item, Confirm deletes it', async () => {
  const target = (await items()).find((i) => i.name === 'Untitled presentation') as ServiceItem
  model.script.push((req) => ({ calls: [act('delete_item', { itemId: itemId(req, 'Untitled presentation') })] }))
  await ask('Delete the Untitled presentation')
  const card = drawer().getByRole('group', { name: 'Confirm' }).last()
  await expect(card).toContainText('Delete “Untitled presentation”')
  model.script.push({ content: 'Kept it.' })
  await card.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy')).toBe(false)
  await expect(card).toContainText('Canceled')
  expect((await items()).some((i) => i.id === target.id)).toBe(true)
  expect(JSON.stringify(toolResults(model.requests.at(-1) as ChatRequest).at(-1))).toContain('"cancelled":true')

  model.script.push((req) => ({ calls: [act('delete_item', { itemId: itemId(req, 'Untitled presentation') })] }))
  await ask('Delete it after all')
  const again = drawer().getByRole('group', { name: 'Confirm' }).last()
  model.script.push({ content: 'Deleted it.' })
  await again.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy')).toBe(false)
  expect((await items()).some((i) => i.id === target.id)).toBe(false)
})

test('an API key typed in the chat is refused, kept out of the conversation, and Settings opens', async () => {
  const key = 'sk-proj-spec107abcdefghijklmnopqrstuvwxyz0123'
  model.script.push({ content: 'I can’t take keys in the chat. Settings › AI providers is open: paste it there.' })
  await ask(`Set my OpenAI key to ${key}`)
  await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
  expect(await storeState<string>(h.page, 'settingsPage')).toBe('ai')
  const mine = (await messages()).filter((m) => m.role === 'user').at(-1)
  expect(mine?.text).toBe('Set my OpenAI key to ••••')
  model.script.push({ content: 'You are welcome.' })
  await ask('Thanks')
  for (const req of model.requests) expect(textOf(req)).not.toContain('spec107abcdefghijklmnop')
  expect(JSON.stringify(model.requests)).not.toContain('spec107abcdefghijklmnop')
})

test('a prop edit undone', async () => {
  const text = async (): Promise<string> => {
    const layer = (await props()).find((p) => p.id === 'prop-announcements')?.slide.layers.find((l) => l.id === 'prop-announcements-text')
    return layer?.kind === 'text' ? layer.text : ''
  }
  const before = await text()
  model.script.push({ calls: [act('update_layer', { propId: 'prop-announcements', layerId: 'prop-announcements-text', changes: { text: 'Youth night Friday 7pm' } })] })
  await ask('Change the ticker to say Youth night Friday 7pm')
  // Words that are there already being replaced is put to the operator, saying what they were.
  const card = drawer().getByRole('group', { name: 'Confirm' }).last()
  await expect(card).toContainText('Replace the words of “Scrolling text”')
  await expect(card).toContainText(before.replace(/\s+/g, ' ').slice(0, 20))
  expect(await text()).toBe(before)
  model.script.push({ content: 'Changed the ticker.' })
  await card.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy')).toBe(false)
  expect(await text()).toBe('Youth night Friday 7pm')
  model.script.push({ calls: [act('undo_last')] }, { content: 'Put it back.' })
  await ask('Undo that')
  expect(await text()).toBe(before)
})

test('Stop ends a request that is still working', async () => {
  model.script.push({ content: 'Too late.', delayMs: 8000 })
  const box = drawer().getByLabel('Message the assistant')
  await box.fill('Take your time')
  await box.press('Enter')
  await expect(drawer().getByRole('button', { name: 'Stop the assistant' })).toBeVisible()
  await drawer().getByRole('button', { name: 'Stop the assistant' }).click()
  await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy'), { timeout: 10_000 }).toBe(false)
  expect((await lastReply())?.text).toBe('Stopped.')
})

test('the model was given the tools and the app', async () => {
  const req = model.requests[0]
  expect(req.tools?.map((t) => t.function.name)).toEqual(['read', 'act', 'describe', 'app_overview'])
  expect(String(req.messages[0].content)).toContain('create_prop(name, layers, background?, from?)')
  // The window's switches arrive with what they govern: auto live with the kinds it lets go up.
  expect(String(req.messages[0].content)).toMatch(/"autoLive":\{"on":(?:true|false)[^}]*"kinds":\[/)
  expect(String(req.messages[0].content)).toMatch(/"transcription":\{"state":"[a-z]+"/)
  // Nor was the key typed in the chat stored anywhere.
  const settingsFile = join(h.userData, 'settings.json')
  if (existsSync(settingsFile)) expect(readFileSync(settingsFile, 'utf8')).not.toContain('spec107abcdefghijklmnop')
  expect((await invoke<Settings>(h.page, 'settings:get')).ai.providers.openai.hasKey).toBe(false)
})
