/**
 * POST /api/v1/output/message, over a real socket.
 *
 * The endpoint's only check was `str()`, which refuses "" and nothing else —
 * so a script on the church wi-fi posting `{"text":" "}` lit every screen on a
 * space, and took down whatever the congregation was reading to do it, since
 * a message asks for no rank and so is refused by nothing.
 *
 * Driven through the real express app on a real port rather than by calling
 * the handler, because the auth middleware, the JSON body parser and the
 * error handler are all part of what an integration on the LAN meets.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { ProgramContent } from '../../src/shared/types'
import { createHttpApp, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { defaultSettings } from '../../src/shared/defaults'

const TOKEN = 'token-for-the-test'

const settings = defaultSettings()
settings.network.api = { enabled: true, token: TOKEN }

const shown: ProgramContent[] = []

const controls = {
  programState: () => null,
  timerState: () => null,
  show: async (content: ProgramContent) => {
    shown.push(content)
  },
  clear: async () => undefined,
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

const ctx = {
  settings: () => settings,
  services: {}
} as unknown as ServiceContext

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

let server: Server
let base = ''

beforeAll(async () => {
  server = createServer(createHttpApp(deps))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const post = async (text: unknown): Promise<{ status: number; body: { ok?: boolean; error?: string } }> => {
  const res = await fetch(`${base}/output/message`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ text })
  })
  return { status: res.status, body: (await res.json()) as { ok?: boolean; error?: string } }
}

describe('a message the room can read', () => {
  it('puts a real announcement up', async () => {
    shown.length = 0
    const res = await post('Offering is now being taken')
    expect(res.status).toBe(200)
    expect(shown).toEqual([{ type: 'message', text: 'Offering is now being taken' }])
  })

  it('refuses spaces, and does not touch the screens', async () => {
    shown.length = 0
    const res = await post('   ')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('text is required')
    expect(shown).toEqual([])
  })

  it('refuses newlines and tabs the same way', async () => {
    shown.length = 0
    expect((await post('\n\t \r\n')).status).toBe(400)
    expect(shown).toEqual([])
  })

  it('still refuses no text at all, and text that is not text', async () => {
    shown.length = 0
    expect((await post(undefined)).status).toBe(400)
    expect((await post('')).status).toBe(400)
    expect((await post(42)).status).toBe(400)
    expect(shown).toEqual([])
  })

  /*
   * The padding goes, so the two surfaces agree about where the words sit:
   * the browser display turns every newline into a <br> and the projector
   * collapses them, so a message padded top and bottom is laid out one way in
   * the room and another way in a browser.
   */
  it('sends the words without the padding round them', async () => {
    shown.length = 0
    const res = await post('  Offering now  ')
    expect(res.status).toBe(200)
    expect(shown).toEqual([{ type: 'message', text: 'Offering now' }])
  })
})
