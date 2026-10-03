/**
 * The words in a picture: Windows' own recogniser, and a ProPresenter
 * presentation's slides with the pictures its cues name.
 *
 * The picture is drawn for the test: a logo line, a heading set over two
 * lines, and a verse under it — the shape of a church's slide.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { MediaAsset } from '../../src/shared/types'
import { readPictures } from '../../src/main/services/docs/ocr'
import { mediaIn, type ParsedPresentation } from '../../src/main/services/docs/propresenter-read'
import { findMedia, slidesWithMedia } from '../../src/main/services/docs/propresenter-slides'

const PICTURE = join(__dirname, 'fixtures', 'picture-of-words.png')
const work = mkdtempSync(join(tmpdir(), 'autosermon-words-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

// Windows' own OCR, through PowerShell: a cold machine takes more than vitest's five seconds to start it.
describe.skipIf(process.platform !== 'win32')('reading a picture', () => {
  it('reads its words, top to bottom, and takes its largest lines as its heading', async () => {
    const read = await readPictures([PICTURE], work)
    const words = read?.get(PICTURE)
    expect(words?.text).toContain('Keep the Fire')
    expect(words?.text).toContain('Leviticus 6:13')
    // Not "JESUS HOUSE", which comes first and is the logo.
    expect(words?.headline).toBe('Keep the Fire Burning!')
  }, 60_000)
})

describe('the pictures a ProPresenter slide shows', () => {
  it('finds them in the bytes of the cue, by the path the saving machine wrote', () => {
    const bytes = Buffer.from(
      '\u0012Ufile:///Users/church/Documents/ProPresenter/Media/Assets/Ways%20to%20give.jpeg\u0000' +
        '\u001aSfile:///Users/church/Documents/ProPresenter/Media/Assets/Ways%20to%20give.jpeg',
      'latin1'
    )
    expect(mediaIn(new Uint8Array(bytes))).toEqual(['/Users/church/Documents/ProPresenter/Media/Assets/Ways to give.jpeg'])
  })

  it('finds a file again in this workspace, whatever machine saved the presentation', async () => {
    const workspace = join(work, 'ProPresenter')
    mkdirSync(join(workspace, 'Media', 'Assets'), { recursive: true })
    copyFileSync(PICTURE, join(workspace, 'Media', 'Assets', 'flyer.png'))
    expect(await findMedia('/Users/church/Documents/ProPresenter/Media/Assets/flyer.png', workspace)).toBe(
      join(workspace, 'Media', 'Assets', 'flyer.png')
    )
    expect(await findMedia('/Users/church/Desktop/flyer.png', workspace)).toBe(join(workspace, 'Media', 'Assets', 'flyer.png'))
    expect(await findMedia('/Users/church/Documents/ProPresenter/Media/Assets/gone.png', workspace)).toBeNull()
  })

  it('keeps a flyer as a picture slide with its words as notes, and a text slide over its picture', async () => {
    const workspace = join(work, 'ProPresenter')
    const flyer = '/Users/church/Documents/ProPresenter/Media/Assets/flyer.png'
    const parsed: ParsedPresentation = {
      name: 'Announcements',
      uuid: 'u',
      title: null,
      notes: null,
      arrangement: null,
      slides: [
        { uuid: 'a', lines: ['Bible Study', 'Every Wednesday at 7:00pm'], group: null, colour: null, label: null, media: [flyer] },
        { uuid: 'b', lines: [], group: null, colour: null, label: null, media: [flyer] },
        { uuid: 'c', lines: [], group: null, colour: null, label: null, media: [] },
        { uuid: 'd', lines: ['Welcome'], group: null, colour: null, label: null, media: ['/Users/church/Documents/ProPresenter/Media/Assets/gone.png'] }
      ]
    }
    const imported: string[] = []
    const importMedia = async (paths: string[]): Promise<MediaAsset[]> =>
      paths.map((path) => {
        imported.push(path)
        return { id: `asset-${imported.length}`, name: 'flyer.png', kind: 'image', file: 'x', mime: 'image/png', size: 1, tags: [], createdAt: 0 }
      })

    const { slides, missing } = await slidesWithMedia(parsed, workspace, importMedia)
    expect(missing).toEqual(['gone.png'])
    // Imported once, though two cues show it.
    expect(imported).toHaveLength(1)
    // The blank cue is left out.
    expect(slides.map((s) => s.kind)).toEqual(['text', 'image', 'text'])
    // Read without its design, a file is the whole slide: under the words it fills, alone it fits.
    const picture = (n: number) => slides[n]?.layers.find((l) => l.kind === 'image')
    expect(picture(0)).toMatchObject({ assetId: 'asset-1', fit: 'cover', rect: { x: 0, y: 0, w: 1920, h: 1080 } })
    expect(slides[0]?.layers.map((l) => l.kind)).toEqual(['image', 'text'])
    expect(picture(1)).toMatchObject({ assetId: 'asset-1', fit: 'contain' })
    expect(picture(2)).toBeUndefined()
    // A picture is a layer of the slide's own, never its background, which a screen's theme replaces.
    expect(slides.map((s) => s.background.type)).toEqual(['none', 'none', 'none'])
    if (process.platform === 'win32') {
      expect(slides[1]?.notes).toContain('Leviticus 6:13')
      expect(slides[1]?.title).toBe('Keep the Fire Burning!')
      // A background with words of its own adds them to the text over it.
      expect(slides[0]?.notes).toContain('Bible Study')
      expect(slides[0]?.notes).toContain('Keep the Fire')
    }
  }, 60_000)
})
