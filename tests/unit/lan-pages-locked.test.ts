/**
 * The LAN pages that are not for everyone: /remote behind its PIN, /display
 * behind the plan that includes it.
 *
 * The remote clears and blacks out the screens, and it was open to anyone on
 * the church wi-fi who typed the address: the page itself carried the token
 * that unlocked the API. /display answered on every plan whenever the server
 * ran, though only the Web display switch checked the plan.
 *
 * Through the real express app on a real port, because the cookie, the form
 * post, the redirect and the API middleware are all part of what a phone meets.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { GateResult } from '../../src/shared/entitlements'
import { createHttpApp, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { defaultSettings } from '../../src/shared/defaults'

const settings = defaultSettings()
settings.account.deviceName = 'Booth PC'

let cleared = 0
const controls = {
  programState: () => null,
  timerState: () => null,
  show: async () => undefined,
  clear: async () => {
    cleared += 1
  },
  showMedia: async () => undefined,
  clearMedia: async () => undefined,
  clearSlide: async () => undefined,
  blackout: async () => undefined,
  step: async () => ({ ok: false }),
  timerStart: async () => undefined,
  timerPause: async () => undefined,
  timerReset: async () => undefined,
  timerSession: async () => undefined,
  macros: () => [],
  triggerMacro: async () => null
} satisfies Controls

const ALLOWED: GateResult = { allowed: true, reason: 'ok', needs: null, message: '' }
const REFUSED: GateResult = {
  allowed: false,
  reason: 'upgrade',
  needs: null,
  message: 'Web output is included with Standard.'
}
let webOutput: GateResult = ALLOWED

const ctx = {
  settings: () => settings,
  toast: () => undefined,
  services: { account: { gate: () => webOutput } }
} as unknown as ServiceContext

const remoteSessions = new Map()

const deps: HttpDeps = {
  ctx,
  version: '0.0.0-test',
  hub: { clientCount: () => 0 } as unknown as SocketHub,
  controls,
  addresses: () => ['127.0.0.1'],
  port: () => 0,
  remoteSessions,
  mediaSessions: new Map(),
  displayConfig: () => ({}),
  registerMedia: async () => 0,
  log: vi.fn()
}

let server: Server
let base = ''

beforeAll(async () => {
  server = createServer(createHttpApp(deps))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  settings.network.remote = { pin: '' }
  settings.display.web.enabled = true
  webOutput = ALLOWED
})

/** Posts a PIN to a gate, from its own address so each test starts with its own tries. */
const tryPin = (path: '/remote/pin' | '/media/pin', pin: string): Promise<Response> =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `pin=${encodeURIComponent(pin)}`,
    redirect: 'manual'
  })

const sessionCookie = (res: Response): string => /as_remote=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? ''

describe('/remote', () => {
  it('stays locked, and says how to unlock it, while no PIN is set', async () => {
    const res = await fetch(`${base}/remote`)
    expect(res.status).toBe(403)
    const page = await res.text()
    expect(page).toContain('Set a remote PIN in Settings → Network on Booth PC.')
    expect(page, 'a locked remote must not carry a token').not.toContain('x-autosermon-remote')
    expect((await tryPin('/remote/pin', '')).status).toBe(403)
  })

  it('asks for the PIN, refuses a wrong one, and opens for the right one', async () => {
    settings.network.remote = { pin: '2468' }
    const gate = await (await fetch(`${base}/remote`)).text()
    expect(gate).toContain('action="/remote/pin"')
    expect(gate, 'the gate must not carry a token').not.toContain('x-autosermon-remote')
    expect(gate, 'a PIN can be up to eight digits').not.toContain('4-digit')

    const wrong = await tryPin('/remote/pin', '1111')
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie'), 'a wrong PIN must not hand out a session').toBeNull()

    const right = await tryPin('/remote/pin', '2468')
    expect(right.status).toBe(303)
    const token = sessionCookie(right)
    expect(token).not.toBe('')

    const page = await (await fetch(`${base}/remote`, { headers: { cookie: `as_remote=${token}` } })).text()
    expect(page).toContain('x-autosermon-remote')
    expect(page).toContain(token)

    // The session drives what the remote drives.
    const before = cleared
    const clear = await fetch(`${base}/api/v1/output/clear`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-autosermon-remote': token },
      body: '{}'
    })
    expect(clear.status).toBe(200)
    expect(cleared).toBe(before + 1)
  })

  it('refuses a made-up session, and ends every session when the PIN changes', async () => {
    settings.network.remote = { pin: '2468' }
    const made = await fetch(`${base}/api/v1/output/clear`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-autosermon-remote': 'not-a-session' },
      body: '{}'
    })
    expect(made.status).toBe(401)

    const token = sessionCookie(await tryPin('/remote/pin', '2468'))
    settings.network.remote = { pin: '97531' }
    const stale = await fetch(`${base}/api/v1/output/clear`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-autosermon-remote': token },
      body: '{}'
    })
    expect(stale.status, 'a phone paired with the old PIN must not keep control').toBe(401)
    const back = await (await fetch(`${base}/remote`, { headers: { cookie: `as_remote=${token}` } })).text()
    expect(back).toContain('action="/remote/pin"')
  })

  it('stops answering PINs after a handful of wrong ones', async () => {
    settings.network.remote = { pin: '8642' }
    const statuses: number[] = []
    for (let i = 0; i < 8; i++) statuses.push((await tryPin('/remote/pin', String(1000 + i))).status)
    expect(statuses).toContain(429)
    expect((await tryPin('/remote/pin', '8642')).status, 'not even the right one, until the wait is over').toBe(429)
  })
})

describe('/display', () => {
  it('shows the display on a plan that includes it', async () => {
    const res = await fetch(`${base}/display`)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('id="stage"')
  })

  it('says it is not included, instead of serving it, on a plan that does not', async () => {
    webOutput = REFUSED
    const res = await fetch(`${base}/display`)
    expect(res.status).toBe(403)
    const page = await res.text()
    expect(page).toContain('Web output is included with Standard.')
    expect(page).not.toContain('id="stage"')

    const index = await (await fetch(`${base}/`)).text()
    expect(index, 'the start page must not link to a page that is refused').not.toContain('href="/display"')
    expect(index).toContain('Web output is included with Standard.')
  })

  it('says it is off, instead of serving it, while the Web display switch is off — even on a plan that includes it', async () => {
    settings.display.web.enabled = false
    const res = await fetch(`${base}/display`)
    expect(res.status).toBe(403)
    const page = await res.text()
    expect(page).toContain('The web display is off.')
    expect(page).not.toContain('id="stage"')

    const index = await (await fetch(`${base}/`)).text()
    expect(index, 'the start page must not link to a page the switch has turned off').not.toContain('href="/display"')
    expect(index).toContain('The web display is off.')

    // The same server still answers everything the switch does not name.
    settings.network.remote = { pin: '2468' }
    const remote = await (await fetch(`${base}/remote`)).text()
    expect(remote, 'Remote must keep answering its own PIN gate while only the display is off').toContain('action="/remote/pin"')
  })
})
