/**
 * The assistant drawer's own controls, one at a time, the way an operator
 * reaches them: the composer (Shift+Enter, Send, the starter chips), the
 * header (new conversation, the ⋯ menu, close), the paperclip and a file
 * dropped on the drawer, the drag handle, and the banner that stands in for
 * the composer when the assistant cannot answer (turned off, no provider,
 * Cloud out of credits or lapsed).
 *
 * Requests go to a scripted model (fake-model.ts); what a control did is read
 * back from the store, the settings file, the clipboard or what the main
 * process was asked to open, never from the assistant's own words. Billing
 * links are caught where Electron would hand them to the browser.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, nav, storeState, type Harness } from './helpers'
import { drive, type Drive } from './assistant-drive'
import { startFakeModel, textOf, type FakeModel } from './fake-model'
import { PLANS, emptyUsage, type AccountState, type PlanId } from '../../src/shared/entitlements'
import type { MediaAsset, ServiceItem, Settings } from '../../src/shared/types'

/** A 1×1 PNG with a tag after it, so every file has its own bytes. */
const png = (tag: string): Buffer =>
  Buffer.concat([
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
    Buffer.from(`spec119-drawer-${tag}`)
  ])

interface Message {
  role: 'user' | 'assistant'
  text: string
  pending?: boolean
}
interface Attached {
  id: string
  name: string
  error?: string
}

const DEFAULT_WIDTH = 380
const MIN_WIDTH = 320
const MAX_WIDTH = 720
const CHIPS = ['Make a prop with our logo', 'Create a schedule for Sunday', 'Start a 5-minute countdown']

/* ------------------------------------------------------------ the composer */

test.describe('the drawer with an assistant behind it', () => {
  test.describe.configure({ mode: 'serial' })

  let h: Harness
  let model: FakeModel
  let files = ''

  const drawer = (): Locator => h.page.locator('aside[aria-label="Assistant"]')
  const box = (): Locator => drawer().getByLabel('Message the assistant')
  const sendButton = (): Locator => drawer().getByRole('button', { name: 'Send', exact: true })
  const newButton = (): Locator => drawer().getByRole('button', { name: 'New conversation', exact: true })
  const moreButton = (): Locator => drawer().getByRole('button', { name: 'More assistant actions' })
  const closeButton = (): Locator => drawer().getByRole('button', { name: 'Close assistant' })
  const paperclip = (): Locator => drawer().getByRole('button', { name: 'Attach files' })
  const chipsOf = (): Locator => drawer().getByRole('button').filter({ hasText: /^(Make a prop|Create a schedule|Start a 5-minute)/ })
  const messages = (): Promise<Message[]> => storeState<Message[]>(h.page, 'assistantMessages')
  const attached = (): Promise<Attached[]> => storeState<Attached[]>(h.page, 'assistantAttachments')
  const busy = (): Promise<boolean> => storeState<boolean>(h.page, 'assistantBusy')
  const idle = (): Promise<void> => expect.poll(busy, { timeout: 45_000 }).toBe(false)
  const toast = (text: string): Locator => h.page.getByRole('status').filter({ hasText: text })

  const openDrawer = async (): Promise<void> => {
    if (!(await storeState<boolean>(h.page, 'assistantOpen'))) await h.page.click(nav.assistant)
    await expect(drawer()).toBeVisible()
    await expect(box()).toBeEnabled({ timeout: 30_000 })
  }

  const widthOf = async (): Promise<number> => Math.round((await drawer().boundingBox())!.width)
  const savedWidth = async (): Promise<number | undefined> => (await invoke<Settings>(h.page, 'settings:get')).panels?.assistant?.[0]

  test.beforeAll(async () => {
    model = await startFakeModel()
    files = mkdtempSync(join(tmpdir(), 'spec119-drawer-'))
    writeFileSync(join(files, 'first.png'), png('first'))
    writeFileSync(join(files, 'second.png'), png('second'))
    writeFileSync(join(files, 'notes.txt'), 'Welcome and announcements, then the offering.')
    h = await launch({ env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec119-not-a-real-key' } })
    await invoke<Settings>(h.page, 'settings:patch', {
      ai: { defaultProvider: 'openai', defaultModel: 'fake-assistant', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1` } } }
    })
  })

  test.afterAll(async () => {
    await h?.close()
    await model?.close()
  })

  test.beforeEach(async () => {
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { clearAssistant: () => void } } }).__STORE__.getState().clearAssistant())
    model.script.length = 0
    model.requests.length = 0
    await goTo(h.page, 'service')
    await openDrawer()
  })

  /* ------------------------------------------------------------ typing */

  test('Shift+Enter starts a new line and sends nothing; Enter then sends both lines', async () => {
    await box().fill('First line')
    await box().press('Shift+Enter')
    await box().pressSequentially('Second line')
    await expect(box()).toHaveValue('First line\nSecond line')
    expect(await messages(), 'Shift+Enter sent the message').toHaveLength(0)
    expect(model.requests).toHaveLength(0)

    model.script.push({ content: 'Both lines read.' })
    await box().press('Enter')
    await idle()
    const sent = await messages()
    expect(sent[0]).toMatchObject({ role: 'user', text: 'First line\nSecond line' })
    expect(sent[1]).toMatchObject({ role: 'assistant', text: 'Both lines read.' })
    expect(textOf(model.requests[0])).toContain('First line\nSecond line')
    await expect(box()).toHaveValue('')
  })

  test('Enter on a box with nothing in it sends nothing', async () => {
    await box().press('Enter')
    await box().fill('   ')
    await box().press('Enter')
    await h.page.waitForTimeout(300)
    expect(await messages()).toHaveLength(0)
    expect(model.requests).toHaveLength(0)
  })

  test('Send is off for a blank box, and pressing it sends the words and empties the box', async () => {
    await expect(sendButton()).toBeDisabled()
    await box().fill('   ')
    await expect(sendButton()).toBeDisabled()
    await box().fill('Hello there')
    await expect(sendButton()).toBeEnabled()

    model.script.push({ content: 'Hello back.' })
    await sendButton().click()
    await idle()
    const sent = await messages()
    expect(sent[0]).toMatchObject({ role: 'user', text: 'Hello there' })
    expect(sent[1]).toMatchObject({ role: 'assistant', text: 'Hello back.' })
    expect(textOf(model.requests[0])).toContain('Hello there')
    await expect(box()).toHaveValue('')
    await expect(sendButton()).toBeDisabled()
    await expect(drawer().getByText('Hello back.')).toBeVisible()
  })

  test('while it works Send becomes Stop and the composer waits', async () => {
    model.script.push({ content: 'Slow answer.', delayMs: 2500 })
    await box().fill('Take your time')
    await box().press('Enter')
    await expect(drawer().getByRole('button', { name: 'Stop the assistant' })).toBeVisible()
    await expect(sendButton()).toHaveCount(0)
    await expect(box()).toBeDisabled()
    await expect(newButton(), 'new conversation must wait for the answer').toBeDisabled()
    await idle()
    await expect(sendButton()).toBeVisible()
  })

  /* ------------------------------------------------------------ the chips */

  test('three starter chips are offered on an empty conversation', async () => {
    await expect(chipsOf()).toHaveCount(3)
    for (const chip of CHIPS) await expect(drawer().getByRole('button', { name: chip, exact: true })).toBeEnabled()
  })

  for (const chip of CHIPS) {
    test(`the "${chip}" chip sends its words as the request and the chips go`, async () => {
      model.script.push({ content: 'On it.' })
      await drawer().getByRole('button', { name: chip, exact: true }).click()
      await idle()
      const sent = await messages()
      expect(sent[0]).toMatchObject({ role: 'user', text: chip })
      expect(textOf(model.requests[0])).toContain(chip)
      await expect(chipsOf()).toHaveCount(0)
    })
  }

  /* ----------------------------------------------------------- the header */

  test('＋ New conversation clears the thread, the attachments and brings the chips back', async () => {
    await expect(newButton(), 'nothing to clear yet').toBeDisabled()
    model.script.push({ content: 'Noted.' })
    await box().fill('Remember this')
    await box().press('Enter')
    await idle()
    await drawer().locator('input[type="file"]').setInputFiles(join(files, 'notes.txt'))
    await expect.poll(async () => (await attached()).length).toBe(1)
    const before = await storeState<string>(h.page, 'assistantConversationId')

    await expect(newButton()).toBeEnabled()
    await newButton().click()
    expect(await messages()).toHaveLength(0)
    expect(await attached()).toHaveLength(0)
    expect(await storeState<string>(h.page, 'assistantConversationId'), 'the new conversation reused the old id').not.toBe(before)
    await expect(chipsOf()).toHaveCount(3)
    await expect(drawer().getByText('Noted.')).toHaveCount(0)
    await expect(newButton()).toBeDisabled()
  })

  test('⋯ Copy transcript puts the conversation on the clipboard and says so', async () => {
    const clipboardBefore = await h.app.evaluate(({ clipboard }) => clipboard.readText())
    try {
      await moreButton().click()
      await expect(h.page.getByRole('menuitem', { name: 'Copy transcript' }), 'nothing to copy yet').toBeDisabled()
      await expect(h.page.getByRole('menuitem', { name: 'New conversation' })).toBeDisabled()
      await h.page.keyboard.press('Escape')
      await expect(h.page.getByRole('menuitem', { name: 'Copy transcript' })).toHaveCount(0)

      model.script.push({ content: 'Hi.' })
      await box().fill('Say hi')
      await box().press('Enter')
      await idle()

      await moreButton().click()
      await h.page.getByRole('menuitem', { name: 'Copy transcript' }).click()
      await expect.poll(() => invoke<string>(h.page, 'system:clipboardRead')).toBe('You: Say hi\n\nAssistant: Hi.')
      await expect(toast('Transcript copied').last()).toBeVisible()
      // Copying changes nothing about the conversation.
      expect(await messages()).toHaveLength(2)
    } finally {
      await h.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboardBefore)
    }
  })

  test('⋯ New conversation clears the thread', async () => {
    model.script.push({ content: 'Fine.' })
    await box().fill('A question')
    await box().press('Enter')
    await idle()
    expect(await messages()).toHaveLength(2)

    await moreButton().click()
    await h.page.getByRole('menuitem', { name: 'New conversation' }).click()
    expect(await messages()).toHaveLength(0)
    await expect(chipsOf()).toHaveCount(3)
    await expect(drawer()).toBeVisible()
  })

  test('⋯ AI providers… closes the drawer and opens Settings → AI', async () => {
    await moreButton().click()
    await h.page.getByRole('menuitem', { name: 'AI providers…' }).click()
    await expect(drawer()).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'assistantOpen')).toBe(false)
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('ai')
  })

  test('× closes the drawer and keeps the conversation for when it is opened again', async () => {
    model.script.push({ content: 'Kept.' })
    await box().fill('Keep this')
    await box().press('Enter')
    await idle()

    await closeButton().click()
    await expect(drawer()).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'assistantOpen')).toBe(false)

    await h.page.click(nav.assistant)
    await expect(drawer()).toBeVisible()
    await expect(drawer().getByText('Keep this')).toBeVisible()
    await expect(drawer().getByText('Kept.')).toBeVisible()
  })

  /* ------------------------------------------------------- attachments */

  test('the paperclip opens the file chooser, and what it picks is listed above the box', async () => {
    const [chooser] = await Promise.all([h.page.waitForEvent('filechooser'), paperclip().click()])
    expect(chooser.isMultiple(), 'the chooser must take several files').toBe(true)
    await chooser.setFiles([join(files, 'first.png'), join(files, 'notes.txt')])
    const list = drawer().getByLabel('Attached files')
    await expect(list).toContainText('first.png')
    await expect(list).toContainText('notes.txt')
    expect((await attached()).map((a) => a.name).sort()).toEqual(['first.png', 'notes.txt'])
  })

  test('× on a chip takes that file off and leaves the other', async () => {
    await drawer().locator('input[type="file"]').setInputFiles([join(files, 'first.png'), join(files, 'second.png')])
    await expect.poll(async () => (await attached()).length).toBe(2)
    await drawer().getByRole('button', { name: 'Remove first.png' }).click()
    await expect.poll(async () => (await attached()).map((a) => a.name)).toEqual(['second.png'])
    await expect(drawer().getByLabel('Attached files')).not.toContainText('first.png')
    await drawer().getByRole('button', { name: 'Remove second.png' }).click()
    expect(await attached()).toHaveLength(0)
    await expect(drawer().getByLabel('Attached files')).toHaveCount(0)
  })

  test('a file dropped on the drawer is attached; the drop zone shows while it is over', async () => {
    // A File with a place on disk, as the operating system hands one over: the one the file input just read.
    await drawer().locator('input[type="file"]').evaluate((el) => {
      el.addEventListener('change', () => {
        ;(window as unknown as { __DROPPED__: File[] }).__DROPPED__ = Array.from((el as HTMLInputElement).files ?? [])
      })
    })
    await drawer().locator('input[type="file"]').setInputFiles(join(files, 'second.png'))
    await expect.poll(async () => (await attached()).length).toBe(1)
    await drawer().getByRole('button', { name: 'Remove second.png' }).click()
    expect(await attached()).toHaveLength(0)

    const fire = (kind: 'dragenter' | 'dragleave' | 'drop'): Promise<void> =>
      drawer().evaluate((el, type) => {
        const data = new DataTransfer()
        for (const f of (window as unknown as { __DROPPED__: File[] }).__DROPPED__) data.items.add(f)
        el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }))
      }, kind)

    await fire('dragenter')
    await expect(drawer().getByText('Drop to attach')).toBeVisible()
    await fire('dragleave')
    await expect(drawer().getByText('Drop to attach')).toHaveCount(0)
    expect(await attached(), 'leaving without dropping attached something').toHaveLength(0)

    await fire('dragenter')
    await fire('drop')
    await expect(drawer().getByText('Drop to attach')).toHaveCount(0)
    await expect.poll(async () => (await attached()).map((a) => a.name)).toEqual(['second.png'])
    await expect(drawer().getByLabel('Attached files')).toContainText('second.png')
  })

  test('a dropped file that is not saved on this computer is refused with a note', async () => {
    await drawer().evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['made in the page'], 'in-memory.txt', { type: 'text/plain' }))
      el.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    await expect(toast('Only files saved on this computer can be attached.').last()).toBeVisible()
    expect(await attached()).toHaveLength(0)
  })

  /* --------------------------------------------------------- the handle */

  test.describe('the drag handle', () => {
    const handle = (): Locator => drawer().getByRole('separator', { name: 'Resize the assistant drawer' })

    test.beforeEach(async () => {
      await handle().focus()
      await handle().press('Home')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH)
    })

    test('dragging it left widens the drawer to where the pointer is, and the width is kept', async () => {
      const at = (await handle().boundingBox())!
      const wide = await h.page.evaluate(() => window.innerWidth)
      const y = at.y + 200
      await h.page.mouse.move(at.x + at.width / 2, y)
      await h.page.mouse.down()
      await h.page.mouse.move(wide - 520, y, { steps: 8 })
      await h.page.mouse.up()
      await expect.poll(widthOf).toBe(520)
      await expect.poll(savedWidth).toBe(520)
    })

    test('it will not go narrower than 320 or wider than 720', async () => {
      const at = (await handle().boundingBox())!
      const wide = await h.page.evaluate(() => window.innerWidth)
      const y = at.y + 200
      await h.page.mouse.move(at.x + at.width / 2, y)
      await h.page.mouse.down()
      await h.page.mouse.move(40, y, { steps: 8 })
      await h.page.mouse.up()
      await expect.poll(widthOf).toBe(MAX_WIDTH)
      await expect.poll(savedWidth).toBe(MAX_WIDTH)

      const again = (await handle().boundingBox())!
      await h.page.mouse.move(again.x + again.width / 2, y)
      await h.page.mouse.down()
      await h.page.mouse.move(wide - 100, y, { steps: 8 })
      await h.page.mouse.up()
      await expect.poll(widthOf).toBe(MIN_WIDTH)
      await expect.poll(savedWidth).toBe(MIN_WIDTH)
    })

    test('double-click puts it back to the usual width', async () => {
      await handle().press('Shift+ArrowLeft')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH + 40)
      await handle().dblclick()
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH)
      await expect.poll(savedWidth).toBe(DEFAULT_WIDTH)
    })

    test('the arrow keys move it by 10 (40 with Shift), Home resets, and the ends hold', async () => {
      await handle().focus()
      await handle().press('ArrowLeft')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH + 10)
      await expect.poll(savedWidth).toBe(DEFAULT_WIDTH + 10)
      await handle().press('Shift+ArrowLeft')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH + 50)
      await handle().press('ArrowRight')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH + 40)
      await handle().press('Home')
      await expect.poll(widthOf).toBe(DEFAULT_WIDTH)
      for (let i = 0; i < 3; i += 1) await handle().press('Shift+ArrowRight')
      await expect.poll(widthOf).toBe(MIN_WIDTH)
      await expect.poll(savedWidth).toBe(MIN_WIDTH)
      for (let i = 0; i < 12; i += 1) await handle().press('Shift+ArrowLeft')
      await expect.poll(widthOf).toBe(MAX_WIDTH)
      await expect.poll(savedWidth).toBe(MAX_WIDTH)
      // A key it does not use leaves the width alone.
      await handle().press('ArrowUp')
      expect(await widthOf()).toBe(MAX_WIDTH)
    })
  })

  /* ------------------------------------------------------------- undo */

  test.describe('"Undo that" in the chat', () => {
    let d: Drive
    test.beforeAll(async () => {
      d = await drive(h, model)
    })

    const media = (): Promise<MediaAsset[]> => invoke<MediaAsset[]>(h.page, 'media:list')
    const items = async (): Promise<ServiceItem[]> => (await invoke<{ items: ServiceItem[] }>(h.page, 'library:parts', ['items'], null)).items
    const wordsOf = (item: ServiceItem): string => (item.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text

    test('a picture it put in the library is taken out again', async () => {
      const file = join(files, 'undo-me.png')
      writeFileSync(file, png('undo-me'))
      const before = (await media()).length
      await d.answerOpenDialog(file)
      const made = await d.exercise('import_media')
      const assetId = (made.result as unknown as { assets: Array<{ assetId: string }> }).assets[0].assetId
      expect((await media()).some((m) => m.id === assetId)).toBe(true)

      const undone = await d.exercise('undo_last')
      expect(String(undone.result.done)).toMatch(/^Undid: /)
      expect((await media()).some((m) => m.id === assetId), 'the picture is still in the library').toBe(false)
      expect((await media()).length).toBe(before)
    })

    test('words the operator typed afterwards are kept, and the chat says so', async () => {
      const item = (await items()).find((i) => i.slides[0]?.layers.some((l) => l.kind === 'text'))!
      const original = wordsOf(item)
      await d.exercise('update_slide', { itemId: item.id, slide: 0, text: 'Words from the assistant' }, { card: 'confirm' })
      expect(wordsOf((await items()).find((i) => i.id === item.id)!)).toBe('Words from the assistant')

      // By hand, afterwards.
      const typed = (await items()).find((i) => i.id === item.id)!
      ;(typed.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = 'Typed by the operator'
      await invoke(h.page, 'library:saveItem', typed)

      const undone = await d.exercise('undo_last')
      expect(String(undone.result.done)).toMatch(/^Nothing undone: kept your changes to /)
      expect(wordsOf((await items()).find((i) => i.id === item.id)!), 'the operator’s words were overwritten').toBe('Typed by the operator')

      // Put the sermon back as it was for whoever runs next.
      const restore = (await items()).find((i) => i.id === item.id)!
      ;(restore.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = original
      await invoke(h.page, 'library:saveItem', restore)
    })
  })
})

/* --------------------------------------------------------------- banners */

test.describe('the banner that stands in for the composer', () => {
  test.describe.configure({ mode: 'serial' })

  let h: Harness

  const drawer = (): Locator => h.page.locator('aside[aria-label="Assistant"]')
  const banner = (): Locator => drawer().getByRole('status')
  const box = (): Locator => drawer().getByLabel('Message the assistant')
  const opened = (): Promise<string[]> => h.app.evaluate(() => (globalThis as unknown as { __OPENED__: string[] }).__OPENED__.slice())

  const closeDrawer = async (): Promise<void> => {
    if (await storeState<boolean>(h.page, 'assistantOpen')) await drawer().getByRole('button', { name: 'Close assistant' }).click()
    await expect(drawer()).toHaveCount(0)
  }
  /** Opens the drawer afresh, which asks which providers are connected. */
  const reopen = async (): Promise<void> => {
    await closeDrawer()
    await h.page.click(nav.assistant)
    await expect(drawer()).toBeVisible()
  }
  const signInAs = async (plan: PlanId, over: Partial<AccountState> = {}, usage: Partial<AccountState['usage']> = {}): Promise<void> => {
    const next: AccountState = {
      signedIn: true,
      email: 'spec119+drawer@church.test',
      plan,
      active: true,
      usage: { ...emptyUsage(), since: new Date().toISOString(), ...usage },
      ...over
    }
    await h.page.evaluate((a) => {
      const store = (window as unknown as { __STORE__: { getState: () => { handleEvent: (e: unknown) => void } } }).__STORE__
      store.getState().handleEvent({ type: 'account:changed', account: a })
    }, next)
  }
  const cloudIs = (on: boolean): Promise<void> =>
    h.app.evaluate((_electron, value) => {
      ;(globalThis as unknown as { __CLOUD__: boolean }).__CLOUD__ = value
    }, on)

  test.beforeAll(async () => {
    h = await launch({ env: NO_AI_KEYS })
    await h.app.evaluate(({ ipcMain, shell }) => {
      const g = globalThis as unknown as { __OPENED__: string[]; __CLOUD__: boolean }
      g.__OPENED__ = []
      g.__CLOUD__ = false
      shell.openExternal = async (url: string): Promise<void> => {
        g.__OPENED__.push(url)
      }
      // Whether AutoSermon Cloud counts as connected is up to the test: the real answer needs a gateway.
      const registry = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
      const real = registry.get('autosermon:invoke')!
      registry.set('autosermon:invoke', async (event: unknown, key: unknown, ...args: unknown[]) => {
        const result = await real(event, key, ...args)
        if (key === 'ai:providers' && g.__CLOUD__) {
          return (result as Array<{ id: string; configured: boolean }>).map((p) => (p.id === 'cloud' ? { ...p, configured: true } : p))
        }
        return result
      })
    })
  })

  test.afterAll(async () => {
    await h?.close()
  })

  test.beforeEach(async () => {
    await cloudIs(false)
    await invoke(h.page, 'settings:patch', { ai: { assistantEnabled: true, defaultProvider: '' } })
    await goTo(h.page, 'service')
    await reopen()
  })

  test('with no provider the composer is closed and the banner offers Sign in and Set up AI provider', async () => {
    await expect(banner()).toContainText('The assistant needs an AI provider')
    await expect(box()).toBeDisabled()
    await expect(box()).toHaveAttribute('placeholder', 'Needs an AI provider')
    await expect(drawer().getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await expect(drawer().getByRole('button', { name: 'Attach files' })).toBeDisabled()
    // The starter chips cannot send either.
    for (const chip of CHIPS) await expect(drawer().getByRole('button', { name: chip, exact: true })).toBeDisabled()
  })

  test('Sign in closes the drawer and opens Settings → Account', async () => {
    await banner().getByRole('button', { name: 'Sign in' }).click()
    await expect(drawer()).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'assistantOpen')).toBe(false)
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('account')
  })

  test('Set up AI provider closes the drawer and opens Settings → AI', async () => {
    await banner().getByRole('button', { name: 'Set up AI provider' }).click()
    await expect(drawer()).toHaveCount(0)
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('ai')
  })

  test('a drop on the drawer is ignored while the assistant cannot answer', async () => {
    await drawer().evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }))
      el.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    await expect(drawer().getByText('Drop to attach')).toHaveCount(0)
  })

  test('Turn on switches the assistant back on and the "turned off" banner goes', async () => {
    await invoke(h.page, 'settings:patch', { ai: { assistantEnabled: false } })
    await expect(banner()).toContainText('The assistant is turned off')
    await expect(box()).toBeDisabled()
    expect(await storeState<boolean>(h.page, 'settings.ai.assistantEnabled')).toBe(false)

    await banner().getByRole('button', { name: 'Turn on' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'settings.ai.assistantEnabled')).toBe(true)
    expect((await invoke<Settings>(h.page, 'settings:get')).ai.assistantEnabled, 'the setting was not saved').toBe(true)
    await expect(banner()).not.toContainText('turned off')
  })

  /* ------------------------------------------------------ Cloud AI gates */

  test.describe('on AutoSermon Cloud', () => {
    test.beforeEach(async () => {
      await cloudIs(true)
      await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'cloud' } })
      await h.app.evaluate(() => {
        ;(globalThis as unknown as { __OPENED__: string[] }).__OPENED__.length = 0
      })
    })
    test.afterEach(async () => {
      await h.page.evaluate(() => {
        const store = (window as unknown as { __STORE__: { getState: () => { handleEvent: (e: unknown) => void } } }).__STORE__
        store.getState().handleEvent({
          type: 'account:changed',
          account: { signedIn: false, email: '', plan: 'free', active: false, usage: { credits: 0, minutes: 0, since: new Date(0).toISOString(), devices: 0 } }
        })
      })
    })

    test('with credits left there is no banner and the composer is open', async () => {
      await signInAs('standard', {}, { credits: 100 })
      await reopen()
      await expect(box()).toBeEnabled()
      await expect(banner()).toHaveCount(0)
    })

    test('out of credits on a plan with a step up: Upgrade to Pro opens the billing page', async () => {
      await signInAs('standard', {}, { credits: PLANS.standard.limits.aiCredits })
      await reopen()
      await expect(banner()).toContainText('AI credits are used up')
      await expect(box()).toBeDisabled()
      await expect(box()).toHaveAttribute('placeholder', 'No AI credits left')
      await banner().getByRole('button', { name: 'Upgrade to Pro' }).click()
      await expect.poll(opened).toEqual([expect.stringMatching(/\/workspace\/billing$/)])
      // Looking at billing leaves the drawer where it was.
      await expect(drawer()).toBeVisible()
    })

    test('out of credits at the top plan: AI providers is the way out, and it opens Settings → AI', async () => {
      await signInAs('pro', {}, { credits: PLANS.pro.limits.aiCredits })
      await reopen()
      await expect(banner()).toContainText('AI credits are used up')
      await expect(banner().getByRole('button', { name: /^Upgrade to/ })).toHaveCount(0)
      await banner().getByRole('button', { name: 'AI providers' }).click()
      await expect(drawer()).toHaveCount(0)
      expect(await storeState<string>(h.page, 'screen')).toBe('settings')
      expect(await storeState<string>(h.page, 'settingsPage')).toBe('ai')
      expect(await opened(), 'nothing should have opened in the browser').toEqual([])
    })

    test('a lapsed subscription: Update billing opens the billing page', async () => {
      await signInAs('standard', { active: false })
      await reopen()
      await expect(banner()).toContainText('subscription is inactive')
      await expect(box()).toBeDisabled()
      await expect(box()).toHaveAttribute('placeholder', 'Subscription inactive')
      await banner().getByRole('button', { name: 'Update billing' }).click()
      await expect.poll(opened).toEqual([expect.stringMatching(/\/workspace\/billing$/)])
    })
  })
})
