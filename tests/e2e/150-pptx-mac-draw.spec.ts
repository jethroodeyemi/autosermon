/**
 * On a Mac, a PDF's pages drawn as pictures by macOS (docs/pptx-mac.ts).
 *
 * The step a PowerPoint import takes on a Mac once PowerPoint has saved the
 * deck as a PDF. Here as well as in the unit tests so the Mac run before a
 * release finds it broken before the release build does. PowerPoint itself
 * needs Office, which no test machine has.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rasterizePdf } from '../../src/main/services/docs/pptx-mac'

test.skip(process.platform !== 'darwin', 'macOS draws the pages')

test('macOS draws every page of a PDF at the width asked', async () => {
  const out = mkdtempSync(join(tmpdir(), 'autosermon-150-'))
  try {
    const drawn = await rasterizePdf(join(__dirname, '..', 'unit', 'fixtures', 'order-of-service.pdf'), out, 1920)
    expect('problem' in drawn ? drawn.problem : '').toBe('')
    if (!('images' in drawn)) return
    expect(drawn.images.length).toBeGreaterThan(0)
    for (const image of drawn.images) {
      const b = readFileSync(image)
      expect(b.readUInt32BE(16), 'width').toBe(1920)
      expect(b.readUInt32BE(20), 'height').toBeGreaterThan(0)
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
