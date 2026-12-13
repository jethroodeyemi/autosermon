/**
 * A sermon's PowerPoint file, imported as the app imports it.
 *
 * The app's own importer (docs/pptx-import.ts): PowerPoint draws each slide
 * when it is installed, the pictures of text are read by the Windows
 * recogniser, and each slide's notes are its words and its speaker's notes.
 * The media library is a stand-in that keeps each slide's picture on disk
 * beside the item, so the livestream's frames can be matched to them.
 *
 *   PPTX=<file.pptx> OUT=<dir> npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/deck-import.test.ts
 *
 * Writes <dir>/item.json (the presentation item) and <dir>/slide-NN.png.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const PPTX = process.env.PPTX ?? ''
const OUT = process.env.OUT ?? ''

let made = 0
vi.mock('../../src/main/services/media', () => ({
  mediaStore: () => ({
    importBuffer: async (name: string, bytes: Uint8Array) => {
      made += 1
      const number = /slide (\d+)\.png$/.exec(name)?.[1]
      const file = number ? `slide-${number.padStart(2, '0')}.png` : `picture-${made}.png`
      mkdirSync(OUT, { recursive: true })
      writeFileSync(join(OUT, file), bytes)
      return { id: `asset-${made}`, name, file, kind: 'image', internal: true }
    }
  })
}))

it.runIf(Boolean(PPTX && OUT))('imports a deck as the app does', async () => {
  const { importPresentation } = await import('../../src/main/services/docs/pptx-import')
  const result = await importPresentation(PPTX)
  expect(result.item, result.warnings.join('\n')).not.toBeNull()
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, 'item.json'), JSON.stringify({ ...result.item, drawnBy: result.drawnBy, warnings: result.warnings }, null, 1))
  console.log(`${result.item!.name}: ${result.item!.slides.length} slides, drawn by ${result.drawnBy}; ${result.warnings.join(' ')}`)
}, 10 * 60_000)
