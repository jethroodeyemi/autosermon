/**
 * The small rules the LAN server and the settings store hold, pinned where
 * they are decided: how many a caller may ask for, how long a phone stays
 * signed in, what a PIN is, two phones sending one file name, and what a
 * settings file may hold in a list.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '../../src/shared/defaults'
import type { Settings } from '../../src/shared/types'

vi.mock('electron', () => ({
  dialog: {},
  safeStorage: { isEncryptionAvailable: () => false }
}))

import {
  SESSION_MS,
  countOf,
  hostOf,
  isListedPeer,
  mediaSessionValid,
  moveUnique,
  remoteSessionValid,
  type Sessions
} from '../../src/main/services/server/http'
import { SocketHub } from '../../src/main/services/server/sockets'
import { initSettings } from '../../src/main/services/settings'

const withPins = (remote: string, media: string): Settings => {
  const s = defaultSettings()
  s.network.remote = { pin: remote }
  s.network.remoteMedia = { enabled: true, pin: media }
  return s
}

describe('how many a caller asks for', () => {
  it('is a whole number from 1 up to the most there is', () => {
    expect(countOf('3', 25, 100)).toBe(3)
    expect(countOf('2.9', 25, 100)).toBe(2)
    expect(countOf('100000', 25, 100)).toBe(100)
  })

  it('is the usual number for zero, a negative, text or nothing — never a slice from the other end', () => {
    for (const raw of ['-5', '0', '-0.5', 'many', '', 'NaN', 'Infinity', undefined]) {
      expect(countOf(raw, 25, 100), `limit=${raw}`).toBe(25)
    }
  })
})

describe('a phone staying signed in', () => {
  const now = 1_700_000_000_000

  it('ends when its cookie would have: the server forgets it too', () => {
    const sessions: Sessions = new Map([['tok', { pin: '4821', at: now }]])
    const settings = withPins('4821', '')
    expect(remoteSessionValid(sessions, 'tok', settings, now + SESSION_MS - 1)).toBe(true)
    expect(remoteSessionValid(sessions, 'tok', settings, now + SESSION_MS)).toBe(false)
    expect(sessions.has('tok'), 'an old sign-in is dropped, not kept').toBe(false)
  })

  it('ends when the PIN it was given for is changed or removed', () => {
    const sessions: Sessions = new Map([['tok', { pin: '4821', at: now }]])
    expect(remoteSessionValid(sessions, 'tok', withPins('9999', ''), now)).toBe(false)
    expect(remoteSessionValid(sessions, 'tok', withPins('', ''), now)).toBe(false)
    expect(remoteSessionValid(sessions, undefined, withPins('4821', ''), now)).toBe(false)
    expect(remoteSessionValid(sessions, 'tok', withPins('4821', ''), now)).toBe(true)
  })

  it('is tied to the upload PIN on the upload page, which a PIN change ends', () => {
    const sessions: Sessions = new Map([['tok', { pin: '3377', at: now }]])
    expect(mediaSessionValid(sessions, 'tok', withPins('', '3377'), now)).toBe(true)
    expect(mediaSessionValid(sessions, 'tok', withPins('', '1111'), now), 'the PIN was changed').toBe(false)
    expect(mediaSessionValid(sessions, undefined, withPins('', '3377'), now), 'no cookie, PIN set').toBe(false)
    expect(mediaSessionValid(sessions, 'tok', withPins('', '3377'), now + SESSION_MS)).toBe(false)
  })

  it('needs nothing on the upload page when no upload PIN is set, and the remote PIN is not that PIN', () => {
    expect(mediaSessionValid(new Map(), undefined, withPins('4821', ''), now)).toBe(true)
    const remoteOnly: Sessions = new Map([['tok', { pin: '4821', at: now }]])
    expect(mediaSessionValid(remoteOnly, 'tok', withPins('4821', '3377'), now), 'a remote sign-in is not an upload one').toBe(false)
  })
})

describe('which machines are listed peers', () => {
  it('compares the address and nothing else about it', () => {
    expect(hostOf('::ffff:192.168.1.20')).toBe('192.168.1.20')
    expect(hostOf('192.168.1.20:9876')).toBe('192.168.1.20')
    expect(hostOf('http://Booth.local:9876/ws')).toBe('booth.local')
    expect(hostOf('::1')).toBe('127.0.0.1')
    expect(hostOf('[::1]:9876')).toBe('127.0.0.1')
    expect(hostOf('[::ffff:10.0.0.4]:9876')).toBe('10.0.0.4')
    expect(hostOf('fe80::1')).toBe('fe80::1')
    expect(hostOf(42)).toBe('')
  })

  it('lists nobody for an entry that is not text, and never throws for one', () => {
    expect(isListedPeer('::ffff:10.0.0.4', ['10.0.0.9:9876', '10.0.0.4:9876'])).toBe(true)
    expect(isListedPeer('10.0.0.5', ['10.0.0.9', 7, null, {}])).toBe(false)
    expect(isListedPeer('10.0.0.5', 'not a list')).toBe(false)
    expect(isListedPeer('', [''])).toBe(false)
  })
})

describe('two phones sending the same file name at once', () => {
  const root = mkdtempSync(join(tmpdir(), 'as-upload-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('both keep their picture', async () => {
    const media = join(root, 'media')
    const staging = join(root, 'staging')
    mkdirSync(media)
    mkdirSync(staging)
    const files: string[] = []
    for (let i = 0; i < 6; i++) {
      const file = join(staging, `part-${i}`)
      writeFileSync(file, `picture ${i}`)
      files.push(file)
    }
    const landed = await Promise.all(files.map((file) => moveUnique(media, file, 'IMG_0001.jpg')))

    expect(new Set(landed).size, 'each upload has a place of its own').toBe(6)
    expect(readdirSync(media).sort()).toEqual([
      'IMG_0001 (1).jpg',
      'IMG_0001 (2).jpg',
      'IMG_0001 (3).jpg',
      'IMG_0001 (4).jpg',
      'IMG_0001 (5).jpg',
      'IMG_0001.jpg'
    ])
    expect(landed.map((path) => readFileSync(path, 'utf8')).sort()).toEqual(
      files.map((_, i) => `picture ${i}`)
    )
  })
})

describe('what a settings file may hold', () => {
  const root = mkdtempSync(join(tmpdir(), 'as-settings-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const profile = async (): Promise<Awaited<ReturnType<typeof initSettings>>> => {
    const paths = {
      root,
      library: join(root, 'library'),
      media: join(root, 'media'),
      bibles: join(root, 'bibles'),
      transcripts: join(root, 'transcripts'),
      recordings: join(root, 'recordings'),
      trash: join(root, 'trash'),
      models: join(root, 'models'),
      logs: join(root, 'logs'),
      settingsFile: join(root, 'settings.json')
    }
    for (const dir of Object.values(paths)) if (!dir.endsWith('.json')) mkdirSync(dir, { recursive: true })
    return initSettings(paths)
  }

  it('lists of text hold text, and a value that is not a list is the empty one', async () => {
    const store = await profile()
    const after = await store.patch({
      network: { syncPeers: ['10.0.0.4:9876', 5, null, { host: 'x' }] },
      bible: { starred: ['KJV', 7] }
    })
    expect(after.network.syncPeers).toEqual(['10.0.0.4:9876'])
    expect(after.bible.starred).toEqual(['KJV'])

    const notLists = await store.patch({ network: { syncPeers: 'booth.local' }, midi: { bindings: 'oops' } })
    expect(notLists.network.syncPeers).toEqual([])
    expect(notLists.midi.bindings, 'a page that maps over it must still have a list').toEqual([])
  })

  it('a phone PIN is 4 to 8 digits whoever sets it', async () => {
    const store = await profile()
    expect((await store.patch({ network: { remote: { pin: '4821' } } })).network.remote.pin).toBe('4821')
    expect((await store.patch({ network: { remote: { pin: '12ab-34' } } })).network.remote.pin, 'only digits').toBe('1234')
    expect((await store.patch({ network: { remote: { pin: '1234567890' } } })).network.remote.pin, 'at most eight').toBe('12345678')
    expect((await store.patch({ network: { remote: { pin: '12' } } })).network.remote.pin, 'too short keeps the one it had').toBe('12345678')
    expect((await store.patch({ network: { remote: { pin: 'abc' } } })).network.remote.pin, 'no digits at all is no PIN').toBe('')
    await store.patch({ network: { remote: { pin: '4821' } } })
    expect((await store.patch({ network: { remote: { pin: '' } } })).network.remote.pin, 'cleared on purpose').toBe('')

    expect((await store.patch({ network: { remoteMedia: { pin: '33x7' } } })).network.remoteMedia.pin).toBe('337')
  })

  it('the web display port is the server port, whichever one is set', async () => {
    const store = await profile()
    // The assistant's "display.web.port" and a patch from the Network page both land.
    const web = await store.patch({ display: { web: { port: 20_196 } } })
    expect(web.network.port, 'the server listens on network.port, so a web port alone must move it').toBe(20_196)
    expect(web.display.web.port).toBe(20_196)

    const server = await store.patch({ network: { port: 20_197 } })
    expect(server.display.web.port, 'the web port follows the server').toBe(20_197)

    // Both sent together, as the two pages do, agree.
    const both = await store.patch({ network: { port: 20_198 }, display: { web: { port: 20_198 } } })
    expect([both.network.port, both.display.web.port]).toEqual([20_198, 20_198])

    // Another web setting does not disturb either.
    const other = await store.patch({ display: { web: { outputId: null } } })
    expect([other.network.port, other.display.web.port]).toEqual([20_198, 20_198])

    // A port out of range is held at the limit on both.
    const high = await store.patch({ display: { web: { port: 70_000 } } })
    expect([high.network.port, high.display.web.port]).toEqual([65_535, 65_535])
  })

  it('an imported file is held to the same rules', async () => {
    const store = await profile()
    const next = defaultSettings()
    ;(next.network as unknown as Record<string, unknown>).syncPeers = [1, 'edge.local']
    next.network.remote = { pin: '7' }
    const after = await store.replace(next)
    expect(after.network.syncPeers).toEqual(['edge.local'])
    expect(after.network.remote.pin, 'a PIN of one digit is not a PIN').toBe('')
  })
})

describe('who the live feed is for', () => {
  let http: Server
  let hub: SocketHub
  let port = 0
  const open: WebSocket[] = []

  beforeAll(async () => {
    hub = new SocketHub({
      origin: () => 'desk',
      snapshot: (channel) => ({ channel }),
      hello: () => ({ hello: true }),
      allowOrigin: (origin, host) => !origin || origin === `http://${host}`,
      allowTranscript: (caller) => caller.token === 'good',
      allowSyncClients: () => true,
      log: () => undefined
    })
    http = createServer((_req, res) => res.end('ok'))
    hub.attach(http)
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    port = (http.address() as AddressInfo).port
  })

  afterAll(async () => {
    for (const socket of open) socket.terminate()
    hub.close()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  })

  type Frame = { ch: string; data: unknown }

  /** A client that has connected and subscribed, with every frame it was sent. */
  async function listen(query: string, headers: Record<string, string> = {}): Promise<Frame[]> {
    const frames: Frame[] = []
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`, { headers })
    open.push(socket)
    socket.on('message', (raw) => frames.push(JSON.parse(raw.toString())))
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve())
      socket.once('error', reject)
    })
    socket.send(JSON.stringify({ sub: ['program', 'transcript'] }))
    await new Promise((resolve) => setTimeout(resolve, 250))
    return frames
  }

  it('gives the transcript to a caller that has the token and says so to one that has not', async () => {
    const trusted = await listen('?token=good')
    expect(trusted.map((f) => f.ch).sort()).toEqual(['hello', 'program', 'transcript'])

    const stranger = await listen('')
    const channels = stranger.map((f) => f.ch)
    expect(channels, 'the slides still come').toContain('program')
    expect(channels, 'the sermon does not').not.toContain('transcript')
    const told = stranger.find((f) => f.ch === 'hello' && (f.data as { denied?: string[] }).denied)
    expect((told?.data as { denied: string[] }).denied).toEqual(['transcript'])

    const wrong = await listen('?token=guess')
    expect(wrong.map((f) => f.ch)).not.toContain('transcript')

    // Nothing sent later reaches the one turned away.
    hub.broadcast('transcript', { text: 'the sermon' })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(stranger.some((f) => f.ch === 'transcript')).toBe(false)
    expect(trusted.filter((f) => f.ch === 'transcript').length).toBe(2)
  })

  it('serves a page opened by its own address, and turns away another site', async () => {
    const own = await listen('', { origin: `http://127.0.0.1:${port}` })
    expect(own.length, 'the page the desk itself served').toBeGreaterThan(0)

    await expect(listen('', { origin: 'http://evil.example' })).rejects.toThrow(/403/)
  })

  it('answers an upgrade to any other path instead of leaving it open', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/elsewhere`)
    open.push(socket)
    const error = await new Promise<Error>((resolve) => socket.once('error', resolve))
    expect(error.message).toMatch(/404/)
  })
})
