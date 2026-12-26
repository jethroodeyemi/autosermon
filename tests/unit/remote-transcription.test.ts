/**
 * Remote mode against the hub another AutoSermon really serves.
 *
 * Remote used to dial /transcribe, which no AutoSermon has ever served; the
 * e2e specs passed because their stand-in served /transcribe too. Here the
 * driver meets the real SocketHub (server/sockets.ts) on a real port, speaking
 * the frames index.ts broadcasts, so a mismatch between the two ends fails.
 *
 * And the model choice for a language NVIDIA's pair cannot hear, and removing
 * a downloaded model, which are decisions about files on disk.
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import { SocketHub } from '../../src/main/services/server/sockets'

vi.mock('electron', () => ({ safeStorage: {}, app: { getPath: () => '' } }))
const modes = await import('../../src/main/services/transcription/modes')
const { NVIDIA_DEFAULT, NVIDIA_MODELS, NVIDIA_MULTILINGUAL, componentDir, engineDir, fitsNvidia } = await import(
  '../../src/main/services/transcription/nvidia/install'
)

/* ------------------------------------------------------------ harness */

interface Heard {
  text: string
  final: boolean
  ahead?: boolean
}

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

const settingsWith = (transcription: Partial<ReturnType<typeof defaultSettings>['transcription']>) => {
  const s = defaultSettings()
  s.transcription = { ...s.transcription, ...transcription }
  return s
}

const context = (settings: ReturnType<typeof defaultSettings>, models = ''): ServiceContext =>
  ({
    settings: () => settings,
    toast: () => undefined,
    paths: { models },
    services: {}
  }) as unknown as ServiceContext

/** The hub exactly as server/index.ts builds it, with a hook for "a client subscribed". */
const startHub = async (
  allowTranscript: () => boolean = () => true
): Promise<{ hub: SocketHub; port: number; subscribed: Promise<void> }> => {
  let announce: () => void = () => undefined
  const subscribed = new Promise<void>((resolve) => {
    announce = resolve
  })
  const hub = new SocketHub({
    origin: () => 'remote-desk',
    snapshot: () => {
      announce()
      return { session: null, lines: [] }
    },
    hello: () => ({ app: 'AutoSermon' }),
    allowOrigin: (origin) => !origin,
    allowTranscript,
    allowSyncClients: () => false,
    log: () => undefined
  })
  const http: Server = createServer()
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  hub.attach(http)
  cleanups.push(async () => {
    hub.close()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  })
  return { hub, port: (http.address() as AddressInfo).port, subscribed }
}

/** What server/index.ts `broadcast` puts on the wire for the transcript channel. */
const say = (hub: SocketHub, text: string, final: boolean, ahead = false): void =>
  hub.broadcast('transcript', { state: { text, final, ahead } })

const remoteDriver = async (address: string, heard: Heard[], states: string[] = []) => {
  const host = {
    ctx: context(settingsWith({ mode: 'remote', remoteUrl: address })),
    emitLine: (text: string, final: boolean, _at?: number, _heard?: number, ahead?: boolean) => {
      heard.push({ text, final, ahead })
    },
    setState: (state: string, message?: string) => {
      states.push(message ? `${state}: ${message}` : state)
    }
  }
  const driver = await modes.createDriver('remote', host)
  cleanups.push(() => driver.stop())
  await driver.start()
  return driver
}

const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/* ------------------------------------------------------------ the URL */

describe('remoteWsUrl', () => {
  it('turns what Settings → Network shows into that computer’s /ws hub', () => {
    expect(modes.remoteWsUrl('192.168.1.20:9876')).toBe('ws://192.168.1.20:9876/ws')
    expect(modes.remoteWsUrl('192.168.1.20')).toBe('ws://192.168.1.20:9876/ws')
    expect(modes.remoteWsUrl('http://192.168.1.20:9876')).toBe('ws://192.168.1.20:9876/ws')
    expect(modes.remoteWsUrl('http://192.168.1.20:9876/')).toBe('ws://192.168.1.20:9876/ws')
    expect(modes.remoteWsUrl('https://desk.example:4443')).toBe('wss://desk.example:4443/ws')
    expect(modes.remoteWsUrl('ws://10.0.0.4:5000/ws')).toBe('ws://10.0.0.4:5000/ws')
  })

  it('keeps a port that is the scheme’s own default when one was typed', () => {
    expect(modes.remoteWsUrl('ws://10.0.0.4:80')).toBe('ws://10.0.0.4/ws')
  })

  it('uses another path as typed, and refuses what is not an address', () => {
    expect(modes.remoteWsUrl('ws://10.0.0.20:8080/asr')).toBe('ws://10.0.0.20:8080/asr')
    expect(modes.remoteWsUrl('')).toBe('')
    expect(modes.remoteWsUrl('   ')).toBe('')
    expect(modes.remoteWsUrl('ftp://10.0.0.4')).toBe('')
  })
})

/* ------------------------------------------- the first words of a connection */

/**
 * A server that is not AutoSermon and speaks at once: what it says first goes
 * out in the one packet that opens the socket, as a busy network joins them.
 */
const startEager = async (firstWords: (connection: number) => string) => {
  const sockets: Socket[] = []
  /** Holds the next answers back until it is called. */
  let hold: Promise<void> = Promise.resolve()
  const http = createServer()
  http.on('upgrade', (req, socket: Socket) => {
    sockets.push(socket)
    socket.on('error', () => undefined)
    // Read, so it is noticed when the other end lets go.
    socket.resume()
    const n = sockets.length
    void hold.then(() => {
      const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
      const words = Buffer.from(JSON.stringify({ text: firstWords(n), final: true }))
      socket.write(
        Buffer.concat([
          Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`),
          Buffer.from([0x81, words.length]),
          words
        ])
      )
    })
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => http.close(() => resolve()))
  })
  return {
    url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/asr`,
    sockets,
    holdAnswers: (): (() => void) => {
      let letGo: () => void = () => undefined
      hold = new Promise<void>((resolve) => (letGo = resolve))
      return letGo
    }
  }
}

describe('Remote mode reading a server that speaks as the socket opens', () => {
  it('hears its first words, and again after the connection drops', async () => {
    const server = await startEager((n) => `first words of ${n}`)
    const heard: Heard[] = []
    const states: string[] = []
    await remoteDriver(server.url, heard, states)
    await until(() => heard.length > 0)
    expect(heard.map((h) => h.text)).toEqual(['first words of 1'])
    expect(states, 'words came before it said it was listening').toEqual(['listening'])

    server.sockets[0]!.destroy()
    await until(() => heard.length > 1)
    expect(heard.map((h) => h.text)).toEqual(['first words of 1', 'first words of 2'])
  })

  it('stopped while a dropped connection is being opened again, it hears nothing more and lets the socket go', async () => {
    const server = await startEager((n) => `first words of ${n}`)
    const heard: Heard[] = []
    const states: string[] = []
    const driver = await remoteDriver(server.url, heard, states)
    await until(() => heard.length > 0)
    const answer = server.holdAnswers()
    server.sockets[0]!.destroy()
    await until(() => server.sockets.length > 1)
    await driver.stop()
    states.length = 0
    // An HTTP server's socket stays half open when the other end closes, so its end counts as well.
    const gone = new Promise<void>((resolve) => server.sockets[1]!.once('end', () => resolve()).once('close', () => resolve()))
    answer()
    await gone
    expect(heard).toHaveLength(1)
    expect(states).toEqual([])
  })
})

/* ------------------------------------------------------- the real hub */

describe('Remote mode reading another AutoSermon', () => {
  it('subscribes to the transcript and hears what that computer hears', async () => {
    const { hub, port, subscribed } = await startHub()
    const heard: Heard[] = []
    await remoteDriver(`127.0.0.1:${port}`, heard)
    await subscribed

    say(hub, 'the lord is my', false, true)
    say(hub, 'the lord is my shepherd', true, true)
    await until(() => heard.length === 2)

    expect(heard).toEqual([
      { text: 'the lord is my', final: false, ahead: true },
      { text: 'the lord is my shepherd', final: true, ahead: true }
    ])
  })

  it('does not replay the frame the hub held from before it connected', async () => {
    const { hub, port } = await startHub()
    // Said before this desk connected: the hub answers the subscription with it.
    say(hub, 'said an hour ago', true)
    const heard: Heard[] = []
    await remoteDriver(`127.0.0.1:${port}`, heard)

    // Until the subscription lands, a broadcast reaches nobody; keep saying it.
    await until(() => {
      if (heard.length === 0) say(hub, 'said after connecting', true)
      return heard.length > 0
    })
    expect(heard.map((h) => h.text)).not.toContain('said an hour ago')
    expect(heard[0]).toEqual({ text: 'said after connecting', final: true, ahead: false })
  })

  it('refuses to start, saying what to turn on, when nothing answers', async () => {
    const { port } = await startHub()
    await cleanups.pop()!() // close it again: the port is now known to be free
    await expect(remoteDriver(`127.0.0.1:${port}`, [])).rejects.toThrow(
      /No AutoSermon answered at 127\.0\.0\.1:\d+\. Turn on its local server in Settings → Network/
    )
  })
})

describe('a desk that keeps its transcript back', () => {
  it('is said so, with what to add to the address, instead of listening to nothing', async () => {
    const { hub, port } = await startHub(() => false)
    const heard: Heard[] = []
    const states: string[] = []
    await remoteDriver(`127.0.0.1:${port}`, heard, states)

    await until(() => states.some((s) => s.startsWith('error')))
    expect(states.find((s) => s.startsWith('error'))).toBe(
      'error: That computer needs its API token. Add ?token= and the token to the address.'
    )
    // And nothing it says afterwards is taken for a line.
    say(hub, 'not for you', true)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(heard).toEqual([])
  })

  it('is told by the Test button too, not "connected"', async () => {
    const { port } = await startHub(() => false)
    expect(await modes.testRemote(`127.0.0.1:${port}`)).toEqual({
      ok: false,
      error: 'That computer needs its API token. Add ?token= and the token to the address.'
    })
  })

  it('is read as before once the address carries what it asks for', async () => {
    const { hub, port, subscribed } = await startHub(() => true)
    const heard: Heard[] = []
    const states: string[] = []
    await remoteDriver(`127.0.0.1:${port}/ws?token=abc`, heard, states)
    await subscribed
    say(hub, 'open to you', true)
    await until(() => heard.length === 1)
    expect(states.some((s) => s.startsWith('error'))).toBe(false)
  })
})

describe('testRemote', () => {
  it('connects as Remote mode will', async () => {
    const { port } = await startHub()
    const res = await modes.testRemote(`127.0.0.1:${port}`)
    expect(res.ok).toBe(true)
    expect(typeof res.ms).toBe('number')
  })

  it('says what to do when nothing answers or nothing is entered', async () => {
    const { port } = await startHub()
    await cleanups.pop()!()
    const res = await modes.testRemote(`127.0.0.1:${port}`)
    expect(res).toEqual({ ok: false, error: `No AutoSermon answered at 127.0.0.1:${port}. Turn on its local server in Settings → Network.` })
    expect((await modes.testRemote('')).ok).toBe(false)
  })
})

/* ---------------------------------------------- language and the model */

describe('a language NVIDIA’s pair cannot hear', () => {
  it('is recommended the multilingual pair, or Whisper where that cannot hear it either', () => {
    if (fitsNvidia()) for (const code of ['es', 'pt-BR', 'zh', 'ko']) expect(modes.recommendedLocalModel(undefined, false, code)).toBe(NVIDIA_MULTILINGUAL)
    else expect(modes.recommendedLocalModel(undefined, true, 'es')).toBe('whisper-small')
    expect(modes.recommendedLocalModel(undefined, true, 'sw')).toBe('whisper-small')
    // A regional English is English.
    expect(modes.recommendedLocalModel(undefined, false, 'en-GB')).toBe(modes.recommendedLocalModel(undefined, false, 'en'))
  })

  it('gets the Whisper model that fits, preferring one already installed', () => {
    expect(modes.whisperStandIn([], undefined, 'whisper-small')).toBe('whisper-small')
    expect(modes.whisperStandIn(['whisper-base'], undefined, 'whisper-small')).toBe('whisper-base')
    expect(modes.whisperStandIn(['whisper-base', 'whisper-small'], undefined, 'whisper-small')).toBe('whisper-small')
    // Small measured too slow here, Base recommended: Base.
    const slowSmall = { 'whisper-small': { ms: 20_000, ratio: 0.5, measuredAt: 0 } }
    expect(modes.whisperStandIn(['whisper-base', 'whisper-small'], slowSmall, 'whisper-base')).toBe('whisper-base')
    // Only Small installed, and slow: still Small, rather than nothing.
    expect(modes.whisperStandIn(['whisper-small'], slowSmall, 'whisper-base')).toBe('whisper-small')
  })

  it('runs the multilingual pair once it is installed, and the English one for English', () => {
    expect(modes.pairFor(NVIDIA_DEFAULT, 'es', [NVIDIA_DEFAULT])).toBeNull()
    expect(modes.pairFor(NVIDIA_DEFAULT, 'es', [NVIDIA_DEFAULT, NVIDIA_MULTILINGUAL])).toBe(NVIDIA_MULTILINGUAL)
    expect(modes.pairFor(NVIDIA_DEFAULT, 'sw', [NVIDIA_DEFAULT, NVIDIA_MULTILINGUAL])).toBeNull()
    expect(modes.pairFor(NVIDIA_MULTILINGUAL, 'en', [NVIDIA_MULTILINGUAL])).toBe(NVIDIA_MULTILINGUAL)
    expect(modes.pairFor(NVIDIA_MULTILINGUAL, 'en', [NVIDIA_DEFAULT, NVIDIA_MULTILINGUAL])).toBe(NVIDIA_DEFAULT)
  })

  it('runs one that hears the language in place of the pair, and the pair again for English', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'as-models-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const spanish = context(settingsWith({ localModel: NVIDIA_DEFAULT, language: 'es' }), dir)
    const expected = modes.recommendedLocalModel(undefined, false, 'es')
    expect(await modes.localModelToRun(spanish)).toBe(expected)
    const english = context(settingsWith({ localModel: NVIDIA_DEFAULT, language: 'en-GB' }), dir)
    expect(await modes.localModelToRun(english)).toBe(NVIDIA_DEFAULT)
  })
})

/* ------------------------------------------------------ removing models */

describe('removeLocalModel', () => {
  const models = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'as-models-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    return dir
  }

  it('deletes a Whisper model’s file', async () => {
    const dir = models()
    writeFileSync(join(dir, 'ggml-base.bin'), 'weights')
    writeFileSync(join(dir, 'ggml-base.bin.part'), 'half a download')
    const ctx = context(settingsWith({ localModel: NVIDIA_DEFAULT, language: 'en' }), dir)
    expect(await modes.removeLocalModel(ctx, 'whisper-base')).toEqual({ ok: true })
    expect(existsSync(join(dir, 'ggml-base.bin'))).toBe(false)
    expect(existsSync(join(dir, 'ggml-base.bin.part'))).toBe(false)
  })

  it('refuses the model chosen, the one standing in for it, and the one loaded', async () => {
    const dir = models()
    writeFileSync(join(dir, 'ggml-base.bin'), 'weights')
    writeFileSync(join(dir, 'ggml-small.bin'), 'weights')

    const chosen = context(settingsWith({ localModel: 'whisper-base', language: 'en' }), dir)
    expect((await modes.removeLocalModel(chosen, 'whisper-base')).ok).toBe(false)
    expect(existsSync(join(dir, 'ggml-base.bin'))).toBe(true)

    const spanish = context(settingsWith({ localModel: NVIDIA_DEFAULT, language: 'es' }), dir)
    const standIn = await modes.localModelToRun(spanish)
    expect((await modes.removeLocalModel(spanish, standIn)).ok).toBe(false)

    const loaded = context(settingsWith({ localModel: NVIDIA_DEFAULT, language: 'en' }), dir)
    expect((await modes.removeLocalModel(loaded, 'whisper-small', 'whisper-small')).ok).toBe(false)
    expect(existsSync(join(dir, 'ggml-small.bin'))).toBe(true)
  })

  it('deletes NVIDIA’s model files and keeps its engine library', async () => {
    const dir = models()
    const ctx = context(settingsWith({ localModel: 'whisper-small', language: 'en' }), dir)
    const def = NVIDIA_MODELS[0]
    for (const component of [def.stream, def.settle]) {
      mkdirSync(componentDir(ctx, component), { recursive: true })
      writeFileSync(join(componentDir(ctx, component), 'encoder.int8.onnx'), 'weights')
    }
    mkdirSync(engineDir(ctx), { recursive: true })
    writeFileSync(join(engineDir(ctx), 'marker'), 'engine')

    expect(await modes.removeLocalModel(ctx, def.id)).toEqual({ ok: true })
    expect(existsSync(componentDir(ctx, def.stream))).toBe(false)
    expect(existsSync(componentDir(ctx, def.settle))).toBe(false)
    expect(existsSync(join(engineDir(ctx), 'marker'))).toBe(true)
  })

  it('refuses a model it does not know', async () => {
    const ctx = context(settingsWith({}), models())
    expect(await modes.removeLocalModel(ctx, 'whisper-large')).toEqual({
      ok: false,
      error: 'Unknown speech model "whisper-large".'
    })
  })
})
