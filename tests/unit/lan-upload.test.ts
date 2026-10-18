/**
 * Phone uploads and the files the web display reads.
 *
 * An upload is hashed as it is written, so the library need not read it again;
 * it is announced to the windows as a change to media alone, so they do not
 * reload the whole library once per photo; a phone sending twelve photos is
 * one toast, not twelve. /asset reads one file from the media store rather
 * than a snapshot of the whole library.
 *
 * Through the real express app on a real port, as a phone meets it.
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { MainEvent, MediaAsset } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { createHttpApp, moveUnique, releaseStaged, sweepUploadLeftovers, type Controls, type HttpDeps } from '../../src/main/services/server/http'
import type { SocketHub } from '../../src/main/services/server/sockets'
import { registerUploads, type StagedUpload } from '../../src/main/services/server/uploads'

const root = mkdtempSync(join(tmpdir(), 'as-lan-upload-'))
const mediaDir = join(root, 'media')
mkdirSync(mediaDir)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')

describe('registering staged uploads', () => {
  const asset = (file: string): MediaAsset => ({ id: file.split('.')[0], name: file, file, kind: 'image', mime: 'image/png', size: 1, createdAt: 0 }) as MediaAsset

  it('hands the library the hashes, asks it to move the files, and names media as what changed', async () => {
    const path = join(mediaDir, 'IMG_0100.png')
    writeFileSync(path, 'a picture')
    const importPaths = vi.fn(async () => [asset('abc.png')])
    const flush = vi.fn(async () => undefined)
    const events: MainEvent[] = []
    const added = await registerUploads({ importPaths, flush }, [{ path, sha256: sha('a picture') }], (e) => events.push(e))

    expect(added).toBe(1)
    const [paths, options] = importPaths.mock.calls[0] as unknown as [string[], { hashes: Map<string, string>; move: boolean }]
    expect(paths).toEqual([path])
    expect(options.move).toBe(true)
    expect(options.hashes.get(path)).toBe(sha('a picture'))
    expect(flush).toHaveBeenCalled()
    expect(events).toEqual([{ type: 'library:changed', collections: ['media'] }])
    expect(existsSync(path), 'the staging copy is not left behind').toBe(false)
  })

  it('keeps a staged file that is the library’s own copy, and says nothing when nothing came in', async () => {
    const own = join(mediaDir, 'deadbeef.png')
    writeFileSync(own, 'x')
    const events: MainEvent[] = []
    await registerUploads({ importPaths: async () => [asset('deadbeef.png')], flush: async () => undefined }, [{ path: own, sha256: sha('x') }], (e) => events.push(e))
    expect(existsSync(own)).toBe(true)

    const refused = join(mediaDir, 'broken.png')
    writeFileSync(refused, 'y')
    events.length = 0
    expect(await registerUploads({ importPaths: async () => [], flush: async () => undefined }, [{ path: refused, sha256: sha('y') }], (e) => events.push(e))).toBe(0)
    expect(events).toEqual([])
    expect(existsSync(refused)).toBe(false)
    expect(await registerUploads(null, [{ path: refused, sha256: '' }], (e) => events.push(e))).toBe(0)
  })
})

describe('a name handed to an upload', () => {
  it('is not given to another while the first is still being taken in', async () => {
    const dir = join(root, 'names')
    mkdirSync(dir)
    const part = (n: number): string => {
      const file = join(root, `part-${n}`)
      writeFileSync(file, `picture ${n}`)
      return file
    }
    const first = await moveUnique(dir, part(1), 'IMG_0001.jpg')
    // The library takes the first by rename: its name is free on disk again.
    renameSync(first, join(dir, 'hash.jpg'))
    const second = await moveUnique(dir, part(2), 'IMG_0001.jpg')
    expect(basename(second)).toBe('IMG_0001 (1).jpg')
    releaseStaged([first, second])
    expect(basename(await moveUnique(dir, part(3), 'IMG_0001.jpg'))).toBe('IMG_0001.jpg')
  })
})

describe('an upload cut off part-way', () => {
  it('leaves no half-written file behind once the server starts again, and leaves one still arriving alone', async () => {
    const dir = join(root, 'leftovers')
    mkdirSync(dir)
    const stale = join(dir, '.upload-0b6f2c1e-1111-4a5b-9c3d-2e4f6a8b0c1d.part')
    const arriving = join(dir, '.upload-7d9e1f20-2222-4b6c-8d4e-3f5a7b9c1d2e.part')
    const photo = join(dir, 'IMG_0002.jpg')
    for (const file of [stale, arriving, photo]) writeFileSync(file, 'bytes')
    const old = (Date.now() - 60 * 60_000) / 1000
    utimesSync(stale, old, old)
    utimesSync(photo, old, old)
    expect(await sweepUploadLeftovers(dir)).toBe(1)
    expect(existsSync(stale)).toBe(false)
    expect(existsSync(arriving)).toBe(true)
    expect(existsSync(photo)).toBe(true)
    expect(await sweepUploadLeftovers(join(root, 'no-such-folder'))).toBe(0)
  })
})

describe('the upload route and /asset', () => {
  const settings = defaultSettings()
  settings.network.remoteMedia = { enabled: true, pin: '' }
  const toasts: string[] = []
  const stored = new Map<string, MediaAsset>()
  const snapshot = vi.fn(async () => {
    throw new Error('a picture must not need the whole library')
  })
  const services: Record<string, unknown> = {
    library: { snapshot },
    media: { get: (id: string) => stored.get(id) }
  }
  const ctx = {
    settings: () => settings,
    toast: (_level: string, message: string) => void toasts.push(message),
    paths: { media: mediaDir },
    services
  } as unknown as ServiceContext
  const received: StagedUpload[][] = []
  const deps: HttpDeps = {
    ctx,
    version: '0.0.0-test',
    hub: { clientCount: () => 0 } as unknown as SocketHub,
    controls: {} as Controls,
    addresses: () => ['127.0.0.1'],
    port: () => 0,
    remoteSessions: new Map(),
    mediaSessions: new Map(),
    displayConfig: () => ({}),
    registerMedia: async (files) => {
      received.push(files)
      return files.length
    },
    log: () => undefined
  }

  let server: Server
  let base = ''
  let cookie = ''
  beforeAll(async () => {
    server = createServer(createHttpApp(deps))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const signedIn = await fetch(`${base}/media/pin`, { method: 'POST', redirect: 'manual' })
    cookie = /as_media=([^;]+)/.exec(signedIn.headers.get('set-cookie') ?? '')?.[1] ?? ''
  })
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  beforeEach(() => {
    toasts.length = 0
    received.length = 0
  })

  const upload = (name: string, bytes: Buffer): Promise<Response> => {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name)
    return fetch(`${base}/media/upload`, { method: 'POST', body: form, headers: { cookie: `as_media=${cookie}` } })
  }

  it('hashes each file as it arrives, and announces a phone’s photos once', async () => {
    expect(cookie).not.toBe('')
    // Larger than one network read, so the hash is taken across several slabs.
    const big = Buffer.alloc(3 * 1024 * 1024 + 17, 7)
    big.write('the end', big.length - 7)
    const small = Buffer.from('a small picture')
    const sent = await Promise.all([upload('IMG_0200.png', big), upload('IMG_0201.png', small)])
    expect(sent.map((r) => r.status)).toEqual([200, 200])

    const staged = received.flat()
    expect(staged).toHaveLength(2)
    for (const file of staged) {
      const bytes = readFileSync(file.path)
      expect(file.sha256, basename(file.path)).toBe(sha(bytes))
    }
    expect(staged.map((file) => readFileSync(file.path).length).sort((a, b) => a - b)).toEqual([small.length, big.length])

    expect(toasts, 'not one per file').toEqual([])
    await vi.waitFor(() => expect(toasts).toEqual(['Received 2 files over the network.']), { timeout: 3000 })
  })

  it('serves a file from the media store without a library snapshot', async () => {
    writeFileSync(join(mediaDir, 'p1.png'), 'picture bytes')
    stored.set('p1', { id: 'p1', name: 'Welcome.png', file: 'p1.png', kind: 'image', mime: 'image/png', size: 13, createdAt: 0 } as MediaAsset)
    const got = await fetch(`${base}/asset/p1`)
    expect(got.status).toBe(200)
    expect(await got.text()).toBe('picture bytes')
    expect((await fetch(`${base}/asset/nothing`)).status).toBe(404)
    expect(snapshot).not.toHaveBeenCalled()

    stored.set('away', { id: 'away', name: 'Away.png', file: '../outside.png', kind: 'image', mime: 'image/png', size: 1, createdAt: 0 } as MediaAsset)
    expect((await fetch(`${base}/asset/away`)).status, 'never outside the media folder').toBe(403)

    delete services.media
    expect((await fetch(`${base}/asset/p1`)).status).toBe(503)
  })
})
