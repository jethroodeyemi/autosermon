/**
 * PowerPoint on a Mac (docs/pptx-mac.ts).
 *
 * The import there built editable slides even with PowerPoint installed:
 * only Windows drove it (8 Oct). PowerPoint itself needs Office, which no
 * test machine has; what is tested is what it reports read back, and, on a
 * Mac, macOS drawing a PDF's pages as pictures, which runs in every release
 * build's tests before anything is published.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { rasterizePdf, readSlideFlags } from '../../src/main/services/docs/pptx-mac'

describe('what PowerPoint reports', () => {
  it('reads how many slides and which were hidden', () => {
    expect(readSlideFlags('SLIDES 4 0100')).toEqual({ total: 4, hidden: [false, true, false, false] })
  })

  it('takes nothing that does not add up', () => {
    expect(readSlideFlags('SLIDES 4 010')).toBeNull()
    expect(readSlideFlags('SLIDES 0 ')).toBeNull()
    expect(readSlideFlags('')).toBeNull()
  })
})

/** A PNG's size, from its header. */
const pngSize = (file: string): { width: number; height: number } => {
  const b = readFileSync(file)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

describe.runIf(process.platform === 'darwin')('a PDF drawn as pictures by macOS', () => {
  const out = mkdtempSync(join(tmpdir(), 'autosermon-pptx-mac-'))
  afterAll(() => rmSync(out, { recursive: true, force: true }))

  it('draws every page at the width asked, in the page’s own shape', async () => {
    const pages: number[] = []
    const drawn = await rasterizePdf(join(__dirname, 'fixtures', 'order-of-service.pdf'), out, 1920, (p) => pages.push(p))
    expect('problem' in drawn ? drawn.problem : '').toBe('')
    if (!('images' in drawn)) return
    expect(drawn.images.length).toBeGreaterThan(0)
    for (const image of drawn.images) {
      const { width, height } = pngSize(image)
      expect(width).toBe(1920)
      expect(height).toBeGreaterThan(0)
    }
    expect(pages.length).toBe(drawn.images.length)
  }, 120_000)
})
