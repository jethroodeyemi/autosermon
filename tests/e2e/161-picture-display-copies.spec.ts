/**
 * Huge pictures go to the screens as a lighter copy.
 *
 * Every screen decodes a picture for itself: a 6000x4000 photo is 96 MB of
 * pixels per window, decoded by every screen at once, and took up to a second
 * to show. So a picture much larger than the screens need gets a copy that
 * still covers twice their size (3840x2160 at 1080p), drawn in a hidden
 * window as the screens draw the original, and the screens are handed the
 * copy; the original stays in the library as it is.
 *
 * Driven with pictures made here: a camera-sized JPEG, a phone photo stored
 * on its side with an EXIF orientation, a PNG with transparency and a 1080p
 * picture; against the files on disk, the addresses the screens are handed,
 * and what an audience screen paints.
 */
import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { MediaAsset, Output } from '../../src/shared/types'

let h: Harness
let screen: Page
let wide: MediaAsset
let turned: MediaAsset
let clear: MediaAsset
let plain: MediaAsset
let dir = ''

const url = (id: string): Promise<string> => invoke<string>(h.page, 'media:url', id)
const display = (name: string): string => join(h.userData, 'media', 'display', name)
/** What the audience screen paints its media layer from. */
const painted = (): Promise<string> =>
  screen.evaluate(() => (document.querySelector('[data-program-media]') as HTMLElement | null)?.style.backgroundImage ?? '')

/** A picture drawn in the desk's own page: two halves of two colours, as a JPEG or PNG. */
const drawn = (page: Page, width: number, height: number, left: string, right: string, type: 'image/jpeg' | 'image/png'): Promise<Buffer> =>
  page
    .evaluate(
      ({ width, height, left, right, type }) => {
        const c = document.createElement('canvas')
        c.width = width
        c.height = height
        const g = c.getContext('2d')!
        g.fillStyle = left
        if (left !== 'transparent') g.fillRect(0, 0, width / 2, height)
        g.fillStyle = right
        g.fillRect(width / 2, 0, width / 2, height)
        const data = c.toDataURL(type, 0.9)
        c.width = 0
        return data.slice(data.indexOf(',') + 1)
      },
      { width, height, left, right, type }
    )
    .then((b64) => Buffer.from(b64, 'base64'))

/**
 * A JPEG with an EXIF orientation of 6: stored on its side, shown turned a
 * quarter clockwise, as a phone held upright writes it. Its stored left half
 * is its top once turned.
 */
const turnedJpeg = (jpeg: Buffer): Buffer => {
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00
  ])
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const length = Buffer.alloc(2)
  length.writeUInt16BE(body.length + 2)
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), length, body])
  // After the JFIF segment the canvas wrote, where a camera writes it.
  const jfif = jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2
  return Buffer.concat([jpeg.subarray(0, jfif), app1, jpeg.subarray(jfif)])
}

/** A file's id in the library: its content hash, as the importer names it. */
const idOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 32)

/** Width, height and two pixels of a JPEG on disk, read by the main process; each pixel's green is its second value. */
const looked = (file: string): Promise<{ width: number; height: number; top: number[]; bottom: number[] }> =>
  h.app.evaluate(({ nativeImage }, path) => {
    const img = nativeImage.createFromPath(path)
    const { width, height } = img.getSize()
    const bgra = img.toBitmap()
    const at = (x: number, y: number): number[] => {
      const i = (Math.round(y) * width + Math.round(x)) * 4
      return [bgra[i + 2], bgra[i + 1], bgra[i]]
    }
    return { width, height, top: at(width / 2, height / 4), bottom: at(width / 2, (height * 3) / 4) }
  }, file)

/** A WebP's size and whether it keeps transparency, from its header. */
const webpHeader = (file: string): { width: number; height: number; alpha: boolean } => {
  const b = readFileSync(file)
  expect(b.toString('latin1', 0, 4)).toBe('RIFF')
  expect(b.toString('latin1', 8, 12)).toBe('WEBP')
  expect(b.toString('latin1', 12, 16)).toBe('VP8X')
  return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1, alpha: (b[20] & 0x10) !== 0 }
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  h = await launch()
  dir = mkdtempSync(join(tmpdir(), 'autosermon-161-'))
  const write = (name: string, bytes: Buffer): string => {
    const file = join(dir, name)
    writeFileSync(file, bytes)
    return file
  }
  const files = [
    write('wide.jpg', await drawn(h.page, 6000, 4000, '#d00000', '#0000d0', 'image/jpeg')),
    // Red and green: green reads the same whichever order the main process hands a pixel's channels in.
    write('turned.jpg', turnedJpeg(await drawn(h.page, 8000, 6000, '#d00000', '#00c000', 'image/jpeg'))),
    write('clear.png', await drawn(h.page, 5000, 3000, 'transparent', '#00c000', 'image/png')),
    write('plain.jpg', await drawn(h.page, 1920, 1080, '#d00000', '#0000d0', 'image/jpeg'))
  ]
  ;[wide, turned, clear, plain] = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  expect(wide?.width).toBe(6000)
  expect(turned?.width).toBe(8000)

  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Screen 161', null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes('projection.html') && w.url().includes(out.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(out.id))!
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clearMedia').catch(() => undefined)
  await h?.close()
})

test('a huge picture gets a copy covering twice the screen, and the screens are handed it', async () => {
  test.setTimeout(120_000)
  // Started a little after launch; then one at a time.
  await expect.poll(() => url(wide.id), { timeout: 90_000 }).toBe(`asset://media/display/${wide.id}-2160.jpg`)
  const copy = await looked(display(`${wide.id}-2160.jpg`))
  expect({ width: copy.width, height: copy.height }).toEqual({ width: 3840, height: 2560 })
  // The original is untouched.
  expect((await looked(join(h.userData, 'media', wide.file))).width).toBe(6000)
  expect((await invoke<Record<string, string>>(h.page, 'media:urls'))[wide.id]).toBe(`asset://media/display/${wide.id}-2160.jpg`)

  // A 1080p picture is shown as it is.
  expect(await url(plain.id)).toBe(`asset://media/${plain.file}`)
  expect(existsSync(display(`${plain.id}-2160.jpg`))).toBe(false)

  await invoke(h.page, 'program:showMedia', { type: 'image', value: '', assetId: wide.id, fit: 'cover' })
  await expect.poll(painted, { timeout: 10_000 }).toContain(`display/${wide.id}-2160.jpg`)
  await invoke(h.page, 'program:clearMedia')
})

test('a phone photo stored on its side is copied upright', async () => {
  test.setTimeout(120_000)
  await expect.poll(() => url(turned.id), { timeout: 90_000 }).toBe(`asset://media/display/${turned.id}-2160.jpg`)
  const copy = await looked(display(`${turned.id}-2160.jpg`))
  // 8000x6000 on its side is 6000x8000 upright, which covers 3840 wide at 3840x5120.
  expect({ width: copy.width, height: copy.height }).toEqual({ width: 3840, height: 5120 })
  // Its stored left half, red, is its top; the green right half its bottom.
  expect(copy.top[1], 'the top is red').toBeLessThan(80)
  expect(copy.bottom[1], 'the bottom is green').toBeGreaterThan(150)
})

test('a picture with transparency keeps it', async () => {
  test.setTimeout(120_000)
  await expect.poll(() => url(clear.id), { timeout: 90_000 }).toBe(`asset://media/display/${clear.id}-2160.webp`)
  expect(webpHeader(display(`${clear.id}-2160.webp`))).toEqual({ width: 3840, height: 2304, alpha: true })
})

test('a picture up on the screens keeps its address until it comes down', async () => {
  test.setTimeout(120_000)
  // Up before it is even in the library, so its copy is certainly made while it is up.
  const bytes = await drawn(h.page, 6400, 4800, '#00a0a0', '#a000a0', 'image/jpeg')
  const id = idOf(bytes)
  const file = join(dir, 'held.jpg')
  writeFileSync(file, bytes)
  await invoke(h.page, 'program:showMedia', { type: 'image', value: '', assetId: id, fit: 'cover' })
  const [held] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(held.id).toBe(id)
  await expect.poll(() => painted(), { timeout: 10_000 }).toContain(`/${held.file}`)

  await expect.poll(() => existsSync(display(`${id}-2160.jpg`)), { timeout: 60_000 }).toBe(true)
  // Made, and still the original while it is up: a swapped background draws nothing until the new file loads.
  await h.page.waitForTimeout(6000)
  expect(await url(id)).toBe(`asset://media/${held.file}`)
  expect(await painted()).toContain(`/${held.file}`)

  await invoke(h.page, 'program:clearMedia')
  await expect.poll(() => url(id), { timeout: 15_000 }).toBe(`asset://media/display/${id}-2160.jpg`)
  // Up again, it goes up as the copy.
  await invoke(h.page, 'program:showMedia', { type: 'image', value: '', assetId: id, fit: 'cover' })
  await expect.poll(painted, { timeout: 10_000 }).toContain(`display/${id}-2160.jpg`)
  await invoke(h.page, 'program:clearMedia')
})

test('Original shows the original; deleting a picture deletes its copy', async () => {
  await invoke(h.page, 'settings:patch', { display: { videoPlayback: 'original' } })
  await expect.poll(() => url(wide.id)).toBe(`asset://media/${wide.file}`)
  await invoke(h.page, 'settings:patch', { display: { videoPlayback: 'auto' } })
  await expect.poll(() => url(wide.id)).toBe(`asset://media/display/${wide.id}-2160.jpg`)

  await invoke(h.page, 'media:delete', [wide.id], 'file')
  expect(existsSync(display(`${wide.id}-2160.jpg`))).toBe(false)
})
