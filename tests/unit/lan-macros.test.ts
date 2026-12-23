/**
 * Macros from outside the desk: GET /api/v1/macros lists them with the
 * collections they are in, and POST /api/v1/macros/trigger runs one by id or
 * by name, as a click on its tile does. The API token only: a phone signed in
 * with the remote PIN cannot run them.
 *
 * Through the real express app on a real port, as a script meets it.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Macro, MacroCollection, ProgramState } from '../../src/shared/types'
import { createHttpApp, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { defaultSettings } from '../../src/shared/defaults'
import { newMacro } from '../../src/shared/macros'

const TOKEN = 'token-for-lan-macros'
const PIN = '1357'

const settings = defaultSettings()

const welcome: Macro = { ...newMacro('Welcome', 1), id: 'macro-welcome', actions: [{ id: 'a1', kind: 'clear', target: 'all' }, { id: 'a2', kind: 'prop', propId: 'prop-1', show: true }] }
const walkIn: Macro = { ...newMacro('Walk in', 2), id: 'macro-walk-in', color: '#b91c1c', startup: true, actions: [{ id: 'a3', kind: 'clear', target: 'slide' }] }
let macros: Macro[] = []
let collections: MacroCollection[] = []
/** The macros run, in order. */
let ran: string[] = []

const controls = {
  programState: () => ({ live: true, blackout: false, messages: [] }) as unknown as ProgramState,
  timerState: () => null,
  show: async () => undefined,
  clear: async () => undefined,
  showMedia: async () => undefined,
  clearMedia: async () => undefined,
  mediaTransport: async () => undefined,
  mediaLength: () => undefined,
  clearSlide: async () => undefined,
  showProp: async () => false,
  hideProp: async () => undefined,
  clearProps: async () => undefined,
  setProps: async () => undefined,
  setMessages: async () => undefined,
  setStageMessage: async () => undefined,
  messages: () => [],
  showMessage: async () => false,
  hideMessage: async () => undefined,
  clearMessages: async () => undefined,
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
  macros: () => macros,
  triggerMacro: async (id: string) => {
    const macro = macros.find((m) => m.id === id)
    if (!macro) return null
    ran.push(id)
    return macro.actions.length
  }
} satisfies Controls

const ctx = {
  settings: () => settings,
  toast: () => undefined,
  services: { library: { macroCollections: () => collections } }
} as unknown as ServiceContext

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

beforeEach(() => {
  macros = [welcome, walkIn]
  collections = [
    { id: 'c1', name: 'Default collection', macroIds: ['macro-welcome', 'macro-walk-in'] },
    { id: 'c2', name: 'Sunday', macroIds: ['macro-welcome'] }
  ]
  ran = []
  settings.network.api = { enabled: true, token: TOKEN }
  settings.network.remote = { pin: PIN }
})

type Answer = { status: number; body: Record<string, any> }

const call = async (method: 'GET' | 'POST', path: string, auth: { bearer?: string; remote?: string }, payload?: unknown): Promise<Answer> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (auth.bearer) headers.authorization = `Bearer ${auth.bearer}`
  if (auth.remote) headers['x-autosermon-remote'] = auth.remote
  const res = await fetch(`${base}/api/v1${path}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const api = (method: 'GET' | 'POST', path: string, payload?: unknown): Promise<Answer> => call(method, path, { bearer: TOKEN }, payload)

describe('the macros API', () => {
  it('lists every macro with its colour, how many actions, startup, and the collections it is in', async () => {
    const res = await api('GET', '/macros')
    expect(res.status).toBe(200)
    expect(res.body.macros).toEqual([
      { id: 'macro-welcome', name: 'Welcome', color: welcome.color, actions: 2, startup: false, collections: ['Default collection', 'Sunday'] },
      { id: 'macro-walk-in', name: 'Walk in', color: '#b91c1c', actions: 1, startup: true, collections: ['Default collection'] }
    ])
  })

  it('runs one by id, or by name in any case, and says how many actions ran', async () => {
    expect(await api('POST', '/macros/trigger', { id: 'macro-welcome' })).toEqual({ status: 200, body: { ok: true, id: 'macro-welcome', actions: 2 } })
    expect(await api('POST', '/macros/trigger', { name: 'WALK IN' })).toEqual({ status: 200, body: { ok: true, id: 'macro-walk-in', actions: 1 } })
    expect(ran).toEqual(['macro-welcome', 'macro-walk-in'])
  })

  it('answers 400 with nothing named, and 404 for a macro that is not there', async () => {
    expect((await api('POST', '/macros/trigger', {})).status).toBe(400)
    expect((await api('POST', '/macros/trigger', { id: 'no-such-macro' })).status).toBe(404)
    expect((await api('POST', '/macros/trigger', { name: 'Nothing' })).status).toBe(404)
    expect(ran).toEqual([])
  })

  it('answers only with the token, not a phone’s remote session, and not at all while the API is off', async () => {
    expect((await call('GET', '/macros', {})).status).toBe(401)
    expect((await call('POST', '/macros/trigger', { bearer: 'a-guess' }, { id: 'macro-welcome' })).status).toBe(401)
    // A phone signed in with the PIN may clear and step, not run macros.
    const signedIn = await fetch(`${base}/remote/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `pin=${PIN}`,
      redirect: 'manual'
    })
    const session = /as_remote=([^;]+)/.exec(signedIn.headers.get('set-cookie') ?? '')?.[1] ?? ''
    expect(session).not.toBe('')
    expect((await call('POST', '/output/clear', { remote: session })).status).toBe(200)
    expect((await call('GET', '/macros', { remote: session })).status).toBe(401)
    expect((await call('POST', '/macros/trigger', { remote: session }, { id: 'macro-welcome' })).status).toBe(401)
    settings.network.api = { enabled: false, token: TOKEN }
    expect((await api('POST', '/macros/trigger', { id: 'macro-welcome' })).status).toBe(404)
    expect(ran).toEqual([])
  })
})
