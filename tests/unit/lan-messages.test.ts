/**
 * Messages from outside the desk: the /api/v1/messages routes and the
 * /messages phone page.
 *
 * A script with the API token sees every message; a phone signed in with the
 * remote PIN sees only the ones marked for the phone page, and can never
 * clear them all. A fill-in is never put up empty. The page opens with the
 * remote PIN and shares the remote's session and its allowance of tries.
 *
 * Through the real express app on a real port, one per block so each starts
 * with its own rate limits, because the cookie, the form post, the redirect
 * and the API middleware are all part of what a phone meets.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Message, ProgramState } from '../../src/shared/types'
import { createHttpApp, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { messagesPage } from '../../src/main/services/server/pages'
import { defaultSettings } from '../../src/shared/defaults'
import { messageValuesFrom, missingFields, sampleMessages } from '../../src/shared/messages'
import { coerceMessage } from '../../src/main/services/formats'

const TOKEN = 'token-for-spec-97'
const PIN = '2468'

const settings = defaultSettings()
settings.account.deviceName = 'Booth PC'

/** The sample messages, the nursery call and the announcement on the phone page. */
let library: Message[] = []
/** What is up, in the order it went up, with the values it was shown with. */
let up: Array<{ id: string; values: Record<string, string>; until: number | null }> = []
/** Set to make the next show fail the way a library without a message theme does. */
let noTheme = false

const controls = {
  programState: () => ({ live: true, blackout: false, messages: up }) as unknown as ProgramState,
  timerState: () => null,
  show: async () => undefined,
  clear: async () => undefined,
  showMedia: async () => undefined,
  clearMedia: async () => undefined,
  clearSlide: async () => undefined,
  showProp: async () => false,
  hideProp: async () => undefined,
  clearProps: async () => undefined,
  setProps: async () => undefined,
  setMessages: async () => undefined,
  setStageMessage: async () => undefined,
  messages: () => library,
  showMessage: async (id: string, values: Record<string, string>) => {
    const message = library.find((m) => m.id === id)
    if (!message) return false
    if (noTheme) {
      throw Object.assign(new Error('No message themes. Add one in Settings → Themes.'), {
        status: 409
      })
    }
    message.values = { ...values }
    up = [...up.filter((m) => m.id !== id), { id, values, until: null }]
    return true
  },
  hideMessage: async (id: string) => {
    up = up.filter((m) => m.id !== id)
  },
  clearMessages: async () => {
    up = []
  },
  blackout: async () => undefined,
  step: async () => ({ ok: false }),
  timerStart: async () => undefined,
  timerPause: async () => undefined,
  timerReset: async () => undefined,
  timerSession: async () => undefined,
  timerAdopt: async () => undefined,
  timers: () => [],
  timersRun: async () => undefined,
  timersAdopt: async () => undefined,
  mediaTransport: async () => undefined,
  mediaLength: () => undefined,
  macros: () => [],
  triggerMacro: async () => null
} satisfies Controls

const ctx = {
  settings: () => settings,
  toast: () => undefined,
  services: {}
} as unknown as ServiceContext

/** A server of its own for a block, so each block starts with full rate limits. */
const serve = (): { base: () => string } => {
  let server: Server
  let base = ''
  beforeAll(async () => {
    const deps: HttpDeps = {
      ctx,
      version: '0.0.0-test',
      hub: { clientCount: () => 0 } as unknown as SocketHub,
      controls,
      addresses: () => ['127.0.0.1'],
      port: () => 0,
      remoteSessions: new Map(),
      mediaSessions: new Map(),
      displayConfig: () => ({}),
      registerMedia: async () => 0,
      log: vi.fn()
    }
    server = createServer(createHttpApp(deps))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return { base: () => base }
}

beforeEach(() => {
  library = sampleMessages(1).map((m) => ({
    ...m,
    ...(m.id === 'msg-nursery' || m.id === 'msg-announcement' ? { phonePage: true } : {})
  }))
  up = []
  noTheme = false
  settings.network.api = { enabled: true, token: TOKEN }
  settings.network.remote = { pin: PIN }
})

type Answer = { status: number; body: Record<string, any> }

const call = async (
  base: string,
  method: 'GET' | 'POST',
  path: string,
  auth: { bearer?: string; remote?: string },
  payload?: unknown
): Promise<Answer> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (auth.bearer) headers.authorization = `Bearer ${auth.bearer}`
  if (auth.remote) headers['x-autosermon-remote'] = auth.remote
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload)
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const tryPin = (base: string, path: '/remote/pin' | '/messages/pin', pin: string): Promise<Response> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `pin=${encodeURIComponent(pin)}`,
    redirect: 'manual'
  })

const sessionCookie = (res: Response): string => /as_remote=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? ''

/** The list the phone page was served with. */
const listed = (page: string): Array<{ id: string; name: string; fields: string[]; up: boolean }> => {
  const at = page.indexOf('var LIST=')
  const end = page.indexOf(';\n', at)
  return JSON.parse(page.slice(at + 'var LIST='.length, end))
}

/* ------------------------------------------------------------------ pure */

describe('values from outside the desk', () => {
  const text = 'Parent of {Child} to {Room}, {Timer} left'

  it('keeps one per fill-in, under its own name, from any case, trimmed and capped', () => {
    expect(messageValuesFrom(text, { child: '  Sam ', ROOM: 3, Extra: 'x', Timer: '9:99' })).toEqual({
      Child: 'Sam',
      Room: '3'
    })
    expect(messageValuesFrom(text, { Child: 'a'.repeat(500) })?.Child).toHaveLength(200)
    expect(messageValuesFrom(text, { Child: ['Sam'], Room: null })).toEqual({ Child: '', Room: '' })
  })

  it('an exact name wins over one that differs only in case', () => {
    expect(messageValuesFrom('{Child}', { child: 'no', Child: 'yes' })).toEqual({ Child: 'yes' })
  })

  it('is null for anything that is not an object', () => {
    for (const raw of ['Sam', 3, null, undefined, ['Sam']]) expect(messageValuesFrom(text, raw)).toBeNull()
  })

  it('names the fill-ins still empty, never the live ones', () => {
    expect(missingFields(text, { Child: 'Sam', Room: ' ' })).toEqual(['Room'])
    expect(missingFields('{Timer} at {Clock}', {})).toEqual([])
  })

  it('a message is on the phone page only when someone said so', () => {
    expect(coerceMessage({ id: 'm', phonePage: true })?.phonePage).toBe(true)
    for (const phonePage of [false, 'yes', 1, undefined]) {
      expect(coerceMessage({ id: 'm', phonePage })).not.toHaveProperty('phonePage')
    }
  })
})

/* ------------------------------------------------------------ API, token */

describe('the messages API with the token', () => {
  const srv = serve()
  const api = (method: 'GET' | 'POST', path: string, payload?: unknown): Promise<Answer> =>
    call(srv.base(), method, path, { bearer: TOKEN }, payload)

  it('lists every message: its id, name, words, the fill-ins it needs, and whether it is up', async () => {
    up = [{ id: 'msg-starting', values: {}, until: null }]
    const res = await api('GET', '/messages')
    expect(res.status).toBe(200)
    expect(res.body.messages).toEqual([
      { id: 'msg-announcement', name: 'Announcement', text: "There are no children's classes today", fields: [], up: false },
      { id: 'msg-nursery', name: 'Nursery call', text: 'Parent of {Child}, please come to the nursery', fields: ['Child'], up: false },
      { id: 'msg-starting', name: 'Starting soon', text: 'The service begins in {Timer}', fields: [], up: true }
    ])
    expect(JSON.stringify(res.body), 'a name typed for a child is not the list’s to give out').not.toContain('values')
  })

  it('shows a message with its fill-in, and hides it', async () => {
    let res = await api('POST', '/messages/show', { id: 'msg-nursery', values: { child: ' Sam ' } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, id: 'msg-nursery', values: { Child: 'Sam' } })
    expect(up).toEqual([{ id: 'msg-nursery', values: { Child: 'Sam' }, until: null }])
    expect((await api('GET', '/messages')).body.messages.find((m: { id: string }) => m.id === 'msg-nursery').up).toBe(true)

    res = await api('POST', '/messages/hide', { id: 'msg-nursery' })
    expect(res.status).toBe(200)
    expect(up).toEqual([])
  })

  it('without values, shows the ones typed last time, as a click on the desk does', async () => {
    library.find((m) => m.id === 'msg-nursery')!.values = { Child: 'Ada' }
    expect((await api('POST', '/messages/show', { id: 'msg-nursery' })).status).toBe(200)
    expect(up[0].values).toEqual({ Child: 'Ada' })
    expect((await api('POST', '/messages/show', { id: 'msg-announcement' })).status).toBe(200)
  })

  it('never puts a fill-in up empty', async () => {
    let res = await api('POST', '/messages/show', { id: 'msg-nursery', values: { Child: '   ' } })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Fill in Child.')
    res = await api('POST', '/messages/show', { id: 'msg-nursery' })
    expect(res.status, 'nothing was typed last time either').toBe(400)
    expect(up).toEqual([])
  })

  it('refuses what it cannot read, and a message that is not there', async () => {
    expect((await api('POST', '/messages/show', {})).status).toBe(400)
    expect((await api('POST', '/messages/show', { id: 'msg-nursery', values: 'Sam' })).body.error).toBe(
      'values must be an object'
    )
    expect((await api('POST', '/messages/show', { id: 'no-such-message' })).status).toBe(404)
    expect((await api('POST', '/messages/hide', { id: 'no-such-message' })).status).toBe(404)
    expect((await api('POST', '/messages/hide', {})).status).toBe(400)
    expect(up).toEqual([])
  })

  it('says so when there is no theme to show it in', async () => {
    noTheme = true
    const res = await api('POST', '/messages/show', { id: 'msg-announcement' })
    expect(res.status).toBe(409)
    expect(res.body.error).toContain('No message themes')
  })

  it('clears every message', async () => {
    await api('POST', '/messages/show', { id: 'msg-announcement' })
    await api('POST', '/messages/show', { id: 'msg-starting' })
    expect(up).toHaveLength(2)
    const res = await api('POST', '/output/clear-messages')
    expect(res.status).toBe(200)
    expect(up).toEqual([])
  })

  it('answers only with the token, and not at all while the API is off', async () => {
    expect((await call(srv.base(), 'GET', '/messages', {})).status).toBe(401)
    expect((await call(srv.base(), 'POST', '/messages/show', { bearer: 'a-guess' }, { id: 'msg-announcement' })).status).toBe(401)
    expect(up).toEqual([])
    settings.network.api = { enabled: false, token: TOKEN }
    expect((await call(srv.base(), 'GET', '/messages', { bearer: TOKEN })).status).toBe(404)
  })
})

/* ------------------------------------------------ API, remote session */

describe('the messages API from the phone page', () => {
  const srv = serve()
  let session = ''
  beforeAll(async () => {
    settings.network.remote = { pin: PIN }
    session = sessionCookie(await tryPin(srv.base(), '/messages/pin', PIN))
  })
  const phone = (method: 'GET' | 'POST', path: string, payload?: unknown): Promise<Answer> =>
    call(srv.base(), method, path, { remote: session }, payload)

  it('lists only the messages marked for the phone page', async () => {
    expect(session).not.toBe('')
    const res = await phone('GET', '/messages')
    expect(res.status).toBe(200)
    expect(res.body.messages.map((m: { id: string }) => m.id)).toEqual(['msg-announcement', 'msg-nursery'])
  })

  it('shows and hides one of those', async () => {
    expect((await phone('POST', '/messages/show', { id: 'msg-nursery', values: { Child: 'Sam' } })).status).toBe(200)
    expect(up.map((m) => m.id)).toEqual(['msg-nursery'])
    expect((await phone('POST', '/messages/hide', { id: 'msg-nursery' })).status).toBe(200)
    expect(up).toEqual([])
  })

  it('never falls back on the name typed last time', async () => {
    library.find((m) => m.id === 'msg-nursery')!.values = { Child: 'Ada' }
    const res = await phone('POST', '/messages/show', { id: 'msg-nursery' })
    expect(res.status).toBe(400)
    expect(up).toEqual([])
  })

  it('cannot reach a message that is not on the phone page, or clear them all', async () => {
    up = [{ id: 'msg-starting', values: {}, until: null }]
    expect((await phone('POST', '/messages/show', { id: 'msg-starting' })).status).toBe(403)
    expect((await phone('POST', '/messages/hide', { id: 'msg-starting' })).status).toBe(403)
    expect((await phone('POST', '/output/clear-messages')).status).toBe(401)
    expect(up.map((m) => m.id)).toEqual(['msg-starting'])
  })

  it('ends with the PIN', async () => {
    settings.network.remote = { pin: '97531' }
    expect((await phone('GET', '/messages')).status).toBe(401)
  })
})

/* ------------------------------------------------------------- the page */

describe('/messages', () => {
  const srv = serve()
  afterEach(() => {
    settings.network.remote = { pin: PIN }
  })

  it('stays locked, and says how to unlock it, while no remote PIN is set', async () => {
    settings.network.remote = { pin: '' }
    const res = await fetch(`${srv.base()}/messages`)
    expect(res.status).toBe(403)
    const page = await res.text()
    expect(page).toContain('Set a remote PIN in Settings → Network on Booth PC.')
    expect(page, 'a locked page must not carry a session').not.toContain('x-autosermon-remote')
    expect((await tryPin(srv.base(), '/messages/pin', '')).status).toBe(403)

    const index = await (await fetch(`${srv.base()}/`)).text()
    expect(index, 'the start page must not link to a locked page').not.toContain('href="/messages"')
  })

  it('asks for the remote PIN, refuses a wrong one, and opens on the right one', async () => {
    const gate = await (await fetch(`${srv.base()}/messages`)).text()
    expect(gate).toContain('action="/messages/pin"')
    expect(gate).not.toContain('x-autosermon-remote')

    const wrong = await tryPin(srv.base(), '/messages/pin', '1111')
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie')).toBeNull()

    const right = await tryPin(srv.base(), '/messages/pin', PIN)
    expect(right.status).toBe(303)
    expect(right.headers.get('location')).toBe('/messages')
    const token = sessionCookie(right)
    const page = await (await fetch(`${srv.base()}/messages`, { headers: { cookie: `as_remote=${token}` } })).text()
    expect(page).toContain(token)
    expect(listed(page)).toEqual([
      { id: 'msg-announcement', name: 'Announcement', text: "There are no children's classes today", fields: [], up: false },
      { id: 'msg-nursery', name: 'Nursery call', text: 'Parent of {Child}, please come to the nursery', fields: ['Child'], up: false }
    ])
    expect(page, 'a message not on the phone page must not be on it').not.toContain('Starting soon')
  })

  it('opens with a session from the remote, the same PIN', async () => {
    const token = sessionCookie(await tryPin(srv.base(), '/remote/pin', PIN))
    const page = await (await fetch(`${srv.base()}/messages`, { headers: { cookie: `as_remote=${token}` } })).text()
    expect(page).toContain('var LIST=')
  })

  it('is linked from the start page', async () => {
    const index = await (await fetch(`${srv.base()}/`)).text()
    expect(index).toContain('href="/messages"')
  })

  it('shares the remote’s allowance of PIN tries', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 8; i++) statuses.push((await tryPin(srv.base(), '/remote/pin', String(1000 + i))).status)
    expect(statuses).toContain(429)
    expect((await tryPin(srv.base(), '/messages/pin', PIN)).status, 'the other page is no way round the wait').toBe(429)
  })
})

describe('the phone page’s own script', () => {
  const html = messagesPage({
    version: 'test',
    token: 'abc',
    deviceName: 'Booth PC',
    messages: [{ id: 'm', name: '</script><b>x', text: '{Child} __DEVICE__', fields: ['Child'], up: false }]
  })
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))

  it('parses', () => {
    expect(() => new Function(script)).not.toThrow()
  })

  it('keeps what a message says inside the script, word for word', () => {
    expect(html.match(/<\/script>/g)).toHaveLength(1)
    expect(listed(html)[0]).toMatchObject({ name: '</script><b>x', text: '{Child} __DEVICE__' })
  })

  it('reads fill-ins the way the app does', () => {
    expect(script).toContain(String.raw`var TOKRX=/\{([\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,31})\}/gu;`)
  })
})
