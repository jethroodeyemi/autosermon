/**
 * Messages: a line put up over everything else for a while.
 *
 * The top layer: above the props, under the timer, gone in a blackout. A
 * message's fill-ins are typed before it is shown and its timer and clock stay
 * current on the screens; one set to go after N seconds goes by itself, and
 * nothing else the app does takes one down. Run against real output windows,
 * two placeholders, because what matters is what they paint.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Message, MessageTheme, Output, ProgramState } from '../../src/shared/types'

let h: Harness
let userData = ''
let A: Output
let B: Output
const switchedOff: string[] = []

const P = '95'

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upIds = async (): Promise<string[]> => ((await program()).messages ?? []).map((m) => m.id)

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

const messagesOn = (win: Page): Promise<string[]> =>
  win.evaluate(() =>
    Array.from(document.querySelectorAll('[data-program-message]:not([data-leaving])')).map(
      (el) => el.getAttribute('data-program-message') ?? ''
    )
  )

/** A message in the Top banner, which does not scroll, so its words read plainly. */
const banner = (over: Partial<Message>): Message => ({
  id: `${P}-msg`,
  name: `${P} Message`,
  text: `${P} words`,
  themeId: 'msgtheme-top-banner',
  dismiss: 'manual',
  values: {},
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over
})

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-95-'))
  h = await launch({ userData })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  A = await invoke<Output>(h.page, 'program:addOutput', `${P} A`, null, { windowed: true })
  B = await invoke<Output>(h.page, 'program:addOutput', `${P} B`, null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(A.id)
  await awaitWindow(B.id)
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Messages' }).click()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
  }
  await h?.close()
})

test('a new profile opens with sample messages and message themes', async () => {
  const snap = await invoke<{ messages: Message[]; messageThemes: MessageTheme[] }>(h.page, 'library:snapshot')
  expect(snap.messageThemes.map((t) => t.name)).toEqual(['Bottom ticker', 'Top banner', 'Corner notice', 'Alert'])
  expect(snap.messages.map((m) => m.id)).toEqual(['msg-announcement', 'msg-nursery', 'msg-starting'])
  await expect(h.page.locator('[data-rail-pane] [data-message-row]')).toHaveCount(3)
})

test('a click in the pane shows a message above the props, and a second click takes it down', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  const row = h.page.locator('[data-message-row="msg-announcement"]')
  await row.click()
  await expect.poll(upIds).toEqual(['msg-announcement'])
  await expect(row).toHaveAttribute('data-message-live', 'true')
  await expect.poll(() => messagesOn(win), { timeout: 10_000 }).toEqual(['msg-announcement'])
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain("There are no children's classes today")

  const order = await win.evaluate(() => {
    const prop = document.querySelector('[data-program-prop]')
    const msg = document.querySelector('[data-program-message]')
    if (!prop || !msg) return 'missing'
    return prop.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING ? 'prop < message' : 'message < prop'
  })
  expect(order).toBe('prop < message')

  await row.click()
  await expect.poll(upIds).toEqual([])
  await expect.poll(() => messagesOn(win), { timeout: 10_000 }).toEqual([])
  await invoke(h.page, 'program:clear')
})

test('several messages stack, and a blackout hides them without taking them down', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'messages:save', banner({}))
  await invoke(h.page, 'program:showMessage', 'msg-announcement')
  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await expect.poll(() => messagesOn(win), { timeout: 10_000 }).toEqual(['msg-announcement', `${P}-msg`])

  await invoke(h.page, 'program:blackout', true)
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain(`${P} words`)
  await expect(h.page.locator(`[data-message-row="${P}-msg"]`)).toHaveAttribute('data-message-held', 'true')
  expect(await upIds()).toEqual(['msg-announcement', `${P}-msg`])
  await invoke(h.page, 'program:blackout', false)
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain(`${P} words`)
  await invoke(h.page, 'program:clear')
})

test('fill-ins are typed before showing, and remembered', async () => {
  const win = await awaitWindow(A.id)
  // Open the nursery call below the list and type the child's name.
  await h.page.locator('[data-message-row="msg-nursery"] button[aria-label^="Edit"]').click()
  const detail = h.page.locator('[data-message-detail="msg-nursery"]')
  await expect(detail).toBeVisible()
  await detail.locator('input[aria-label="Child"]').fill('Sam')
  await detail.getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Sam, please come to the nursery')

  // The value stays with the message for next time.
  await expect
    .poll(async () => (await invoke<{ messages: Message[] }>(h.page, 'library:snapshot')).messages.find((m) => m.id === 'msg-nursery')?.values.Child)
    .toBe('Sam')

  // A new value, shown again while it is up, updates it where it stands.
  await detail.locator('input[aria-label="Child"]').fill('Ada')
  await detail.getByRole('button', { name: 'Update', exact: true }).click()
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Ada')
  await invoke(h.page, 'program:clear')
  await expect.poll(upIds).toEqual([])

  // Typed into the open message, then its row clicked: it goes up with what was typed, not what was kept.
  await detail.locator('input[aria-label="Child"]').fill('Ben')
  await h.page.locator('[data-message-row="msg-nursery"]').click()
  await expect.poll(upIds).toEqual(['msg-nursery'])
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Ben')
  await invoke(h.page, 'program:clear')
})

test('the Timer fill-in counts down on the screens', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:showMessage', 'msg-starting')
  const token = (): Promise<string> =>
    win.evaluate(() => (document.querySelector('[data-program-message] [data-token="timer"]') as HTMLElement | null)?.innerText ?? '')
  await expect.poll(token, { timeout: 10_000 }).toBe('5:00')
  expect(await painted(win)).toContain('The service begins in 5:00')

  await invoke(h.page, 'timer:start')
  await expect.poll(token, { timeout: 10_000 }).not.toBe('5:00')
  expect(await token()).toMatch(/^4:5\d$/)

  // The Timer screen's "Hide from display" takes the {Timer} fill-in off
  // every screen too, the way it already takes the corner timer off.
  await invoke(h.page, 'timer:hide', true)
  await expect
    .poll(async () => win.evaluate(() => document.querySelector('[data-program-message] [data-token="timer"]') === null))
    .toBe(true)
  await invoke(h.page, 'timer:hide', false)
  await expect.poll(token, { timeout: 10_000 }).toMatch(/^4:5\d$/)

  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:clear')
})

test('a message set to go after N seconds goes by itself', async () => {
  const win = await awaitWindow(A.id)
  await invoke(h.page, 'messages:save', banner({ id: `${P}-brief`, name: `${P} Brief`, text: `${P} BRIEF`, dismiss: 2 }))
  await invoke(h.page, 'program:showMessage', `${P}-brief`)
  const shown = (await program()).messages.find((m) => m.id === `${P}-brief`)!
  expect(shown.until! - shown.at).toBe(2000)
  await expect.poll(() => painted(win), { timeout: 10_000 }).toContain(`${P} BRIEF`)
  await expect.poll(upIds, { timeout: 8000 }).toEqual([])
  await expect.poll(() => painted(win), { timeout: 10_000 }).not.toContain(`${P} BRIEF`)
})

test('nothing else the app does takes a message down', async () => {
  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await invoke(h.page, 'program:show', { type: 'message', text: `${P} SLIDE` }, { holdMs: 400, rank: 'verse' })
  await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  await invoke(h.page, 'program:clearSlide')
  await invoke(h.page, 'program:clearProps')
  expect(await upIds()).toEqual([`${P}-msg`])
  await invoke(h.page, 'program:clear')
})

test('Clear takes messages down; so do the Messages button and Shift+E', async () => {
  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:clear')
  expect(await upIds()).toEqual([])
  expect((await program()).props).toEqual([])

  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await goTo(h.page, 'service')
  await h.page.locator('[role="toolbar"][aria-label="Clear"] button[data-layer="messages"]').first().click()
  await expect.poll(upIds).toEqual([])
  expect((await program()).props.map((p) => p.id), 'Clear messages took the props too').toEqual(['prop-corner-text'])

  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await h.page.keyboard.press('Shift+E')
  await expect.poll(upIds).toEqual([])
  await invoke(h.page, 'program:clear')
})

test('a screen with Messages off in its Layers shows none', async () => {
  const winA = await awaitWindow(A.id)
  const winB = await awaitWindow(B.id)
  await invoke(h.page, 'program:updateOutput', B.id, { layers: { messages: false } })
  await invoke(h.page, 'program:showMessage', `${P}-msg`)
  await expect.poll(() => messagesOn(winA), { timeout: 10_000 }).toEqual([`${P}-msg`])
  await winB.waitForTimeout(800)
  expect(await messagesOn(winB)).toEqual([])
  expect(await painted(winB)).not.toContain(`${P} words`)
  await invoke(h.page, 'program:updateOutput', B.id, { layers: { messages: true } })
  await expect.poll(() => messagesOn(winB), { timeout: 10_000 }).toEqual([`${P}-msg`])
  await invoke(h.page, 'program:clear')
})

test('messages and message themes are in a backup and survive a restart', async () => {
  const backup = await invoke<{ path: string | null }>(h.page, 'doc:backup')
  await invoke(h.page, 'messages:delete', `${P}-msg`)
  await invoke(h.page, 'doc:restore', backup.path)
  let snap = await invoke<{ messages: Message[]; messageThemes: MessageTheme[] }>(h.page, 'library:snapshot')
  expect(snap.messages.some((m) => m.id === `${P}-msg`), 'the restore left the message out').toBe(true)

  await invoke(h.page, 'program:setLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })
  snap = await invoke<{ messages: Message[]; messageThemes: MessageTheme[] }>(h.page, 'library:snapshot')
  // Ben was typed last and went up from the row, which keeps it as Show does.
  expect(snap.messages.find((m) => m.id === 'msg-nursery')?.values.Child, 'the typed value was forgotten').toBe('Ben')
  expect(snap.messages.some((m) => m.id === `${P}-msg`)).toBe(true)
  expect(snap.messageThemes.map((t) => t.id)).toEqual([
    'msgtheme-bottom-ticker',
    'msgtheme-top-banner',
    'msgtheme-corner-notice',
    'msgtheme-alert'
  ])
})
