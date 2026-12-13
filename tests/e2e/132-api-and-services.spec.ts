/**
 * The LAN API and the app's services, driven the way a phone, a script and the
 * operator reach them.
 *
 * One real AutoSermon on its own profile and a fixed port (20190). Everything
 * here goes over HTTP or the desk's own IPC; nothing is called inside the
 * process, so a wrong answer is a wrong answer a church would see.
 */
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { networkInterfaces } from 'node:os'
import { expect, test } from '@playwright/test'
import { WebSocket } from 'ws'
import { invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot, ProgramState, Schedule, ServerStatus, TimerState } from '../../src/shared/types'

const PORT = 20_190
const TOKEN = '132-api-token'
const P = '132'

let h: Harness
let base = ''
let lan = ''

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const clock = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const liveSlideId = async (): Promise<string | null> => {
  const content = (await program()).content
  return content?.type === 'slide' ? content.slide.id : null
}

interface Reply {
  status: number
  body: Record<string, unknown>
  headers: Headers
}

/** One call to /api/v1 with the token, unless `headers` says otherwise. */
async function api(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'OPTIONS',
  path: string,
  payload?: unknown,
  headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` },
  /** Off for the test of the limit itself: a 429 is waited out and asked again, as its Retry-After says. */
  retry = true
): Promise<Reply> {
  let res: Response
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    })
    // The calls before this one may have spent the limit (20 a second, 40 at once) on a fast runner.
    if (res.status !== 429 || !retry || attempt >= 5) break
    await res.text()
    await new Promise((done) => setTimeout(done, 1000))
  }
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body, headers: res.headers }
}

interface Raw {
  status: number
  headers: IncomingHttpHeaders
  text: string
}

/** A request with every header chosen by the test: Host, Origin, cookies, a body of any shape. */
function raw(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: Buffer | string; host?: string } = {}
): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: options.host ?? '127.0.0.1', port: PORT, method, path, headers: options.headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

/** The answer to an upgrade request: 101 when the hub accepts the socket, else its refusal. */
function upgrade(path: string, headers: Record<string, string>, host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host,
      port: PORT,
      path,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': Buffer.from('132-key-01234567').toString('base64'),
        ...headers
      }
    })
    req.on('upgrade', (_res, socket) => {
      socket.destroy()
      resolve(101)
    })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

const cookieOf = (reply: Raw, name: string): string => {
  const set = ([] as string[]).concat(reply.headers['set-cookie'] ?? [])
  for (const line of set) {
    const found = new RegExp(`^${name}=([^;]+)`).exec(line)
    if (found) return found[1]
  }
  return ''
}

const form = (fields: Record<string, string>): { headers: Record<string, string>; body: string } => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString()
})

interface Part {
  name: string
  filename?: string
  type?: string
  data: Buffer | string
  /** Extra header lines for this part, to make its header block as long as a test wants. */
  extra?: string
}

function multipart(parts: Part[]): { body: Buffer; type: string } {
  const boundary = '----132boundary'
  const chunks: Buffer[] = []
  for (const part of parts) {
    const disposition = `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ''}`
    const head = `--${boundary}\r\n${disposition}\r\n${part.type ? `Content-Type: ${part.type}\r\n` : ''}${part.extra ?? ''}\r\n`
    chunks.push(Buffer.from(head), Buffer.isBuffer(part.data) ? part.data : Buffer.from(part.data), Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(chunks), type: `multipart/form-data; boundary=${boundary}` }
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

async function upload(cookie: string, parts: Part[]): Promise<Raw> {
  const { body, type } = multipart(parts)
  return raw('POST', '/media/upload', {
    headers: { 'content-type': type, 'content-length': String(body.length), ...(cookie ? { cookie: `as_media=${cookie}` } : {}) },
    body
  })
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'settings:patch', { network: { port: PORT, api: { enabled: true, token: TOKEN } } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the server did not start').toBe(true)
  base = `http://127.0.0.1:${status.port}`
  lan = status.addresses.map((a) => /(\d+\.\d+\.\d+\.\d+)/.exec(a)?.[1] ?? '').find((a) => a && !a.startsWith('127.')) ?? ''
  if (!lan) {
    for (const list of Object.values(networkInterfaces())) {
      for (const entry of list ?? []) if (entry.family === 'IPv4' && !entry.internal && !lan) lan = entry.address
    }
  }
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

  // And at the other end of the order.
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: `${P}-song`,
    slideIndex: 1,
    slide: slide(`${P}-s1`, `${P} B`)
  })
  expect((await api('POST', '/output/next')).status).toBe(200)
  await expect.poll(liveSlideId).toBe(`${P}-s0`)
  const last = await api('POST', '/output/next')
  expect(last.status).toBe(409)
  expect(String(last.body.error)).toContain('last slide')
  await invoke(h.page, 'program:clear')
})

test('Next and Previous roll from the end of an item into the one beside it in the playlist open on the desk', async () => {
  const now = Date.now()
  const song = (n: string) => ({
    id: `${P}-roll-${n}`,
    kind: 'song',
    name: `${P} Roll ${n}`,
    color: '#8b9cf5',
    tags: [],
    slides: [textSlide(`${P} line one of song ${n}`), textSlide(`${P} line two of song ${n}`)].map((s, i) => ({
      ...s,
      id: `${P}-roll-${n}${i}`
    })),
    arrangement: null,
    createdAt: now,
    updatedAt: now
  })
  const a = song('a')
  const b = song('b')
  await invoke(h.page, 'library:saveItem', a)
  await invoke(h.page, 'library:saveItem', b)
  const playlistId = `${P}-roll`
  // A heading between the two: Next passes over it, as on the desk.
  await invoke(h.page, 'library:savePlaylist', {
    id: playlistId,
    name: `${P} Roll`,
    itemIds: [a.id, `${P}-roll-heading`, b.id],
    separators: [{ id: `${P}-roll-heading`, name: 'Songs' }],
    createdAt: now,
    updatedAt: now
  })
  const held = (): Promise<boolean> =>
    h.page.evaluate(
      ([pid, ids]) => {
        const st = (window as unknown as { __STORE__: { getState: () => { playlists: Array<{ id: string }>; items: Array<{ id: string }> } } }).__STORE__.getState()
        return st.playlists.some((p) => p.id === pid) && ids.every((id) => st.items.some((i) => i.id === id))
      },
      [playlistId, [a.id, b.id]] as const
    )
  await expect.poll(held).toBe(true)
  // Opened on the desk, as a click on the playlist does.
  await h.page.evaluate(
    (pid) => (window as unknown as { __STORE__: { getState: () => { setActivePlaylist: (id: string) => void } } }).__STORE__.getState().setActivePlaylist(pid),
    playlistId
  )

  await invoke(h.page, 'program:show', { type: 'slide', itemId: a.id, slideIndex: 1, slide: a.slides[1] })
  await expect.poll(liveSlideId).toBe(`${P}-roll-a1`)
  const next = await api('POST', '/output/next')
  expect(next.status).toBe(200)
  expect(next.body).toMatchObject({ itemId: b.id, slideIndex: 0 })
  await expect.poll(liveSlideId).toBe(`${P}-roll-b0`)

  const back = await api('POST', '/output/previous')
  expect(back.status).toBe(200)
  expect(back.body).toMatchObject({ itemId: a.id, slideIndex: 1 })
  await expect.poll(liveSlideId).toBe(`${P}-roll-a1`)

  // Nothing before the first item of the running order.
  await invoke(h.page, 'program:show', { type: 'slide', itemId: a.id, slideIndex: 0, slide: a.slides[0] })
  await expect.poll(liveSlideId).toBe(`${P}-roll-a0`)
  const first = await api('POST', '/output/previous')
  expect(first.status).toBe(409)
  expect(String(first.body.error)).toContain('first slide')
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'library:deletePlaylist', playlistId)
})

test('Next and Previous say why they cannot move instead of moving something else', async () => {
  const nothing = await api('POST', '/output/next')
  expect(nothing.status).toBe(409)
  expect(String(nothing.body.error)).toBe('No slide is showing.')

  expect((await api('POST', '/output/message', { text: `${P} NOT A SLIDE` })).status).toBe(200)
  const message = await api('POST', '/output/previous')
  expect(message.status).toBe(409)
  expect(String(message.body.error)).toContain('only on slides')
  expect((await program()).content, 'the message was left alone').toMatchObject({ type: 'message', text: `${P} NOT A SLIDE` })
  await invoke(h.page, 'program:clear')
})

test('Next and Previous step a reading verse by verse, into the next chapter, as the Bible screen’s keys do', async () => {
  // A passage goes up a verse at a time (Settings → Bible & AI → Detection → Reading).
  expect((await api('POST', '/output/scripture', { ref: 'John 3:35-36' })).status).toBe(200)
  expect((await program()).content).toMatchObject({ type: 'scripture', ref: 'John 3:35', reading: { chapter: 3, verse: 35, endVerse: 36 } })
  const inside = await api('POST', '/output/next')
  expect(inside.status).toBe(200)
  expect(inside.body.ref).toBe('John 3:36')
  const next = await api('POST', '/output/next')
  expect(next.status).toBe(200)
  expect(next.body.ref).toBe('John 4:1')
  expect((await program()).content).toMatchObject({ type: 'scripture', ref: 'John 4:1' })

  const back = await api('POST', '/output/previous')
  expect(back.status).toBe(200)
  expect(back.body.ref).toBe('John 3:36')

  expect((await api('POST', '/output/scripture', { ref: 'Revelation 22:21' })).status).toBe(200)
  const end = await api('POST', '/output/next')
  expect(end.status).toBe(409)
  expect(String(end.body.error)).toContain('last verse')
  await invoke(h.page, 'program:clear')
})

test('the API turns away a caller with no token, and reads nothing from them first', async () => {
  const none = await api('GET', '/status', undefined, {})
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toContain('Bearer')

  expect((await api('GET', '/status', undefined, { Authorization: 'Bearer not-the-token' })).status).toBe(401)
  expect((await api('GET', '/status', undefined, { Authorization: `Basic ${TOKEN}` })).status).toBe(401)
  expect((await api('GET', '/status', undefined, { Authorization: `bearer ${TOKEN}` })).status, 'the scheme is case-blind').toBe(200)

  // A body that is not JSON tells a stranger nothing: they are refused before it is read.
  const junk = { 'content-type': 'application/json' }
  const stranger = await raw('POST', '/api/v1/output/message', { headers: junk, body: '{"text": ' })
  expect(stranger.status, 'a malformed body from a caller with no token').toBe(401)
  const trusted = await raw('POST', '/api/v1/output/message', { headers: { ...junk, authorization: `Bearer ${TOKEN}` }, body: '{"text": ' })
  expect(trusted.status, 'a malformed body from the token holder').toBe(400)
  const big = JSON.stringify({ text: 'x'.repeat(300 * 1024) })
  const huge = await raw('POST', '/api/v1/output/message', { headers: { ...junk, authorization: `Bearer ${TOKEN}` }, body: big })
  expect(huge.status, 'more than 256 kB').toBe(413)
  expect((await program()).content, 'none of those put anything up').toBeNull()

  const unknown = await api('GET', '/no-such-endpoint')
  expect(unknown.status).toBe(404)
  expect(String(unknown.body.error)).toContain('unknown endpoint')
  expect((await api('GET', '/no-such-endpoint', undefined, {})).status, 'a stranger is not told what exists').toBe(401)
  const page = await raw('GET', '/no-such-page')
  expect(page.status).toBe(404)
  expect(page.headers['content-type']).toContain('text/html')
})

test('the API is off when the operator switched it off, and rotating the token ends the old one', async () => {
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false } } })
  const off = await api('GET', '/status')
  expect(off.status).toBe(404)
  expect(String(off.body.error)).toContain('disabled')
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: true, token: `${TOKEN}-2` } } })
  expect((await api('GET', '/status')).status, 'the old token').toBe(401)
  expect((await api('GET', '/status', undefined, { Authorization: `Bearer ${TOKEN}-2` })).status).toBe(200)
  await invoke(h.page, 'settings:patch', { network: { api: { token: TOKEN } } })
  expect((await api('GET', '/status')).status).toBe(200)
})

test('every response carries the security headers, and only this desk’s own pages may call it', async () => {
  const ok = await raw('GET', '/healthz')
  expect(ok.status).toBe(200)
  expect(ok.headers['x-content-type-options']).toBe('nosniff')
  expect(ok.headers['x-frame-options']).toBe('SAMEORIGIN')
  expect(ok.headers['referrer-policy']).toBe('same-origin')
  expect(ok.headers['content-security-policy']).toContain("default-src 'self'")
  expect(ok.headers['x-powered-by'], 'no framework banner').toBeUndefined()

  const own = `http://127.0.0.1:${PORT}`
  const preflight = await raw('OPTIONS', '/api/v1/output/clear', { headers: { origin: own, 'access-control-request-method': 'POST' } })
  expect(preflight.status).toBe(204)
  expect(preflight.headers['access-control-allow-origin']).toBe(own)
  expect(preflight.headers['access-control-allow-headers']).toContain('Authorization')

  // A page opened by a name the browser used for this desk is its own origin.
  const named = await raw('GET', '/healthz', { headers: { host: `booth.local:${PORT}`, origin: `http://booth.local:${PORT}` } })
  expect(named.status).toBe(200)
  expect(named.headers['access-control-allow-origin']).toBe(`http://booth.local:${PORT}`)

  for (const origin of ['http://evil.example', 'null', `http://127.0.0.1:${PORT + 1}`]) {
    const refused = await raw('GET', '/healthz', { headers: { origin } })
    expect(refused.status, `origin ${origin}`).toBe(403)
    expect(refused.headers['access-control-allow-origin']).toBeUndefined()
  }
  const refusedPreflight = await raw('OPTIONS', '/api/v1/output/clear', { headers: { origin: 'http://evil.example' } })
  expect(refusedPreflight.status).toBe(403)
  expect((await program()).content).toBeNull()
})

test('a slide, a verse or a message that cannot go up is refused with the reason, and nothing changes', async () => {
  expect((await api('POST', '/output/slide', {})).status).toBe(400)
  for (const slideIndex of [-1, 1.5, 'two']) {
    const bad = await api('POST', '/output/slide', { itemId: `${P}-song`, slideIndex })
    expect(bad.status, `slideIndex ${String(slideIndex)}`).toBe(400)
  }
  expect((await api('POST', '/output/slide', { itemId: `${P}-nope`, slideIndex: 0 })).status).toBe(404)
  const past = await api('POST', '/output/slide', { itemId: `${P}-song`, slideIndex: 9 })
  expect(past.status).toBe(404)
  expect(String(past.body.error)).toContain('item has 4')

  expect((await api('POST', '/output/scripture', {})).status).toBe(400)
  const nonsense = await api('POST', '/output/scripture', { ref: 'Hezekiah 4:4' })
  expect(nonsense.status).toBe(400)
  expect(String(nonsense.body.error)).toContain('Hezekiah 4:4')
  expect([400, 404], 'a chapter that does not exist').toContain((await api('POST', '/output/scripture', { ref: 'John 99:99' })).status)

  for (const text of ['', '   ', '\n\t']) expect((await api('POST', '/output/message', { text })).status, JSON.stringify(text)).toBe(400)
  expect((await api('POST', '/output/media', { type: 'not-a-kind' })).status).toBe(400)
  expect((await api('POST', '/output/prop', {})).status).toBe(400)
  expect((await api('POST', '/output/prop', { id: `${P}-no-prop` })).status).toBe(404)
  expect((await program()).content, 'a refusal puts nothing up').toBeNull()

  const verse = await api('POST', '/output/scripture', { ref: 'John 3:16' })
  expect(verse.status).toBe(200)
  const status = await api('GET', '/status')
  expect((status.body.output as { content: { type: string; ref: string } }).content).toMatchObject({ type: 'scripture', ref: 'John 3:16' })
  await invoke(h.page, 'program:clear')
})

test('the clock answers the API: read it, set its length, start it, pause it, and refuse a session it does not have', async () => {
  const read = await api('GET', '/timer')
  expect(read.status).toBe(200)
  expect((read.body.timer as TimerState).running).toBe(false)

  const reset = await api('POST', '/timer/reset', { seconds: 90 })
  expect(reset.status).toBe(200)
  expect(reset.body.timer).toMatchObject({ mode: 'countdown', duration: 90, remaining: 90, running: false })
  expect(await clock(), 'the desk shows the same clock').toMatchObject({ duration: 90, remaining: 90 })

  // A length that is not a length leaves the clock as it was.
  for (const seconds of [-5, 'soon', null]) {
    const same = await api('POST', '/timer/reset', { seconds })
    expect((same.body.timer as TimerState).duration, JSON.stringify(seconds)).toBe(90)
  }

  const started = await api('POST', '/timer/start', { seconds: '45' })
  expect(started.body.timer, `${started.status} ${JSON.stringify(started.body)}`).toMatchObject({ duration: 45, running: true })
  await expect.poll(async () => (await clock()).remaining, { timeout: 8000 }).toBeLessThan(45)
  const paused = await api('POST', '/timer/pause')
  expect((paused.body.timer as TimerState).running).toBe(false)
  const frozen = (await clock()).remaining
  await h.page.waitForTimeout(1300)
  expect((await clock()).remaining, 'a paused clock stays put').toBe(frozen)

  expect((await api('POST', '/timer/session', {})).status).toBe(400)
  const missing = await api('POST', '/timer/session', { sessionId: `${P}-no-such-session` })
  expect(missing.status, 'an unknown item of the order was answered as done').toBe(404)
  expect(String(missing.body.error)).toContain('session')

  const now = Date.now()
  const schedule: Schedule = {
    id: `${P}-order`,
    name: `${P} Order`,
    sessions: [
      { id: `${P}-first`, name: 'Welcome', duration: 120, triggered: false },
      { id: `${P}-second`, name: 'Message', duration: 1800, triggered: false }
    ],
    createdAt: now,
    updatedAt: now
  }
  await invoke(h.page, 'timer:setSchedule', schedule)
  const second = await api('POST', '/timer/session', { sessionId: `${P}-second` })
  expect(second.status).toBe(200)
  expect(second.body.timer).toMatchObject({ currentSessionId: `${P}-second`, duration: 1800 })
  await api('POST', '/timer/pause')
  await api('POST', '/timer/reset', { seconds: 600 })
})

test('/schedule hands over the order of service the Timer has loaded, else the one holding the running item, else the first', async () => {
  const one: Schedule = {
    id: `${P}-a`,
    name: `${P} Sunday`,
    sessions: [{ id: `${P}-a1`, name: 'Opening', duration: 300, triggered: false }],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  const two: Schedule = { ...one, id: `${P}-b`, name: `${P} Midweek`, sessions: [{ id: `${P}-b1`, name: 'Prayer', duration: 600, triggered: false }] }
  await invoke(h.page, 'library:saveSchedule', one)
  await invoke(h.page, 'library:saveSchedule', two)
  const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  expect(snapshot.schedules.map((s) => s.id)).toEqual(expect.arrayContaining([`${P}-a`, `${P}-b`]))
  const first = snapshot.schedules[0].id
  expect(first, 'neither of these is the first in the list').not.toMatch(/^132-/)
  const served = async (): Promise<Schedule> => (await api('GET', '/schedule')).body.schedule as Schedule

  // The one loaded on the Timer is the answer, wherever it sits in the list.
  await invoke(h.page, 'timer:setSchedule', two)
  expect((await served()).id).toBe(`${P}-b`)
  await invoke(h.page, 'timer:setSchedule', one)
  const loaded = await served()
  expect(loaded.id).toBe(`${P}-a`)
  expect(loaded.sessions.map((s) => s.name)).toEqual(['Opening'])

  // A copy loaded on the Timer that was never saved: the saved one holding the item that is running.
  await invoke(h.page, 'timer:setSchedule', { ...one, id: `${P}-unsaved`, name: `${P} Unsaved` })
  expect((await api('POST', '/timer/session', { sessionId: `${P}-a1` })).status).toBe(200)
  expect((await served()).id, 'the saved order that has the running item').toBe(`${P}-a`)
  await api('POST', '/timer/pause')

  // Nothing loaded matches, nothing running: the first one saved.
  await invoke(h.page, 'timer:setSchedule', { ...one, id: `${P}-other`, name: `${P} Other`, sessions: [] })
  expect((await served()).id).toBe(first)
})

test('a script asks the Bible for a number of results, never a negative one', async () => {
  const verses = await api('GET', `/bible/verses?ref=${encodeURIComponent('John 3:16')}&translation=KJV`)
  expect(verses.status).toBe(200)
  expect((verses.body.verses as unknown[]).length).toBe(1)
  expect((await api('GET', '/bible/verses')).status).toBe(400)
  expect((await api('GET', '/bible/verses?ref=Hezekiah%204:4')).status).toBe(400)
  expect((await api('GET', '/bible/search')).status).toBe(400)

  const q = encodeURIComponent('love one another')
  const count = async (limit: string): Promise<number> => {
    const reply = await api('GET', `/bible/search?q=${q}&translation=KJV${limit}`)
    expect(reply.status, limit).toBe(200)
    return (reply.body.results as unknown[]).length
  }
  const usual = await count('')
  expect(usual, 'a search with no limit finds enough to tell a slice from the other end').toBeGreaterThan(6)
  expect(await count('&limit=2')).toBe(2)
  // None of these is a number of results: each asks for the usual.
  for (const limit of ['-5', '0', 'many', '-0.5']) expect(await count(`&limit=${limit}`), `limit=${limit}`).toBe(usual)
  expect(await count('&limit=100000'), 'no more than the most there is').toBeLessThanOrEqual(100)
})

test('the transcript reads back as the sermon was heard, a number of lines at a time', async () => {
  const none = await api('GET', '/transcript')
  expect(none.status).toBe(200)
  expect(none.body).toMatchObject({ session: null, lines: [] })

  const asr: FakeAsr = await startFakeAsr()
  try {
    // A pause of a second ends a paragraph, so each line below is a line of its own.
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 1 } })
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
    for (const text of [`${P} one`, `${P} two`, `${P} three`]) {
      await invoke(h.page, 'transcribe:pushText', text, true)
      await h.page.waitForTimeout(1400)
    }

    const all = await api('GET', '/transcript')
    expect(all.status).toBe(200)
    expect((all.body.session as { id: string }).id).toBeTruthy()
    const texts = (r: Reply): string[] => (r.body.lines as Array<{ text: string }>).map((l) => l.text)
    expect(texts(all)).toEqual([`${P} one`, `${P} two`, `${P} three`])
    expect(texts(await api('GET', '/transcript?limit=2'))).toEqual([`${P} two`, `${P} three`])
    // A negative number used to cut from the other end and hand back nearly every line.
    expect(texts(await api('GET', '/transcript?limit=-1'))).toEqual([`${P} one`, `${P} two`, `${P} three`])
    expect(texts(await api('GET', '/transcript?limit=0'))).toHaveLength(3)

    expect((await api('GET', '/transcript', undefined, {})).status, 'the sermon needs the token').toBe(401)
  } finally {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    await asr.close()
  }
})

test('a phone that signed in with the PIN can do what the remote page does and nothing else, and loses it when the PIN changes', async () => {
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '4821' } } })

  const wrong = await raw('POST', '/remote/pin', form({ pin: '0000' }))
  expect(wrong.status).toBe(401)
  const right = await raw('POST', '/remote/pin', form({ pin: '4821' }))
  expect(right.status).toBe(303)
  const token = cookieOf(right, 'as_remote')
  expect(token).not.toBe('')
  expect(String(right.headers['set-cookie'])).toContain(`Max-Age=${12 * 60 * 60}`)
  const phone = { 'x-autosermon-remote': token }

  const remotePage = await raw('GET', '/remote', { headers: { cookie: `as_remote=${token}` } })
  expect(remotePage.text).toContain('id="tstart"')

  // What the page's buttons do.
  expect((await api('POST', '/timer/start', undefined, phone)).status).toBe(200)
  expect((await api('POST', '/timer/pause', undefined, phone)).status).toBe(200)
  expect((await api('POST', '/timer/reset', undefined, phone)).status).toBe(200)
  expect((await api('POST', '/output/blackout', { on: true }, phone)).status).toBe(200)
  expect((await program()).blackout).toBe(true)
  expect((await api('POST', '/output/blackout', { on: false }, phone)).status).toBe(200)
  expect((await api('POST', '/output/clear', undefined, phone)).status).toBe(200)
  expect((await api('POST', '/output/next', undefined, phone)).status, 'allowed, though there is no slide to step').toBe(409)
  expect((await api('GET', '/messages', undefined, phone)).status).toBe(200)

  // What a PIN was never for.
  const refused: Array<[string, string, unknown]> = [
    ['GET', '/status', undefined],
    ['GET', '/library', undefined],
    ['GET', '/transcript', undefined],
    ['GET', '/bible/search?q=love', undefined],
    ['POST', '/output/slide', { itemId: `${P}-song`, slideIndex: 0 }],
    ['POST', '/output/scripture', { ref: 'John 3:16' }],
    ['POST', '/output/message', { text: `${P} FROM A PHONE` }],
    ['POST', '/output/media', { type: 'solid', value: '#ff0000' }],
    ['POST', '/output/prop', { id: 'prop-corner-text' }],
    ['POST', '/output/clear-messages', undefined],
    ['POST', '/timer/session', { sessionId: `${P}-first` }]
  ]
  for (const [method, path, payload] of refused) {
    const reply = await api(method as 'GET' | 'POST', path, payload, phone)
    expect(reply.status, `${method} ${path} on a phone's session`).toBe(401)
  }
  expect((await program()).content, 'none of those put anything up').toBeNull()

  // A short PIN is not a PIN: the one that was there stays.
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '12' } } })
  expect((await api('POST', '/timer/pause', undefined, phone)).status).toBe(200)

  // Changing the PIN signs everyone out.
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '9999' } } })
  expect((await api('POST', '/timer/pause', undefined, phone)).status).toBe(401)
  const stale = await raw('GET', '/remote', { headers: { cookie: `as_remote=${token}` } })
  expect(stale.text, 'the PIN page, not the remote').not.toContain('id="tstart"')
  expect(stale.text).toContain('name="pin"')
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '' } } })
})

test('the upload page: a PIN to open it, a sign-in that ends when the PIN changes, and a refusal for what it cannot take', async () => {
  const closed = await raw('POST', '/media/upload', { headers: { 'content-type': 'text/plain' }, body: 'x' })
  expect(closed.status, 'uploads are off until the operator turns them on').toBe(404)
  expect((await raw('GET', '/media')).status).toBe(404)

  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: true, pin: '3377' } } })
  const locked = await raw('GET', '/media')
  expect(locked.text).toContain('name="pin"')
  expect(locked.text).not.toContain('id="drop"')
  expect((await upload('', [{ name: 'file', filename: 'a.png', type: 'image/png', data: PNG }])).status, 'no sign-in').toBe(401)
  expect((await raw('POST', '/media/pin', form({ pin: '1111' }))).status).toBe(401)

  const signedIn = await raw('POST', '/media/pin', form({ pin: '3377' }))
  expect(signedIn.status).toBe(303)
  const cookie = cookieOf(signedIn, 'as_media')
  const page = (await raw('GET', '/media', { headers: { cookie: `as_media=${cookie}` } })).text
  expect(page).toContain('id="drop"')
  // What it says it takes is what it takes: pictures, videos and sound, not four file types.
  expect(page).toContain('Photos, videos and audio')
  expect(page).toContain('accept="image/*,video/*,audio/*"')
  expect(page.match(/var MAX=/g), 'the size limit is set once').toHaveLength(1)

  // Four phones send a picture with the same name at the same moment: every one is kept.
  const before = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).media.length
  const sent = await Promise.all(
    [0, 1, 2, 3].map((n) =>
      // Each picture differs by a byte at its end, so the library does not fold them into one.
      upload(cookie, [{ name: 'file', filename: 'IMG_0001.png', type: 'image/png', data: Buffer.concat([PNG, Buffer.from([n])]) }])
    )
  )
  expect(sent.map((r) => r.status)).toEqual([200, 200, 200, 200])
  const names = sent.flatMap((r) => (JSON.parse(r.text) as { files: string[] }).files)
  expect(new Set(names).size, 'every upload landed under a name of its own').toBe(4)
  const library = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  expect(library.media.length - before, 'all four are in the library').toBe(4)
  for (const name of names) expect(library.media.some((m) => m.name === name), name).toBe(true)

  // What it cannot take.
  const text = await upload(cookie, [{ name: 'file', filename: 'notes.txt', type: 'text/plain', data: 'hello' }])
  expect(text.status).toBe(415)
  expect(JSON.parse(text.text).error).toContain('unsupported')
  expect((await upload(cookie, [{ name: 'note', data: 'just a field' }])).status, 'no file in it').toBe(400)
  const longHeader = await upload(cookie, [
    { name: 'file', filename: 'big-header.png', type: 'image/png', data: PNG, extra: `X-Padding: ${'a'.repeat(20 * 1024)}\r\n` }
  ])
  expect(longHeader.status, 'a part header of 20 kB').toBe(431)

  // A body larger than the most it takes is turned away on its headers alone.
  const tooBig = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: PORT, method: 'POST', path: '/media/upload', headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(600 * 1024 * 1024), cookie: `as_media=${cookie}` } },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
        req.destroy()
      }
    )
    req.on('error', (err) => (err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err))
    req.flushHeaders()
  })
  expect(tooBig).toBe(413)

  // The PIN it was opened with is changed: that sign-in is over.
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { pin: '5544' } } })
  expect((await upload(cookie, [{ name: 'file', filename: 'late.png', type: 'image/png', data: PNG }])).status).toBe(401)
  expect((await raw('GET', '/media', { headers: { cookie: `as_media=${cookie}` } })).text).toContain('name="pin"')
  const again = cookieOf(await raw('POST', '/media/pin', form({ pin: '5544' })), 'as_media')
  expect((await upload(again, [{ name: 'file', filename: 'late.png', type: 'image/png', data: PNG }])).status).toBe(200)

  // With no PIN at all the page is open to the building, as the operator chose.
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { pin: '' } } })
  expect((await upload('', [{ name: 'file', filename: 'open.png', type: 'image/png', data: PNG }])).status).toBe(200)

  // Turned off again: the page and the upload go quiet.
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: false } } })
  expect((await upload('', [{ name: 'file', filename: 'off.png', type: 'image/png', data: PNG }])).status).toBe(404)
})

test('a picture served back is only a picture: an SVG cannot run script from this desk’s origin', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>'
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: true, pin: '' } } })
  const sent = await upload('', [{ name: 'file', filename: `${P}-evil.svg`, type: 'image/svg+xml', data: svg }])
  expect(sent.status).toBe(200)
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: false } } })

  const library = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const asset = library.media.find((m) => m.name === `${P}-evil.svg`)
  expect(asset, 'the SVG was kept').toBeTruthy()
  const served = await raw('GET', `/asset/${asset!.id}`)
  expect(served.status).toBe(200)
  expect(served.headers['content-type']).toContain('svg')
  const policy = String(served.headers['content-security-policy'])
  expect(policy).toContain('sandbox')
  expect(policy).toContain("default-src 'none'")
  expect(policy, 'no script is allowed').not.toContain('script-src')

  expect((await raw('GET', '/asset/no-such-picture')).status).toBe(404)
  expect((await raw('GET', '/asset/..%2F..%2Fsettings.json')).status).toBe(404)
})

test('the live feed keeps the sermon back from a machine that has no token, and says so', async () => {
  test.skip(!lan, 'this computer has no LAN address to connect from')

  // Over the LAN address the caller is another machine as far as the desk can tell.
  const watch = async (query: string): Promise<Array<{ ch: string; data: Record<string, unknown> }>> => {
    const frames: Array<{ ch: string; data: Record<string, unknown> }> = []
    const socket = new WebSocket(`ws://${lan}:${PORT}/ws${query}`)
    socket.on('message', (data) => frames.push(JSON.parse(data.toString())))
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve())
      socket.once('error', reject)
    })
    socket.send(JSON.stringify({ sub: ['program', 'transcript'] }))
    await new Promise((resolve) => setTimeout(resolve, 600))
    socket.terminate()
    return frames
  }

  const stranger = await watch('')
  expect(stranger.map((f) => f.ch), 'the slides are for anyone on the wi-fi').toContain('program')
  expect(stranger.map((f) => f.ch), 'the sermon is not').not.toContain('transcript')
  expect(stranger.find((f) => f.ch === 'hello' && f.data.denied)?.data.denied).toEqual(['transcript'])

  const holder = await watch(`?token=${TOKEN}`)
  expect(holder.map((f) => f.ch)).toContain('transcript')
  expect((await watch('?token=guess')).map((f) => f.ch)).not.toContain('transcript')

  // This computer itself is always allowed: the operator's own displays and the Test button.
  const own = await new Promise<string[]>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`)
    const seen: string[] = []
    socket.on('message', (data) => seen.push(JSON.parse(data.toString()).ch))
    socket.once('open', () => socket.send(JSON.stringify({ sub: ['transcript'] })))
    socket.once('error', reject)
    setTimeout(() => {
      socket.terminate()
      resolve(seen)
    }, 600)
  })
  expect(own).toContain('transcript')

  // The Remote transcription Test button says what is wrong rather than reporting a working link.
  const without = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:testRemote', `${lan}:${PORT}`)
  expect(without.ok).toBe(false)
  expect(without.error).toContain('token')
  const withToken = await invoke<{ ok: boolean }>(h.page, 'transcribe:testRemote', `${lan}:${PORT}?token=${TOKEN}`)
  expect(withToken.ok).toBe(true)
})

test('the live socket answers an upgrade it will not take, and takes the page opened by its own name', async () => {
  expect(await upgrade('/elsewhere', {}), 'any path but /ws').toBe(404)
  expect(await upgrade('/ws', { Origin: 'http://evil.example' }), 'a page from another site').toBe(403)
  expect(await upgrade('/ws', { Origin: `http://127.0.0.1:${PORT}` })).toBe(101)
  expect(await upgrade('/ws', {}), 'a client with no Origin (a script, another desk)').toBe(101)
  expect(
    await upgrade('/ws', { Host: `booth.local:${PORT}`, Origin: `http://booth.local:${PORT}` }),
    'a page the browser reached by a name for this desk'
  ).toBe(101)
  expect(await upgrade('/ws', { Host: `booth.local:${PORT}`, Origin: 'http://booth.example' })).toBe(403)
})

test('a burst of calls is slowed, then served again', async () => {
  const burst = await Promise.all(Array.from({ length: 80 }, () => api('GET', '/status', undefined, undefined, false)))
  const slowed = burst.filter((r) => r.status === 429)
  expect(slowed.length, 'some of eighty at once').toBeGreaterThan(0)
  expect(slowed[0].headers.get('retry-after')).toBe('1')
  expect(String(slowed[0].body.error)).toContain('Too many')
  expect(burst.some((r) => r.status === 200), 'the first ones were served').toBe(true)
  await h.page.waitForTimeout(2500)
  expect((await api('GET', '/status')).status).toBe(200)
})

test('the clock, blackout and Next answer the phone and the API with the operator window gone, as on a Mac', async () => {
  // Windows and Linux quit with that window; a Mac keeps running with only the outputs. Take it away without the quit.
  const gone = await h.app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => /\/index\.html/.test(w.webContents.getURL()))
    if (!main) return false
    main.removeAllListeners('closed')
    main.destroy()
    return true
  })
  expect(gone, 'the operator window was found').toBe(true)

  expect((await api('GET', '/status')).status, 'the server is still up').toBe(200)
  const reset = await api('POST', '/timer/reset', { seconds: 123 })
  expect(reset.status).toBe(200)
  expect(reset.body.timer).toMatchObject({ duration: 123, remaining: 123 })
  const start = await api('POST', '/timer/start')
  expect(start.status, 'the clock starts without the window').toBe(200)
  expect((start.body.timer as TimerState).running).toBe(true)
  expect(((await api('POST', '/timer/pause')).body.timer as TimerState).running).toBe(false)

  expect((await api('POST', '/output/blackout', { on: true })).status).toBe(200)
  expect(((await api('GET', '/status')).body.output as { blackout: boolean }).blackout).toBe(true)
  expect((await api('POST', '/output/blackout', { on: false })).status).toBe(200)
})
