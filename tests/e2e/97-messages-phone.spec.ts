/**
 * Messages from outside the booth: the control API and the phone page.
 *
 * A script with the API token lists the library's messages and puts one up,
 * down, or all of them down. The phone page at /messages is ProPresenter's
 * web notifications done our way: the nursery or the welcome desk opens it
 * with the remote PIN, sees only the messages the operator marked "Phone
 * page", types the child's name and presses Show. Run against a real output
 * window, because what matters is what the room reads.
 */
import { expect, test, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Message, Output, ProgramState } from '../../src/shared/types'
import type { ServerStatus } from '../../src/shared/ipc'

let h: Harness
let browser: Browser
let A: Output
const switchedOff: string[] = []

const P = '97'
const PORT = 19_897
const TOKEN = 'spec-97-token'
const PIN = '2468'
const base = `http://127.0.0.1:${PORT}`

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upIds = async (): Promise<string[]> => ((await program()).messages ?? []).map((m) => m.id)
const library = async (): Promise<Message[]> =>
  (await invoke<{ messages: Message[] }>(h.page, 'library:snapshot')).messages

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(150)
  }
  throw new Error(`the window for ${id} never opened`)
}

const painted = (win: Page): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))

type Answer = { status: number; json: any }

const api = async (method: 'GET' | 'POST', path: string, body?: unknown, token: string | null = TOKEN): Promise<Answer> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return { status: res.status, json: await res.json() }
}

/** Opens a page in a browser of its own and records every request it makes, so a leak outside the building is visible. */
async function open(path: string): Promise<{ page: Page; external: string[] }> {
  const page = await browser.newPage()
  const external: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url)
  })
  await page.goto(base + path)
  await page.waitForTimeout(400)
  return { page, external }
}

/**
 * The phone page the way a phone opens it: the remote PIN the first time,
 * then straight in on the session it keeps, as the nursery's phone would.
 */
let phone: BrowserContext | null = null
async function openPhone(viewport?: { width: number; height: number }): Promise<{ page: Page; external: string[] }> {
  phone ??= await browser.newContext()
  const page = await phone.newPage()
  if (viewport) await page.setViewportSize(viewport)
  const external: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url)
  })
  await page.goto(base + '/messages')
  if ((await page.locator('form.pinbox').count()) > 0) {
    await page.fill('input[name="pin"]', PIN)
    await page.locator('button[type="submit"]').click()
  }
  await expect(page.locator('#list'), 'the remote PIN did not open the messages page').toBeVisible({ timeout: 10_000 })
  await expect(page.locator('#live'), 'the page never followed the output').toHaveClass(/\bon\b/, { timeout: 10_000 })
  return { page, external }
}

const cards = (page: Page): Promise<string[]> =>
  page.locator('[data-message]').evaluateAll((els) => els.map((el) => el.getAttribute('data-message') ?? ''))

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: mkdtempSync(join(tmpdir(), 'autosermon-e2e-97-')) })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  A = await invoke<Output>(h.page, 'program:addOutput', `${P} A`, null, { windowed: true })
  await invoke(h.page, 'settings:patch', {
    network: { port: PORT, remote: { pin: PIN }, api: { enabled: true, token: TOKEN } },
    account: { deviceName: 'Booth Mac' }
  })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(A.id)
  browser = await chromium.launch()
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } }).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

test('the API lists the messages, and shows, hides and clears them, with the token', async () => {
  const win = await awaitWindow(A.id)

  let res = await api('GET', '/messages')
  expect(res.status).toBe(200)
  expect(res.json.messages).toEqual([
    { id: 'msg-announcement', name: 'Announcement', text: "There are no children's classes today", fields: [], up: false },
    { id: 'msg-nursery', name: 'Nursery call', text: 'Parent of {Child}, please come to the nursery', fields: ['Child'], up: false },
    { id: 'msg-starting', name: 'Starting soon', text: 'The service begins in {Timer}', fields: [], up: false }
  ])
  expect((await api('GET', '/messages', undefined, null)).status, 'no token, no list').toBe(401)
  expect((await api('POST', '/messages/show', { id: 'msg-announcement' }, 'a-guess')).status).toBe(401)

  // A fill-in is never put up empty.
  res = await api('POST', '/messages/show', { id: 'msg-nursery', values: { Child: ' ' } })
  expect(res.status).toBe(400)
  expect(await upIds()).toEqual([])

  res = await api('POST', '/messages/show', { id: 'msg-nursery', values: { Child: 'Sam' } })
  expect(res.status).toBe(200)
  await expect.poll(async () => (await program()).messages.find((m) => m.id === 'msg-nursery')?.values).toEqual({ Child: 'Sam' })
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Sam, please come to the nursery')
  res = await api('GET', '/messages')
  expect(res.json.messages.find((m: { id: string }) => m.id === 'msg-nursery').up).toBe(true)
  // Kept for next time, as a value typed on the desk is.
  expect((await library()).find((m) => m.id === 'msg-nursery')?.values).toEqual({ Child: 'Sam' })

  expect((await api('POST', '/messages/hide', { id: 'msg-nursery' })).status).toBe(200)
  await expect.poll(upIds).toEqual([])
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain('Parent of Sam')
  expect((await api('POST', '/messages/show', { id: 'no-such-message' })).status).toBe(404)

  // Clear messages takes every message down and leaves the props.
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await api('POST', '/messages/show', { id: 'msg-announcement' })
  await api('POST', '/messages/show', { id: 'msg-starting' })
  await expect.poll(upIds).toEqual(['msg-announcement', 'msg-starting'])
  expect((await api('POST', '/output/clear-messages')).status).toBe(200)
  await expect.poll(upIds).toEqual([])
  expect((await program()).props.map((p) => p.id), 'Clear messages took the props too').toEqual(['prop-corner-text'])
  await invoke(h.page, 'program:clear')
})

test('Phone page in the message detail puts a message on the phone page', async () => {
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Messages' }).click()
  await h.page.locator('[data-message-row="msg-nursery"] button[aria-expanded]').first().click()
  const detail = h.page.locator('[data-message-detail="msg-nursery"]')
  const toggle = detail.getByRole('switch', { name: 'Phone page' })
  await expect(toggle, 'off until someone turns it on').toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await library()).find((m) => m.id === 'msg-nursery')?.phonePage).toBe(true)
  expect((await library()).filter((m) => m.phonePage).map((m) => m.id)).toEqual(['msg-nursery'])
})

test('the start page links the phone page, which asks for the remote PIN first', async () => {
  const index = await open('/')
  expect(index.external).toEqual([])
  await expect(index.page.locator('a.card[href="/messages"]')).toContainText('Messages')
  await index.page.locator('a.card[href="/messages"]').click()
  await index.page.waitForURL('**/messages')
  const page = index.page

  await expect(page.locator('form.pinbox')).toBeVisible()
  await expect(page.locator('form.pinbox')).toHaveAttribute('action', '/messages/pin')
  expect(await page.content(), 'the PIN page must not carry a session').not.toContain('x-autosermon-remote')

  await page.fill('input[name="pin"]', '0000')
  await page.locator('button[type="submit"]').click()
  await expect(page.locator('.err'), 'a wrong PIN must say so').toBeVisible({ timeout: 10_000 })
  expect(await page.locator('#list').count(), 'a wrong PIN must not open the page').toBe(0)

  await page.fill('input[name="pin"]', PIN)
  await page.locator('button[type="submit"]').click()
  await expect(page.locator('#list'), 'the right PIN did not open the page').toBeVisible({ timeout: 10_000 })
  await page.close()
})

test('the phone page lists only the messages marked for it', async () => {
  const { page, external } = await openPhone()
  expect(external, 'the phone page must not reach outside the building').toEqual([])
  await expect.poll(() => cards(page)).toEqual(['msg-nursery'])
  const card = page.locator('[data-message="msg-nursery"]')
  await expect(card).toContainText('Nursery call')
  await expect(card.locator('input[data-field]'), 'one field, for the one fill-in').toHaveCount(1)

  // Marked on the desk while the page is open: it arrives when the phone wakes.
  const announcement = (await library()).find((m) => m.id === 'msg-announcement')!
  await invoke(h.page, 'messages:save', { ...announcement, phonePage: true })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => cards(page), { timeout: 10_000 }).toEqual(['msg-announcement', 'msg-nursery'])
  await expect(
    page.locator('[data-message="msg-announcement"] input[data-field]'),
    'a message with no fill-ins asks for nothing'
  ).toHaveCount(0)

  await invoke(h.page, 'messages:save', { ...announcement, phonePage: false })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => cards(page), { timeout: 10_000 }).toEqual(['msg-nursery'])
  await page.close()
})

test('filling in Child and Show puts the message up with the name; Hide takes it down', async () => {
  const win = await awaitWindow(A.id)
  const { page } = await openPhone()
  const card = page.locator('[data-message="msg-nursery"]')
  const field = card.locator('input[data-field="Child"]')

  // Nothing typed: it says what to do, and nothing goes up.
  await card.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(card.locator('.e')).toHaveText('Fill in Child')
  expect(await upIds()).toEqual([])

  await field.fill('Noah')
  await expect(card.locator('.pv'), 'the preview reads as the screens will').toHaveText('Parent of Noah, please come to the nursery')
  await card.getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(async () => (await program()).messages.map((m) => [m.id, m.values.Child])).toEqual([['msg-nursery', 'Noah']])
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Noah, please come to the nursery')
  await expect(card).toHaveAttribute('data-up', 'true', { timeout: 10_000 })
  // The nursery call goes by itself after 30 seconds, and the phone says how long is left.
  await expect(card.locator('.st')).toHaveText(/^On screen · \d+s$/)
  await expect(card.getByRole('button', { name: 'Update', exact: true })).toBeVisible()

  await card.getByRole('button', { name: 'Hide', exact: true }).click()
  await expect.poll(upIds).toEqual([])
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain('Parent of Noah')
  await expect(card).toHaveAttribute('data-up', 'false', { timeout: 10_000 })
  await expect(card.getByRole('button', { name: 'Hide', exact: true })).toBeDisabled()

  // Put up on the desk, it shows as up on the phone, and the phone can take it down.
  await invoke(h.page, 'program:showMessage', 'msg-nursery', { Child: 'Ada' })
  await expect(card).toHaveAttribute('data-up', 'true', { timeout: 10_000 })
  await card.getByRole('button', { name: 'Hide', exact: true }).click()
  await expect.poll(upIds).toEqual([])

  // The phone's session reaches only the messages marked for it, and cannot clear them all.
  const session = /var TOKEN="([^"]+)"/.exec(await page.content())?.[1] ?? ''
  expect(session).not.toBe('')
  const asPhone = (path: string, body: unknown): Promise<Response> =>
    fetch(`${base}/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-autosermon-remote': session },
      body: JSON.stringify(body)
    })
  expect((await asPhone('/messages/show', { id: 'msg-starting' })).status).toBe(403)
  await invoke(h.page, 'program:showMessage', 'msg-starting')
  expect((await asPhone('/output/clear-messages', {})).status).toBe(401)
  expect(await upIds()).toEqual(['msg-starting'])
  await invoke(h.page, 'program:clear')
  await page.close()
})

test('the phone page is dark, legible and never scrolls sideways on a phone', async () => {
  await invoke(h.page, 'messages:save', {
    id: `${P}-long`,
    name: 'A message with a name far longer than any phone is wide, to make sure it wraps',
    text: 'Would the parent or guardian of {Guardian of the child} please come to Supercalifragilisticexpialidocious room',
    themeId: 'msgtheme-top-banner',
    dismiss: 'manual',
    values: {},
    phonePage: true,
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  const { page } = await openPhone({ width: 390, height: 844 })
  await expect.poll(() => cards(page)).toContain(`${P}-long`)
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(bg, '/messages lost its background').toBe('rgb(5, 5, 5)')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, '/messages scrolls sideways on a 390px phone').toBeLessThanOrEqual(0)
  await page.close()
  await invoke(h.page, 'messages:delete', `${P}-long`)
})

test('with no remote PIN the phone page stays locked and says where to set one', async () => {
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '' } } })
  try {
    const { page } = await open('/messages')
    await expect(page.locator('body')).toContainText('Set a remote PIN in Settings → Network on Booth Mac.')
    expect(await page.locator('form.pinbox').count(), 'nothing to unlock with').toBe(0)
    await page.close()

    const index = await open('/')
    expect(await index.page.locator('a.card[href="/messages"]').count(), 'no link to a locked page').toBe(0)
    await expect(index.page.locator('.card.off').filter({ hasText: 'Messages' })).toContainText('Set a remote PIN')
    await index.page.close()
  } finally {
    await invoke(h.page, 'settings:patch', { network: { remote: { pin: PIN } } })
  }
})
