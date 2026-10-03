/**
 * The LAN API and the app's services, driven the way a phone, a script and the
 * operator reach them.
 *
 * One real AutoSermon on its own profile and a fixed port (20190). Everything
 * here goes over HTTP or the desk's own IPC; nothing is called inside the
 * process, so a wrong answer is a wrong answer a church would see.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { ProgramState, ServerStatus } from '../../src/shared/types'

const PORT = 20_190
const TOKEN = '132-api-token'
const P = '132'

let h: Harness
let base = ''

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const liveSlideId = async (): Promise<string | null> => {
  const content = (await program()).content
  return content?.type === 'slide' ? content.slide.id : null
}

interface Reply {
  status: number
  body: Record<string, unknown>
  headers: Headers
}

/** One call to /api/v1 with the token, unless `auth` says otherwise. */
async function api(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'OPTIONS',
  path: string,
  payload?: unknown,
  headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }
): Promise<Reply> {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body, headers: res.headers }
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'settings:patch', { network: { port: PORT, api: { enabled: true, token: TOKEN } } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the server did not start').toBe(true)
  base = `http://127.0.0.1:${status.port}`
  await invoke(h.page, 'program:setLive', true)

  const now = Date.now()
  // A song played in an order of its own: c, a, b, a. The desk numbers a as 0 and 1 is b.
  await invoke(h.page, 'library:saveItem', {
    id: `${P}-song`,
    kind: 'song',
    name: `${P} Song`,
    color: '#8b9cf5',
    tags: [],
    slides: [textSlide(`${P} A`), textSlide(`${P} B`), textSlide(`${P} C`)].map((s, i) => ({
      ...s,
      id: `${P}-s${i}`
    })),
    arrangement: [`${P}-s2`, `${P}-s0`, `${P}-s1`, `${P}-s0`],
    createdAt: now,
    updatedAt: now
  })
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

test('Next and Previous follow the song order when the desk put the slide up by its own number', async () => {
  const slide = (id: string, text: string) => ({ ...textSlide(text), id })
  // As the desk sends it: slide A is the first of the item, so index 0.
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: `${P}-song`,
    slideIndex: 0,
    slide: slide(`${P}-s0`, `${P} A`)
  })
  await expect.poll(liveSlideId).toBe(`${P}-s0`)

  // The song plays c, a, b, a. After the first a comes b — not a again.
  expect((await api('POST', '/output/next')).status).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s1`)

  expect((await api('POST', '/output/previous')).status).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s0`)
  expect((await api('POST', '/output/previous')).status).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s2`)

  const first = await api('POST', '/output/previous')
  expect(first.status, 'nothing comes before the first slide of the order').toBe(409)
  expect(String(first.body.error)).toContain('first slide')
  await invoke(h.page, 'program:clear')
})
