/**
 * Display copies of huge pictures, as the media store makes and hands them
 * out. A 6000x4000 photo is 96 MB of pixels in every screen's window, decoded
 * by each at once, and took up to a second to show; the screens now show a
 * lighter copy that still covers twice their size. What is pinned here:
 *
 *  - a picture much larger than the screens need gets a copy in the media
 *    folder's display folder, and media:urls, media:url and the LAN's
 *    playbackFile name it; the original stays for everything else;
 *  - the screens are handed a copy only once its picture is not up, so a
 *    background is never swapped for another file in front of the audience;
 *  - a picture that needs none, or cannot be drawn, or moves, is noted and
 *    never decoded again; copies on disk are used from launch, and those of
 *    pictures gone are tidied;
 *  - deleting a picture deletes its copies, and the window failing again and
 *    again stops the copies for the session;
 *  - a copy being drawn is given up on at once when its picture is deleted
 *    or its window crashes, not a minute later.
 *
 * The hidden window is faked: what it is asked to run, and what it answers.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaAsset, ProgramState, Settings } from '../../src/shared/types'

/** The copier's window as the test sees it: the scripts it ran, and what it says to the next. */
const fake = vi.hoisted(() => ({
  scripts: [] as string[],
  answer: (() => null) as (script: string) => unknown,
  serve: null as ((url: string) => Response | Promise<Response>) | null,
  windows: 0
}))

vi.mock('electron', () => ({
  BrowserWindow: class {
    private gone = false
    private destroyed = new Set<() => void>()
    webContents = {
      setAudioMuted: () => undefined,
      setFrameRate: () => undefined,
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      once: (event: string, fn: () => void) => {
        if (event === 'destroyed') this.destroyed.add(fn)
      },
      removeListener: (event: string, fn: () => void) => {
        if (event === 'destroyed') this.destroyed.delete(fn)
      },
      isDestroyed: () => this.gone,
      getOSProcessId: () => 0,
      executeJavaScript: async (script: string) => {
        fake.scripts.push(script)
        return fake.answer(script)
      }
    }
    constructor() {
      fake.windows += 1
    }
    isDestroyed(): boolean {
      return this.gone
    }
    destroy(): void {
      this.gone = true
      // Said, as Electron does; a script still running in it is never answered here.
      for (const fn of [...this.destroyed]) fn()
      this.destroyed.clear()
    }
    async loadURL(): Promise<void> {}
  },
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: () => undefined,
      protocol: {
        isProtocolHandled: () => fake.serve !== null,
        unhandle: () => {
          fake.serve = null
        },
        handle: (_scheme: string, fn: (request: { url: string }) => Response | Promise<Response>) => {
          if (fake.serve) throw new Error('the scheme is handled already')
          fake.serve = (url) => fn({ url })
        }
      }
    })
  },
  net: { fetch: async (url: string) => new Response(`file ${url}`) },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
  shell: {
    showItemInFolder: () => undefined,
    // The Recycle Bin: what goes in it is gone from the folder.
    trashItem: async (path: string) => (await import('node:fs')).rmSync(path, { recursive: true })
  }
}))

const mediaModule = (await import('../../src/main/services/media')).default
const { mediaStore } = await import('../../src/main/services/media')

type Handler = (...args: unknown[]) => Promise<unknown>

const BIG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const SMALL = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const THEMED = 'cccccccccccccccccccccccccccccccc'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46])

/** The start of a PNG of this size, still or (with an acTL chunk) animated. */
const pngOf = (width: number, height: number, animated = false): Buffer => {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(animated ? [chunk('acTL', Buffer.alloc(8))] : []),
    chunk('IDAT', Buffer.from('pixels')),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const picture = (id: string, width: number, height: number, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  name: `${id}.jpg`,
  kind: 'image',
  file: `${id}.jpg`,
  mime: 'image/jpeg',
  size: 10,
  width,
  height,
  tags: [],
  createdAt: 1,
  internal: true,
  ...extra
})

const copyOf = (text: string): { width: number; height: number; data: string } => ({
  width: 3840,
  height: 2560,
  data: `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`
})

let dir = ''
let handlers: Map<string, Handler>
let changes: string[][]
let settings: Settings
let program: Pick<ProgramState, 'content' | 'media' | 'props' | 'messages' | 'audio'>
let themes: unknown[]

const call = <T>(key: string, ...args: unknown[]): Promise<T> => handlers.get(key)!(...args) as Promise<T>
const store = () => mediaStore()! as ReturnType<typeof mediaStore> & { startCopies: () => void; remove: (id: string) => Promise<void> }
const urls = (): Promise<Record<string, string>> => call<Record<string, string>>('media:urls')
const display = (...parts: string[]): string => join(dir, 'display', ...parts)
const original = (id: string): string => `asset://media/${id}.jpg`
const copied = (id: string, ext = 'jpg'): string => `asset://media/display/${id}-2160.${ext}`

/**
 * Lets the store's file work and timers run until `done` holds: timers for
 * up to `ms`, and the disk for a few real seconds, which a machine running
 * every test at once needs.
 */
const until = async (done: () => boolean, ms = 3000): Promise<void> => {
  const deadline = Date.now() + 4000
  for (let waited = 0; !done() && (waited < ms || Date.now() < deadline); ) {
    await new Promise((r) => setImmediate(r))
    if (waited < ms) {
      await vi.advanceTimersByTimeAsync(10)
      waited += 10
    }
  }
  expect(done()).toBe(true)
}

/**
 * Past the moment the copies made are handed out, with the file work that
 * leads to it let run on the way. With `done`, again until it holds, for a few
 * real seconds: a busy runner's disk can show a copy before it says it wrote it.
 */
const released = async (done?: () => Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + 4000
  do {
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setImmediate(r))
      await vi.advanceTimersByTimeAsync(100)
    }
  } while (done && !(await done()) && Date.now() < deadline)
}

const register = async (): Promise<void> => {
  await mediaModule.register({
    paths: { media: dir },
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: (event: { type: string; collections?: string[] }) => {
      if (event.type === 'library:changed') changes.push(event.collections ?? [])
    },
    toast: () => undefined,
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    services: {
      program: { state: () => program },
      library: {
        assetHolders: () => ({ items: [], themes, props: [], messageThemes: [], macros: [], timers: [] }),
        takePurgedAssets: () => []
      }
    },
    mainWindow: () => null,
    projectionWindow: () => null
  } as never)
}

/** A media.json with these pictures, and their files: a JPEG's start unless `files` says otherwise. */
const writeIndex = (assets: MediaAsset[], files: Record<string, Buffer> = {}): void => {
  for (const a of assets) writeFileSync(join(dir, a.file), files[a.id] ?? JPEG)
  writeFileSync(join(dir, 'media.json'), JSON.stringify({ version: 3, assets, folders: [] }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  dir = mkdtempSync(join(tmpdir(), 'autosermon-display-'))
  handlers = new Map()
  changes = []
  settings = { display: { videoPlayback: 'auto' } } as Settings
  program = { content: null, media: null, props: [], messages: [], audio: null }
  themes = []
  fake.scripts = []
  fake.answer = () => copyOf('copy')
  fake.serve = null
})

afterEach(async () => {
  await mediaModule.dispose?.()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('display copies of huge pictures', () => {
  it('hands the screens a lighter copy of a huge picture, and keeps the original for everything else', async () => {
    writeIndex([picture(BIG, 6000, 4000), picture(SMALL, 1920, 1080)])
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${BIG}-2160.jpg`)))

    // Drawn from the original, to cover 3840x2160, as a JPEG.
    expect(fake.scripts).toHaveLength(1)
    expect(fake.scripts[0]).toContain(JSON.stringify(original(BIG)))
    expect(fake.scripts[0]).toContain('3840/w,2160/h')
    expect(fake.scripts[0]).toContain('"image/jpeg"')
    expect(readFileSync(display(`${BIG}-2160.jpg`), 'utf8')).toBe('copy')

    await released(async () => (await urls())[BIG] === copied(BIG))
    expect((await urls())[BIG]).toBe(copied(BIG))
    expect(await call('media:url', BIG)).toBe(copied(BIG))
    expect(store().playbackFile(store().get(BIG)!)).toBe(`display/${BIG}-2160.jpg`)
    expect(changes).toContainEqual(['media'])
    // Small enough already: as it is, and never drawn.
    expect((await urls())[SMALL]).toBe(original(SMALL))
    expect(existsSync(display(`${SMALL}-2160.jpg`))).toBe(false)

    // The original is the file: for export, documents and backups.
    expect((await store().bytes(BIG))?.bytes).toEqual(JPEG)
    expect(store().absPath(store().get(BIG)!)).toBe(join(dir, `${BIG}.jpg`))

    // Original asked for in Settings: the original.
    settings = { display: { videoPlayback: 'original' } } as Settings
    expect((await urls())[BIG]).toBe(original(BIG))
  })

  it('serves the copier’s window its page and the one picture being copied, nothing else', async () => {
    let served: Response | null = null
    fake.answer = () => {
      // Asked for while the copy is drawn, from inside the window.
      void Promise.resolve(fake.serve!(original(BIG))).then((r) => (served = r))
      return copyOf('copy')
    }
    writeIndex([picture(BIG, 6000, 4000), picture(SMALL, 1920, 1080)])
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${BIG}-2160.jpg`)) && served !== null)
    expect(await served!.text()).toContain(`${BIG}.jpg`)

    const page = await fake.serve!('asset://media/.display-copier.html')
    expect(page.headers.get('content-type')).toContain('text/html')
    // Between copies, nothing; and never another file.
    expect((await fake.serve!(original(BIG))).status).toBe(403)
    expect((await fake.serve!(original(SMALL))).status).toBe(403)
  })

  it('still reads the picture it copies after its window was closed for being idle, and in a store opened again', async () => {
    const reads: number[] = []
    fake.answer = (script) => {
      const src = /fetch\("([^"]+)"\)/.exec(script)?.[1] ?? ''
      void Promise.resolve(fake.serve!(src)).then((r) => reads.push(r.status))
      return copyOf('copy')
    }
    writeIndex([picture(BIG, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => reads.length === 1)
    // Idle long enough for its window to close; then a picture comes in.
    await vi.advanceTimersByTimeAsync(30_000)
    const file = join(dir, 'import', 'Later.png')
    mkdirSync(join(dir, 'import'))
    writeFileSync(file, pngOf(6000, 4000))
    await store().importPaths([file], { internal: true })
    await until(() => reads.length === 2)
    expect(reads).toEqual([200, 200])

    // The app's next store, in the same process: the window's session answers for the new one.
    await mediaModule.dispose?.()
    const THIRD = 'dddddddddddddddddddddddddddddddd'
    writeIndex([picture(BIG, 6000, 4000), picture(THIRD, 6000, 4000)])
    reads.length = 0
    await register()
    store().startCopies()
    await until(() => reads.length === 1)
    expect(reads).toEqual([200])
    await until(() => existsSync(display(`${THIRD}-2160.jpg`)))
  })

  it('holds a copy while its picture is up, and hands it out once it comes down', async () => {
    program = { ...program, media: { type: 'image', value: '', assetId: BIG } }
    writeIndex([picture(BIG, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${BIG}-2160.jpg`)))
    await released()
    // Up on the screens: still the original, which they are showing.
    expect((await urls())[BIG]).toBe(original(BIG))
    expect(changes).toEqual([])

    program = { ...program, media: null }
    await released(async () => (await urls())[BIG] === copied(BIG))
    expect((await urls())[BIG]).toBe(copied(BIG))
    expect(changes).toEqual([['media']])
  })

  it('holds a theme’s picture while anything is up, since it paints behind it', async () => {
    themes = [{ id: 't', background: { type: 'image', value: '', assetId: THEMED } }]
    program = { ...program, content: { type: 'scripture' } as ProgramState['content'] }
    writeIndex([picture(THEMED, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${THEMED}-2160.jpg`)))
    await released()
    expect((await urls())[THEMED]).toBe(original(THEMED))

    program = { ...program, content: null }
    await released(async () => (await urls())[THEMED] === copied(THEMED))
    expect((await urls())[THEMED]).toBe(copied(THEMED))
  })

  it('notes a picture that needs none, or cannot be drawn, and never draws it again', async () => {
    const PORTRAIT = 'dddddddddddddddddddddddddddddddd'
    const BROKEN = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    fake.answer = (script) => (script.includes(PORTRAIT) ? { none: true, width: 4000, height: 6000 } : { error: 'decode' })
    writeIndex([picture(PORTRAIT, 6000, 4000), picture(BROKEN, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${PORTRAIT}-2160.none`)) && existsSync(display(`${BROKEN}-2160.none`)))
    expect((await urls())[PORTRAIT]).toBe(original(PORTRAIT))
    expect(fake.scripts).toHaveLength(2)

    // The next launch reads the notes and draws nothing.
    await mediaModule.dispose?.()
    fake.scripts = []
    await register()
    store().startCopies()
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.scripts).toEqual([])
  })

  it('never draws a picture that moves', async () => {
    const MOVING = 'ffffffffffffffffffffffffffffffff'
    writeIndex([picture(MOVING, 6000, 4000, { mime: 'image/png', file: `${MOVING}.png` })], { [MOVING]: pngOf(6000, 4000, true) })
    await register()
    store().startCopies()
    await until(() => existsSync(display(`${MOVING}-2160.none`)))
    expect(fake.scripts).toEqual([])
  })

  it('uses copies on disk from launch, and tidies those whose picture is gone', async () => {
    writeIndex([picture(BIG, 6000, 4000)])
    mkdirSync(display(), { recursive: true })
    writeFileSync(display(`${BIG}-2160.jpg`), 'made last time')
    writeFileSync(display(`${BIG}-1440.jpg`), 'made at 720p')
    writeFileSync(display(`${SMALL}-2160.jpg`), 'its picture is gone')
    writeFileSync(display(`${BIG}-2160.jpg.part`), 'half')
    await register()
    // Before any copying starts.
    expect((await urls())[BIG]).toBe(copied(BIG))

    store().startCopies()
    await until(() => !existsSync(display(`${SMALL}-2160.jpg`)) && !existsSync(display(`${BIG}-2160.jpg.part`)))
    expect(existsSync(display(`${BIG}-2160.jpg`))).toBe(true)
    // Another size's copy stays, for when Settings asks for it again.
    expect(existsSync(display(`${BIG}-1440.jpg`))).toBe(true)
    settings = { display: { videoPlayback: '720' } } as Settings
    expect((await urls())[BIG]).toBe(`asset://media/display/${BIG}-1440.jpg`)
    expect(fake.scripts).toEqual([])
  })

  it('copies a huge picture as it is imported, and deletes its copies with it', async () => {
    await register()
    store().startCopies()
    await vi.advanceTimersByTimeAsync(100)
    const file = join(dir, 'import', 'Wide.png')
    mkdirSync(join(dir, 'import'))
    writeFileSync(file, pngOf(6000, 4000))
    fake.answer = () => ({ width: 3840, height: 2560, data: `data:image/webp;base64,${Buffer.from('webp').toString('base64')}` })
    const [pic] = await store().importPaths([file], { internal: true })
    expect(pic.width).toBe(6000)
    await until(() => existsSync(display(`${pic.id}-2160.webp`)))
    // A PNG may have transparency, which a WebP keeps.
    expect(fake.scripts[0]).toContain('"image/webp"')
    await released(async () => (await urls())[pic.id] === copied(pic.id, 'webp'))
    expect((await urls())[pic.id]).toBe(`asset://media/display/${pic.id}-2160.webp`)

    await call('media:delete', pic.id, 'file')
    expect(existsSync(display(`${pic.id}-2160.webp`))).toBe(false)
    expect((await urls())[pic.id]).toBeUndefined()
  })

  it('gives up on a copy being drawn when its picture is deleted, without waiting for the window to answer', async () => {
    const NEXT = 'dddddddddddddddddddddddddddddddd'
    // The window never answers for this one: its script is lost when the window is closed on it.
    fake.answer = (script) => (script.includes(BIG) ? new Promise(() => undefined) : copyOf('next'))
    writeIndex([picture(BIG, 6000, 4000), picture(NEXT, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => fake.scripts.length === 1)
    expect(fake.scripts[0]).toContain(BIG)

    let deleted = false
    void call('media:delete', BIG, 'file').then(() => (deleted = true))
    // Well inside the minute a copy may take.
    await until(() => deleted, 2000)
    expect(existsSync(join(dir, `${BIG}.jpg`))).toBe(false)
    expect(existsSync(display(`${BIG}-2160.jpg`))).toBe(false)
    // The next picture is copied in a window of its own.
    await until(() => existsSync(display(`${NEXT}-2160.jpg`)))
    expect(readFileSync(display(`${NEXT}-2160.jpg`), 'utf8')).toBe('next')
  })

  it('moves on at once when the window crashes mid-copy', async () => {
    const NEXT = 'dddddddddddddddddddddddddddddddd'
    let crash: (() => void) | null = null
    fake.answer = (script) => {
      if (!script.includes(BIG)) return copyOf('next')
      // Gone while it drew: what the window's render-process-gone handler does.
      crash = () => (store() as unknown as { copier: { dispose: () => void } }).copier.dispose()
      return new Promise(() => undefined)
    }
    writeIndex([picture(BIG, 6000, 4000), picture(NEXT, 6000, 4000)])
    await register()
    store().startCopies()
    await until(() => crash !== null)
    crash!()
    await until(() => existsSync(display(`${NEXT}-2160.jpg`)), 2000)
    // Not made, and not tried again this session; shown as it is.
    expect(existsSync(display(`${BIG}-2160.jpg`))).toBe(false)
    expect((await urls())[BIG]).toBe(original(BIG))
    expect(fake.scripts.filter((s) => s.includes(BIG))).toHaveLength(1)
  })

  it('stops for the session when the window fails again and again', async () => {
    const ids = ['1', '2', '3', '4'].map((n) => n.repeat(32))
    fake.answer = () => {
      throw new Error('the window could not run')
    }
    writeIndex(ids.map((id) => picture(id, 6000, 4000)))
    await register()
    store().startCopies()
    await until(() => fake.scripts.length >= 3)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.scripts).toHaveLength(3)
    for (const id of ids) expect((await urls())[id]).toBe(original(id))
  })
})
