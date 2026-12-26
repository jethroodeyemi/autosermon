/**
 * Online vision: an AI model looks at every source at once, every few
 * seconds, and says how many people each has and how much is happening.
 *
 * The stream window sends one still of all the sources side by side, each
 * labelled, so a single request covers them all. What comes back is turned
 * into the same signals the offline detector sends, so the rules do not
 * change with where the seeing is done.
 */
import { tr } from '../../../shared/i18n'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { INSTALL_MS, renameWhenFree } from '../../rename'
import { parseJsonLoose } from '../ai/providers'
import type { SourceSignal } from '../../../shared/autoswitch'

export const VISION_SYSTEM = [
  'You watch the cameras of a church service for the person directing its livestream.',
  'Each source in the picture is labelled in its top-left corner.',
  'For every label, count the people you can see in that source, and rate how much is happening there from 0 to 1:',
  '0 nobody there or nobody moving; 0.3 someone speaking or reading at a lectern; 0.6 people singing, standing or walking;',
  '1 a crowd moving, dancing, a procession or a baptism.',
  'A slide, a picture or a blank screen has no people and no activity.',
  'Answer for every label, exactly as written.'
].join('\n')

export const VISION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    sources: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          people: { type: 'integer' },
          activity: { type: 'number' }
        },
        required: ['label', 'people', 'activity']
      }
    }
  },
  required: ['sources']
}

export const visionPrompt = (tiles: ReadonlyArray<{ label: string }>): string =>
  `The picture shows ${tiles.length} source${tiles.length === 1 ? '' : 's'}: ${tiles.map((t) => `"${t.label}"`).join(', ')}.`

/**
 * The model's activity, 0 to 1, as the share of the picture moving that the
 * offline detector measures: 0.2 of it is the medium level's movement.
 */
const MOTION_PER_ACTIVITY = 0.2

/** The model's answer as signals, by source. Labels it did not answer for have none. */
export const parseVision = (text: string, tiles: ReadonlyArray<{ source: string; label: string }>): Record<string, SourceSignal> => {
  const parsed = parseJsonLoose(text) as { sources?: unknown } | null
  const list = parsed && Array.isArray(parsed.sources) ? parsed.sources : []
  const out: Record<string, SourceSignal> = {}
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as { label?: unknown; people?: unknown; activity?: unknown }
    const label = typeof e.label === 'string' ? e.label.trim().toLowerCase() : ''
    const tile = tiles.find((t) => t.label.trim().toLowerCase() === label)
    if (!tile) continue
    const people = typeof e.people === 'number' && Number.isFinite(e.people) ? Math.max(0, Math.round(e.people)) : null
    const activity = typeof e.activity === 'number' && Number.isFinite(e.activity) ? Math.min(1, Math.max(0, e.activity)) : 0
    out[tile.source] = { people, motion: activity * MOTION_PER_ACTIVITY }
  }
  return out
}

/* ------------------------------------------------------ offline detector */

/**
 * The person detector the stream window runs offline: EfficientDet Lite0,
 * eight-bit, 4.6 MB, fetched once the first time it is needed and checked
 * against its digest before it is used.
 */
const MODEL = {
  url: 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
  sha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb',
  file: 'efficientdet_lite0.tflite'
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

let modelLoading: Promise<Buffer> | null = null

export const visionModel = (modelsDir: string, fetchImpl: typeof fetch = fetch): Promise<Buffer> => {
  modelLoading ??= (async () => {
    const file = path.join(modelsDir, 'vision', MODEL.file)
    try {
      const have = await fs.readFile(file)
      if (sha256(have) === MODEL.sha256) return have
    } catch {
      // Not downloaded yet.
    }
    const res = await fetchImpl(MODEL.url)
    if (!res.ok) throw new Error(tr('Could not set up offline vision. Check the internet connection.'))
    const bytes = Buffer.from(await res.arrayBuffer())
    if (sha256(bytes) !== MODEL.sha256) throw new Error(tr('Could not set up offline vision. Try again.'))
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(`${file}.part`, bytes)
    await renameWhenFree(`${file}.part`, file, INSTALL_MS)
    return bytes
  })().finally(() => {
    modelLoading = null
  })
  return modelLoading
}

/** The detector's runtime, built next to the main bundle (electron.vite.config.ts). */
export const visionRuntime = async (): Promise<{ loader: string; wasm: Buffer }> => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vision')
  const [loader, wasm] = await Promise.all([
    fs.readFile(path.join(dir, 'vision_wasm_internal.js'), 'utf8'),
    fs.readFile(path.join(dir, 'vision_wasm_internal.wasm'))
  ])
  return { loader, wasm }
}
