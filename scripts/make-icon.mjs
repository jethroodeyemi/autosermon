/**
 * Generates build/icon.png — the AutoSermon mark from the design header:
 * a near-white rounded square on black, with a black dot punched out of it.
 *
 * Written as a raw PNG so the build has no image-tooling dependency.
 * Run: node scripts/make-icon.mjs
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 1024
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const FG = [0xed, 0xed, 0xed]
const BG = [0x00, 0x00, 0x00]

/** Signed distance to a rounded rectangle, used for anti-aliased edges. */
function roundedRectSdf(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r)
  const qy = Math.abs(py - cy) - (halfH - r)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  return outside + Math.min(Math.max(qx, qy), 0) - r
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
/** 0 at the shape edge, 1 well inside — a one-pixel feather. */
const cover = (d) => Math.min(1, Math.max(0, 0.5 - d))

const center = SIZE / 2
// Proportions lifted from the 18px header mark: a 5/18 corner radius, and a
// dot 1/3 the width of the tile.
const tileHalf = SIZE * 0.34
const tileRadius = SIZE * 0.095
const dotRadius = SIZE * 0.113

const raw = Buffer.alloc(SIZE * (SIZE * 3 + 1))
let p = 0
for (let y = 0; y < SIZE; y++) {
  raw[p++] = 0 // PNG filter type: none
  for (let x = 0; x < SIZE; x++) {
    const px = x + 0.5
    const py = y + 0.5

    const tile = cover(roundedRectSdf(px, py, center, center, tileHalf, tileHalf, tileRadius))
    const dot = cover(Math.hypot(px - center, py - center) - dotRadius)

    // Paint the tile over the ground, then punch the dot back to the ground colour.
    let rgb = mix(BG, FG, tile)
    rgb = mix(rgb, BG, dot)

    raw[p++] = rgb[0]
    raw[p++] = rgb[1]
    raw[p++] = rgb[2]
  }
}

const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([len, body, crc])
}

let CRC_TABLE = null
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC_TABLE[n] = c
    }
  }
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return c ^ -1
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 2 // colour type: truecolour
ihdr[10] = 0
ihdr[11] = 0
ihdr[12] = 0

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])

mkdirSync(resolve(root, 'build'), { recursive: true })
writeFileSync(resolve(root, 'build/icon.png'), png)
console.log(`build/icon.png written (${SIZE}x${SIZE}, ${(png.length / 1024).toFixed(0)} KB)`)
