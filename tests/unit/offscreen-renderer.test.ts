/**
 * The hidden window's picture of a page: all of the page, whatever the screen.
 *
 * Slides are exported by drawing each one in a hidden window of the slide's
 * size and taking a picture of it. On Linux a window larger than the screen
 * was cut to it a moment later, and the picture was of a corner of the slide:
 * 1279 × 1023 for a 4K one. Across two screens, one at 150%, it was as large
 * as the slide and held two thirds of it.
 */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Size {
  width: number
  height: number
}
interface Picture {
  tone: number
  isEmpty: () => boolean
  getSize: () => Size
  toBitmap: () => Buffer
  crop: (area: Size) => Picture
}

const screen = vi.hoisted(() => ({
  /** Pixels to a point. */
  scale: 1,
  /** What a window larger than this becomes, once the screen has answered. */
  cutTo: null as { width: number; height: number } | null,
  /** Whether the window hears of that; one that does not goes on saying the size it was given. */
  told: true,
  /** What the window says of itself, whatever it is given. */
  says: null as { width: number; height: number } | null,
  /** Whether the page gets the size its window is given after that. */
  yields: true,
  /** The grey of each picture in turn; the last one goes on. */
  tones: [200],
  taken: 0,
  given: [] as string[]
}))

const picture = (size: Size, tone: number): Picture => ({
  tone,
  isEmpty: () => size.width === 0,
  getSize: () => size,
  // As large as it has to be for its corners to be read.
  toBitmap: () => Buffer.alloc(size.width * size.height * 4, tone),
  crop: ({ width, height }) => picture({ width, height }, tone)
})

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents: EventEmitter & { capturePage?: () => Promise<unknown>; executeJavaScript?: () => Promise<unknown>; setAudioMuted?: () => void } = new EventEmitter()
    /** What the page has to draw on, and what the window believes. */
    private real: Size
    private believes: Size
    private gone = false
    constructor({ width, height }: Size) {
      this.real = { width, height }
      this.believes = this.real
      this.webContents.setAudioMuted = () => undefined
      this.webContents.executeJavaScript = async () => [this.real.width, this.real.height, screen.scale]
      this.webContents.capturePage = async () => {
        const tone = screen.tones[Math.min(screen.taken, screen.tones.length - 1)]
        screen.taken += 1
        return picture({ width: Math.round(this.real.width * screen.scale), height: Math.round(this.real.height * screen.scale) }, tone)
      }
    }
    getContentSize(): number[] {
      const { width, height } = screen.says ?? this.believes
      return [width, height]
    }
    setContentSize(width: number, height: number): void {
      screen.given.push(`${width}x${height}`)
      const [w, h] = this.getContentSize()
      if (w === width && h === height) return
      this.believes = { width, height }
      if (screen.yields) this.real = this.believes
    }
    async loadFile(): Promise<void> {
      // The screen's answer comes while the page loads.
      const cut = screen.cutTo
      if (cut && (this.real.width > cut.width || this.real.height > cut.height)) {
        this.real = cut
        if (screen.told) this.believes = cut
      }
      this.webContents.emit('page-title-updated', {}, 'autosermon-frame:ready:')
    }
    async loadURL(): Promise<void> {}
    isDestroyed(): boolean {
      return this.gone
    }
    destroy(): void {
      this.gone = true
    }
  },
  dialog: {},
  nativeImage: {},
  shell: {}
}))

const { OffscreenRenderer, holdsPage } = await import('../../src/main/services/media')

let renderer: InstanceType<typeof OffscreenRenderer>
const draw = (width: number, height: number) => renderer.grab('<!doctype html>', width, height, 1000)
const sizeOf = (got: Awaited<ReturnType<typeof draw>>): Size | string => (got.ok ? got.image.getSize() : got.reason)

beforeEach(() => {
  Object.assign(screen, { scale: 1, cutTo: null, told: true, says: null, yields: true, tones: [200], taken: 0, given: [] })
  renderer = new OffscreenRenderer()
})
afterEach(() => renderer.dispose())

describe('a picture of a page', () => {
  it('is taken once where the window has its size', async () => {
    expect(sizeOf(await draw(1920, 1080))).toEqual({ width: 1920, height: 1080 })
    expect(screen.taken).toBe(1)
    expect(screen.given).toEqual([])
  })

  it('is of all of it when the window was cut to the screen after it was given its size', async () => {
    screen.cutTo = { width: 1279, height: 1023 }
    expect(sizeOf(await draw(3840, 2160))).toEqual({ width: 3840, height: 2160 })
    expect(screen.given).toEqual(['3840x2160'])
  })

  it('is taken again once the rest of the page has been drawn', async () => {
    screen.cutTo = { width: 1279, height: 1023 }
    screen.tones = [200, 90, 201]
    const got = await draw(3840, 2160)
    expect(got.ok && (got.image as unknown as Picture).tone).toBe(201)
  })

  it('is of all of it when the window says it has the size already', async () => {
    // As measured on Linux: given the size it says it has, a window does nothing.
    screen.cutTo = { width: 1279, height: 1023 }
    screen.told = false
    expect(sizeOf(await draw(1920, 1080))).toEqual({ width: 1920, height: 1080 })
    expect(screen.given.at(-1)).toBe('1920x1080')
  })

  it('is not given at all when the window never takes its size', async () => {
    screen.cutTo = { width: 1279, height: 1023 }
    screen.yields = false
    expect(await draw(3840, 2160)).toEqual({ ok: false, reason: 'timeout' })
  })

  it('is at the screen’s scale, and taken once there too', async () => {
    screen.scale = 1.5
    expect(sizeOf(await draw(1920, 1080))).toEqual({ width: 2880, height: 1620 })
    expect(screen.taken).toBe(1)
  })

  it('is of all of it across two screens, where a part of it has as many pixels', async () => {
    // One at 150% and one at 100%, as measured: 3842 × 2162, of a page with 2561 × 1441 to draw on.
    screen.scale = 1.5
    screen.cutTo = { width: 2561, height: 1441 }
    screen.says = { width: 2560, height: 1440 }
    expect(sizeOf(await draw(3840, 2160))).toEqual({ width: 5760, height: 3240 })
    // When it was made, and once more.
    expect(screen.given).toEqual(['3840x2160', '3840x2160'])
  })

  it('is the next one when the first is black, at the same size', async () => {
    screen.tones = [0, 180]
    const got = await draw(1920, 1080)
    expect(got.ok && got.blank).toBe(false)
    expect(got.ok && (got.image as unknown as Picture).tone).toBe(180)
  })
})

describe('whether a picture is of a whole page', () => {
  it.each([
    ['at its size', [1920, 1080], [1920, 1080, 1], [1920, 1080], true],
    ['at 150%', [2880, 1620], [1920, 1080, 1.5], [1920, 1080], true],
    ['at 125%, rounded', [1708, 960], [1366, 768, 1.25], [1366, 768], true],
    ['as large as the screen, a pixel smaller on Linux', [1279, 1023], [1279, 1023, 1], [1280, 1024], true],
    ['cut to a small screen', [1279, 1023], [1279, 1023, 1], [3840, 2160], false],
    ['two thirds of it, at 150%', [3842, 2162], [2561, 1441, 1.5], [3840, 2160], false],
    ['from before the window had its size', [3842, 2162], [3840, 2160, 1.5], [3840, 2160], false],
    ['48 pixels short, for a taskbar', [1920, 1032], [1920, 1032, 1], [1920, 1080], false],
    ['with room to spare', [1920, 1200], [1920, 1200, 1], [1920, 1080], false]
  ] as const)('%s', (_name, [w, h], view, [width, height], whole) => {
    expect(holdsPage({ width: w, height: h }, view, width, height)).toBe(whole)
  })
})
