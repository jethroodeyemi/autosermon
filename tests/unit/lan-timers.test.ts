/**
 * The operator's own timers from outside the desk: GET /api/v1/timers lists
 * them with what each reads, and POST /api/v1/timers/start, /pause and /reset
 * move one by id or by name. The API token only, as for macros.
 *
 * Through the real express app on a real port, as a script meets it.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { SharedTimerState } from '../../src/shared/types'
import { createHttpApp, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { defaultSettings } from '../../src/shared/defaults'

const TOKEN = 'token-for-lan-timers'
const PIN = '1357'
const settings = defaultSettings()

const state = (id: string, name: string, over: Partial<SharedTimerState> = {}): SharedTimerState => ({ id, name, mode: 'countdown', running: false, seconds: 300, value: 300, ...over })
let timers: SharedTimerState[] = []
let moved: string[] = []

const controls = {
  timers: () => timers,
  timersRun: async (op: string, id: string) => {
    moved.push(`${op} ${id}`)
    timers = timers.map((t) => (t.id === id ? { ...t, running: op === 'start' } : t))
  }
} as unknown as Controls

let server: Server
let base = ''

beforeAll(async () => {
  const deps = {
    ctx: { settings: () => settings, toast: () => undefined, services: {} } as unknown as ServiceContext,
    version: '0.0.0-test',
    hub: { clientCount: () => 0 } as unknown as SocketHub,
    controls,
    addresses: () => ['127.0.0.1'],
    port: () => 0,
    remoteSessions: new Map(),
    mediaSessions: new Map(),
    displayConfig: () => ({}),
    registerMedia: async () => 0,
    log: () => undefined
  } as unknown as HttpDeps
  server = createServer(createHttpApp(deps))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
})
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})
beforeEach(() => {
  timers = [state('t-doors', 'Doors'), state('t-ny', 'New Year', { mode: 'countto', running: true, seconds: 3600, value: 3599.2 })]
  moved = []
  settings.network.api = { enabled: true, token: TOKEN }
  settings.network.remote = { pin: PIN }
})

const call = async (method: 'GET' | 'POST', path: string, payload?: unknown, token: string | null = TOKEN): Promise<{ status: number; body: Record<string, any> }> => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

describe('the timers API', () => {
  it('lists every timer with what it reads', async () => {
    const res = await call('GET', '/timers')
    expect(res.status).toBe(200)
    expect(res.body.timers).toMatchObject([
      { id: 't-doors', name: 'Doors', mode: 'countdown', running: false, seconds: 300 },
      { id: 't-ny', name: 'New Year', mode: 'countto', running: true, seconds: 3600 }
    ])
  })

  it('starts, pauses and resets one by id, or by name in any case, and says how it stands', async () => {
    expect(await call('POST', '/timers/start', { id: 't-doors' })).toMatchObject({ status: 200, body: { ok: true, timer: { id: 't-doors', running: true } } })
    expect(await call('POST', '/timers/pause', { name: 'new YEAR' })).toMatchObject({ status: 200, body: { ok: true, timer: { id: 't-ny', running: false } } })
    expect((await call('POST', '/timers/reset', { id: 't-ny' })).status).toBe(200)
    expect(moved).toEqual(['start t-doors', 'pause t-ny', 'reset t-ny'])
  })

  it('answers 400 with nothing named, 404 for one that is not there, and 401 without the token', async () => {
    expect((await call('POST', '/timers/start', {})).status).toBe(400)
    expect((await call('POST', '/timers/start', { name: 'Nobody' })).status).toBe(404)
    expect((await call('GET', '/timers', undefined, null)).status).toBe(401)
    expect((await call('POST', '/timers/start', { id: 't-doors' }, 'a-guess')).status).toBe(401)
    expect(moved).toEqual([])
  })
})
