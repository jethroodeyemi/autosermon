/**
 * The document container, read and written a file at a time.
 *
 * Every build up to 1.0.7 read a whole document into memory and unzipped it
 * there, so a backup past 1.2 GB was written but could never be restored, a
 * video of 2 GB or more was left out of it without a word, and zipping held
 * the main thread. These check that what is written now is the same zip
 * 1.0.7 reads, that what 1.0.7 wrote still reads, that the Zip64 records an
 * archive past 4 GB needs read back, and that a damaged or missing file is
 * named rather than lost in silence.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { textSlide } from '@shared/defaults'
import type { AssetBundleSource } from '../../src/main/services/formats'
import { ZipWriter, readDocument, writeDocument } from '../../src/main/services/formats'
import type { ServiceItem } from '@shared/types'

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-archive-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Bytes that do not repeat, so a misplaced piece cannot pass for the right one. */
const noise = (size: number, seed = 1): Buffer => {
  const out = Buffer.alloc(size)
  let x = seed
  for (let i = 0; i < size; i += 1) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x >> 16
  }
  return out
}

const song = (id: string): ServiceItem => ({
  id,
  kind: 'song',
  name: `Song ${id}`,
  color: '#e5484d',
  slides: [{ ...textSlide('line one of song A\nline two of song A'), id: `${id}-s0` }],
  tags: [],
  arrangement: null,
  folderId: null,
  themeId: null,
  createdAt: 1,
  updatedAt: 1
})

/** Files on disk, as the media library hands them to an export. */
const filesOnDisk = (files: Record<string, Buffer>): AssetBundleSource => {
  const media = join(dir, 'media')
  mkdirSync(media, { recursive: true })
  for (const [id, bytes] of Object.entries(files)) writeFileSync(join(media, `${id}.bin`), bytes)
  return {
    locate: (id) =>
      id in files || id === 'gone'
        ? { file: `${id}.bin`, mime: 'application/octet-stream', path: join(media, `${id}.bin`), name: `${id} named.mp4` }
        : null
  }
}

describe('a document written a file at a time', () => {
  it('reads back whole, each file unpacked or read as it was', async () => {
    const files = { a: noise(3 * 1024 * 1024 + 17, 3), b: noise(5, 4), c: Buffer.alloc(0) }
    const file = join(dir, 'item.asitem')
    const written = await writeDocument(file, 'item', { item: song('s1'), themes: [] }, ['a', 'b', 'c', 'a'], filesOnDisk(files))
    expect(written.assets).toBe(3)
    expect(written.missing).toEqual([])
    expect(written.bytes).toBe(readFileSync(file).length)
    expect(existsSync(`${file}.tmp`)).toBe(false)

    const read = await readDocument(file)
    expect(read.body.kind).toBe('item')
    expect(read.body.kind === 'item' && read.body.item.item.name).toBe('Song s1')
    expect(read.manifest.assets.map((a) => [a.id, a.size])).toEqual([
      ['a', files.a.length],
      ['b', 5],
      ['c', 0]
    ])
    for (const asset of read.assets) {
      const want = files[asset.id as keyof typeof files]
      expect(asset.size).toBe(want.length)
      expect(Buffer.from(await asset.read()).equals(want)).toBe(true)
      const out = join(dir, `out-${asset.id}`)
      expect(await asset.unpack(out)).toBe(sha(want))
      expect(readFileSync(out).equals(want)).toBe(true)
    }
  })

  it('is the plain zip 1.0.7 opens: fflate reads every part of it', async () => {
    const files = { a: noise(70_000, 5) }
    const file = join(dir, 'service.assvc')
    const payload = { playlist: { id: 'p', name: 'Sunday', entries: [] }, items: [song('s1'), song('s2')], themes: [] }
    await writeDocument(file, 'service', payload, ['a'], filesOnDisk(files))
    const entries = unzipSync(readFileSync(file))
    expect(Object.keys(entries).sort()).toEqual(['assets/a.bin', 'manifest.json', 'payload.json'])
    expect(Buffer.from(entries['assets/a.bin']).equals(files.a)).toBe(true)
    expect(JSON.parse(Buffer.from(entries['payload.json']).toString('utf8'))).toEqual(JSON.parse(JSON.stringify(payload)))
    expect(JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8')).assets[0]).toMatchObject({ id: 'a', size: 70_000 })
  })

  it('writes the payload as JSON.stringify would, a piece at a time', async () => {
    // Past the megabyte a piece is built to, so the payload goes in several.
    const items = Array.from({ length: 1500 }, (_, i) => song(`s${i}`))
    const payload = { savedAt: 5, skipped: undefined, items, holes: [1, undefined, 3], nested: { a: [1, { b: 2 }] }, name: 'Grâce' }
    const file = join(dir, 'whole.asbak')
    await writeDocument(file, 'backup', payload)
    const entries = unzipSync(readFileSync(file))
    expect(Buffer.from(entries['payload.json']).toString('utf8')).toBe(JSON.stringify(payload))
  })

  it('holds each item once though the library changes while the payload is written', async () => {
    // The library's own list, as a backup hands it over: more than a piece's worth.
    const items = Array.from({ length: 3000 }, (_, i) => song(`s${i}`))
    const ids = items.map((item) => item.id)
    // Every turn of the event loop the first item goes to the end, so at any one moment each is there once.
    let turns = 0
    let writing = true
    const churn = (): void => {
      if (!writing) return
      items.push(items.shift()!)
      turns += 1
      setImmediate(churn)
    }
    setImmediate(churn)
    const file = join(dir, 'moving.asbak')
    await writeDocument(file, 'backup', { savedAt: 5, items })
    writing = false
    expect(turns).toBeGreaterThan(2)
    const entries = unzipSync(readFileSync(file))
    const written = (JSON.parse(Buffer.from(entries['payload.json']).toString('utf8')) as { items: ServiceItem[] }).items.map((item) => item.id)
    expect(written).toHaveLength(ids.length)
    expect([...written].sort()).toEqual([...ids].sort())
  })

  it('names a file it could not read and leaves it out, the rest whole', async () => {
    const files = { a: noise(1000, 6), b: noise(2000, 7) }
    const file = join(dir, 'backup.asbak')
    const written = await writeDocument(file, 'backup', { items: [] }, ['a', 'gone', 'unknown', 'b'], filesOnDisk(files))
    // An id nothing knows is no file to miss; a file the library lists but the disk has not is named.
    expect(written.missing).toEqual(['gone named.mp4'])
    expect(written.assets).toBe(2)
    const read = await readDocument(file)
    expect(read.assets.map((a) => a.id)).toEqual(['a', 'b'])
    expect(Buffer.from(await read.assets[1].read()).equals(files.b)).toBe(true)
  })

  it('leaves the file that was there when the write fails part-way, and no half of it', async () => {
    const file = join(dir, 'kept.asbak')
    writeFileSync(file, 'the old backup')
    // JSON.stringify refuses a BigInt, after the media is already in.
    await expect(
      writeDocument(file, 'backup', { items: [{ n: 1n }] }, ['a'], filesOnDisk({ a: noise(4000, 8) }))
    ).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe('the old backup')
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('a document 1.0.7 wrote', () => {
  /** The archive writeDocument made with fflate, byte for byte the same calls. */
  const legacy = (file: string, assets: Record<string, Buffer>, internal?: boolean): void => {
    const manifest = {
      app: 'AutoSermon',
      format: 1,
      kind: 'backup',
      version: '1.0.7',
      createdAt: 1,
      assets: Object.entries(assets).map(([id, bytes]) => ({
        id,
        file: `${id}.png`,
        mime: 'image/png',
        size: bytes.length,
        ...(internal === undefined ? {} : { internal })
      }))
    }
    const files: Parameters<typeof zipSync>[0] = {}
    for (const [id, bytes] of Object.entries(assets)) files[`assets/${id}.png`] = [bytes, { level: 0 }]
    files['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }]
    files['payload.json'] = [strToU8(JSON.stringify({ savedAt: 9, items: [song('old')], themes: [] })), { level: 6 }]
    writeFileSync(file, zipSync(files, { level: 6 }))
  }

  it('still restores: its payload, and each file it holds', async () => {
    const assets = { pic1: noise(40_000, 9), pic2: noise(12, 10) }
    const file = join(dir, 'old.asbak')
    legacy(file, assets, false)
    const read = await readDocument(file)
    expect(read.manifest.version).toBe('1.0.7')
    expect(read.body.kind === 'backup' && read.body.backup.items.map((i) => i.id)).toEqual(['old'])
    expect(read.assets.map((a) => [a.id, a.internal, a.size])).toEqual([
      ['pic1', false, 40_000],
      ['pic2', false, 12]
    ])
    for (const asset of read.assets) {
      const want = assets[asset.id as keyof typeof assets]
      expect(Buffer.from(await asset.read()).equals(want)).toBe(true)
      expect(await asset.unpack(join(dir, asset.file))).toBe(sha(want))
    }
  })

  it('without an asset list, still gives every file under assets/', async () => {
    const file = join(dir, 'older.asitem')
    const manifest = { app: 'AutoSermon', format: 1, kind: 'item', version: '0.9.0', createdAt: 1 }
    writeFileSync(
      file,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'payload.json': strToU8(JSON.stringify({ item: song('i1') })),
        'assets/': new Uint8Array(0),
        'assets/abc.png': noise(300, 11)
      })
    )
    const read = await readDocument(file)
    expect(read.assets.map((a) => [a.id, a.file, a.internal])).toEqual([['abc', 'abc.png', undefined]])
    expect(Buffer.from(await read.assets[0].read()).equals(noise(300, 11))).toBe(true)
  })

  it('with a damaged file opens, and only that file fails', async () => {
    const assets = { good: noise(5000, 12), bad: noise(5000, 13) }
    const file = join(dir, 'damaged.asbak')
    legacy(file, assets)
    const bytes = readFileSync(file)
    const at = bytes.indexOf(assets.bad.subarray(0, 64))
    bytes[at + 100] ^= 0xff
    writeFileSync(file, bytes)
    const read = await readDocument(file)
    const [good, bad] = read.assets
    expect(Buffer.from(await good.read()).equals(assets.good)).toBe(true)
    await expect(bad.read()).rejects.toThrow(/damaged/)
    await expect(bad.unpack(join(dir, 'bad.png'))).rejects.toThrow(/damaged/)
  })

  it('that is not a zip at all is refused in words', async () => {
    const file = join(dir, 'not.asbak')
    writeFileSync(file, 'definitely not a backup')
    await expect(readDocument(file)).rejects.toThrow('“not.asbak” is not a readable AutoSermon document.')
    await expect(readDocument(join(dir, 'missing.asbak'))).rejects.toThrow(/^Could not read “missing\.asbak”/)
  })
})

describe('Zip64', () => {
  /** Every size, offset and count written as Zip64, as an archive past 4 GB has them. */
  const wideArchive = async (file: string, media: Buffer): Promise<void> => {
    const source = join(dir, 'clip.mp4')
    writeFileSync(source, media)
    const handle = await open(file, 'w')
    try {
      const zip = new ZipWriter(handle, 0)
      await zip.addFile('assets/clip.mp4', source, media.length)
      const manifest = {
        app: 'AutoSermon',
        format: 1,
        kind: 'backup',
        version: '9.9.9',
        createdAt: 1,
        assets: [{ id: 'clip', file: 'clip.mp4', mime: 'video/mp4', size: media.length }]
      }
      await zip.addDeflated('manifest.json', [Buffer.from(JSON.stringify(manifest))])
      await zip.addBytes('payload.json', Buffer.from(JSON.stringify({ savedAt: 1, items: [song('z')] })))
      await zip.finish()
    } finally {
      await handle.close()
    }
  }

  it('reads back the records an archive past 4 GB takes', async () => {
    const media = noise(200_000, 14)
    const file = join(dir, 'wide.asbak')
    await wideArchive(file, media)
    const bytes = readFileSync(file)
    // The plain end record points to the Zip64 one: its fields say so.
    const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    expect(bytes.readUInt32LE(end + 16)).toBe(0xffffffff)
    expect(bytes.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBeGreaterThan(0)

    const read = await readDocument(file)
    expect(read.body.kind === 'backup' && read.body.backup.items[0].id).toBe('z')
    expect(read.assets[0].size).toBe(media.length)
    expect(await read.assets[0].unpack(join(dir, 'clip-out.mp4'))).toBe(sha(media))
    expect(Buffer.from(await read.assets[0].read()).equals(media)).toBe(true)
  })

  it('a file cut short leaves nothing of itself, and what follows is whole', async () => {
    const source = join(dir, 'short.mp4')
    writeFileSync(source, noise(1000, 15))
    const file = join(dir, 'cut.zip')
    const handle = await open(file, 'w')
    try {
      const zip = new ZipWriter(handle)
      // The file is shorter than the size it was listed at: it changed after it was measured.
      await expect(zip.addFile('assets/short.mp4', source, 5000)).rejects.toThrow(/changed/)
      await zip.addBytes('next.bin', Buffer.from('after'))
      await zip.finish()
    } finally {
      await handle.close()
    }
    const entries = unzipSync(readFileSync(file))
    expect(Object.keys(entries)).toEqual(['next.bin'])
    expect(Buffer.from(entries['next.bin']).toString()).toBe('after')
  })

  it('marks a name that is not ASCII as UTF-8, as fflate did', async () => {
    const file = join(dir, 'names.zip')
    const handle = await open(file, 'w')
    try {
      const zip = new ZipWriter(handle)
      await zip.addBytes('assets/Grâce — 1.png', Buffer.from('x'))
      await zip.finish()
    } finally {
      await handle.close()
    }
    expect(Object.keys(unzipSync(readFileSync(file)))).toEqual(['assets/Grâce — 1.png'])
  })
})

/*
 * Past the 1.2 GB 1.0.7 refused to open, and past 4 GB: minutes of disk, so
 * only when asked for (DOC_BIG=1). Reports how long each half took.
 */
describe.runIf(process.env.DOC_BIG === '1')('a backup past what 1.0.7 opened', () => {
  it('writes and restores a 1.3 GB file, and one past 4 GB', { timeout: 600_000 }, async () => {
    for (const size of [1_300_000_000, 4_400_000_000]) {
      const media = join(dir, 'media')
      mkdirSync(media, { recursive: true })
      const path = join(media, 'big.mp4')
      const handle = await open(path, 'w')
      const block = noise(8 * 1024 * 1024, 16)
      const hash = createHash('sha256')
      for (let at = 0; at < size; at += block.length) {
        const piece = block.subarray(0, Math.min(block.length, size - at))
        hash.update(piece)
        await handle.write(piece, 0, piece.length, at)
      }
      await handle.close()
      const file = join(dir, 'big.asbak')
      const source: AssetBundleSource = { locate: () => ({ file: 'big.mp4', mime: 'video/mp4', path }) }
      let t = performance.now()
      const written = await writeDocument(file, 'backup', { items: [song('b')] }, ['big'], source)
      const writeMs = performance.now() - t
      expect(written.missing).toEqual([])
      t = performance.now()
      const read = await readDocument(file)
      expect(read.assets[0].size).toBe(size)
      const out = join(dir, 'big-out.mp4')
      expect(await read.assets[0].unpack(out)).toBe(hash.digest('hex'))
      console.log(`${(size / 1e9).toFixed(1)} GB: written in ${Math.round(writeMs)} ms, unpacked in ${Math.round(performance.now() - t)} ms`)
      rmSync(out, { force: true })
      rmSync(file, { force: true })
      rmSync(path, { force: true })
    }
  })
})
