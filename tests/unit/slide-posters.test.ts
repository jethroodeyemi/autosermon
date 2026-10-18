/**
 * Thumbnails drawn from posters, not from the files.
 *
 * A deck on a motion background drew a video player in every thumbnail, each
 * opening the file and decoding a frame, and a deck of photos read every
 * original full size into thumbnails a few hundred pixels wide. A still is now
 * drawn from the small picture the media service keeps of each file, asked
 * for a few at a time, in any window.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaPreview } from '../../src/shared/ipc'
import type { Background } from '../../src/shared/types'
import {
  POSTER_MAX_PX,
  SLOW_MS,
  drawnPx,
  onPostersChanged,
  posterOf,
  postersChanged,
  primePosters,
  resetPosters,
  stillBackground,
  stillPicture,
  stillVideo,
  type Stills
} from '../../src/renderer/src/components/slide/posters'

let sent: string[][]
let replies: Array<() => void>
let thumbs: Record<string, string | undefined>
let fail: boolean

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

/** Answers every request still out, with what each file has. */
const answer = async (): Promise<void> => {
  while (replies.length > 0) replies.shift()?.()
  await flush()
}

beforeEach(() => {
  resetPosters()
  sent = []
  replies = []
  thumbs = {}
  fail = false
  ;(globalThis as unknown as { window: unknown }).window = {
    devicePixelRatio: 1,
    autosermon: {
      'media:previews': (ids: string[]) =>
        new Promise<MediaPreview[]>((resolve, reject) => {
          sent.push([...ids])
          replies.push(() =>
            fail
              ? reject(new Error('closing'))
              : resolve(ids.filter((id) => id in thumbs).map((id) => (thumbs[id] ? { id, thumb: thumbs[id] } : { id })))
          )
        }),
      on: () => () => undefined
    }
  }
})

describe('the poster cache', () => {
  it('asks for every file drawn in one go together, a few to a request, and paints what came', async () => {
    thumbs = { a: 'asset://media/thumbs/a.jpg', b: 'asset://media/thumbs/b.jpg', c: undefined }
    const painted = vi.fn()
    onPostersChanged(painted)
    for (const id of ['a', 'b', 'c', 'd', 'e', 'a']) expect(posterOf(id), 'not answered yet').toBeUndefined()
    await flush()
    expect(sent, 'one request per few files, each asked once').toEqual([['a', 'b', 'c', 'd'], ['e']])
    await answer()
    expect(posterOf('a')).toBe('asset://media/thumbs/a.jpg')
    // Answered without one, or not known to the media service: the file is drawn itself.
    expect(posterOf('c')).toBeNull()
    expect(posterOf('d')).toBeNull()
    expect(painted).toHaveBeenCalledTimes(2)
    expect([...painted.mock.calls[0]![0]]).toEqual(['a', 'b', 'c', 'd'])
    await flush()
    expect(sent, 'an answer is kept: nothing asked again').toHaveLength(2)
  })

  it('draws the files themselves when the request fails', async () => {
    fail = true
    expect(posterOf('x')).toBeUndefined()
    await flush()
    await answer()
    expect(posterOf('x')).toBeNull()
  })

  it('asks again for a file that had none once the media changes, showing the file meanwhile', async () => {
    expect(posterOf('late')).toBeUndefined()
    await flush()
    await answer()
    expect(posterOf('late')).toBeNull()
    // Imported since: the media changed.
    thumbs.late = 'asset://media/thumbs/late.jpg'
    postersChanged()
    const painted = vi.fn()
    onPostersChanged(painted)
    expect(posterOf('late'), 'the file until the answer comes').toBeNull()
    await flush()
    expect(sent.at(-1)).toEqual(['late'])
    await answer()
    expect(painted).toHaveBeenCalled()
    expect(posterOf('late')).toBe('asset://media/thumbs/late.jpg')
  })

  it('draws the file meanwhile when the answer is slow, then the poster once it comes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      thumbs = { queued: 'asset://media/thumbs/queued.jpg' }
      const painted = vi.fn()
      onPostersChanged(painted)
      expect(posterOf('queued')).toBeUndefined()
      await flush()
      vi.advanceTimersByTime(SLOW_MS - 1)
      expect(posterOf('queued'), 'empty for a moment').toBeUndefined()
      vi.advanceTimersByTime(1)
      expect([...painted.mock.calls[0]![0]]).toEqual(['queued'])
      expect(posterOf('queued'), 'the file itself, not black').toBeNull()
      await flush()
      expect(sent, 'not asked twice').toHaveLength(1)
      await answer()
      expect(painted).toHaveBeenCalledTimes(2)
      expect(posterOf('queued')).toBe('asset://media/thumbs/queued.jpg')
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves a quick answer alone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      thumbs = { quick: 'asset://media/thumbs/quick.jpg' }
      const painted = vi.fn()
      onPostersChanged(painted)
      posterOf('quick')
      await flush()
      await answer()
      vi.advanceTimersByTime(SLOW_MS * 2)
      expect(painted).toHaveBeenCalledTimes(1)
      expect(posterOf('quick')).toBe('asset://media/thumbs/quick.jpg')
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes posters already in hand without asking', async () => {
    primePosters([{ id: 'p', thumb: 'data:image/jpeg;base64,AAAA' }, { id: 'q' }])
    expect(posterOf('p')).toBe('data:image/jpeg;base64,AAAA')
    await flush()
    expect(sent, 'only the one with no thumbnail is asked for').toEqual([])
    expect(posterOf('q')).toBeUndefined()
    await flush()
    expect(sent).toEqual([['q']])
  })
})

describe('what a still draws', () => {
  const poster = (map: Record<string, string | null | undefined>) => (id: string) => map[id]

  it('draws a picture from its thumbnail only while that is sharp enough', () => {
    const lookup = poster({ pic: 'asset://media/thumbs/pic.jpg', none: null })
    expect(stillPicture('pic', 'asset://media/pic.jpg', lookup, 240)).toBe('asset://media/thumbs/pic.jpg')
    expect(stillPicture('pic', 'asset://media/pic.jpg', lookup, POSTER_MAX_PX + 1)).toBe('asset://media/pic.jpg')
    expect(stillPicture('none', 'asset://media/none.jpg', lookup, 240)).toBe('asset://media/none.jpg')
    expect(stillPicture('asked', 'asset://media/asked.jpg', lookup, 240), 'nothing while it is asked for').toBeNull()
    expect(stillPicture(null, 'https://example.org/a.jpg', lookup, 240)).toBe('https://example.org/a.jpg')
  })

  it('draws a picture that may be see-through from the file: its thumbnail is made on black', () => {
    const lookup = poster({ logo: 'asset://media/thumbs/logo.jpg' })
    for (const url of [
      'asset://media/logo.png',
      'asset://media/logo.PNG',
      'asset://media/display/logo-2160.webp',
      'asset://media/logo.gif?v=2',
      'asset://media/logo.svg',
      'asset://media/logo.avif',
      'data:image/png;base64,AAAA'
    ]) {
      expect(stillPicture('logo', url, lookup, 240), url).toBe(url)
    }
    expect(stillPicture('logo', 'asset://media/display/logo-2160.jpg', lookup, 240)).toBe('asset://media/thumbs/logo.jpg')
    expect(stillPicture('logo', 'asset://media/png%20logo.jpeg', lookup, 240), 'only the file’s type counts').toBe('asset://media/thumbs/logo.jpg')
  })

  it('draws a video from its poster, its first frame when it has none, and nothing while it is asked for', () => {
    const lookup = poster({ clip: 'asset://media/thumbs/clip.jpg', bad: null })
    expect(stillVideo('clip', lookup)).toBe('asset://media/thumbs/clip.jpg')
    expect(stillVideo('bad', lookup)).toBeUndefined()
    expect(stillVideo('asked', lookup)).toBe(false)
    expect(stillVideo(undefined, lookup)).toBeUndefined()
  })

  it('counts what Custom Fit enlarges, and the screen’s pixels', () => {
    expect(drawnPx(240, 'cover', undefined, 1)).toBe(240)
    expect(drawnPx(240, 'custom', { scale: 3, x: 0, y: 0 }, 1)).toBe(720)
    expect(drawnPx(240, 'contain', undefined, 2)).toBe(480)
  })

  it('swaps a small background picture for its thumbnail, and draws nothing far off in a list', () => {
    const stills: Stills = { poster: poster({ pic: 'asset://media/thumbs/pic.jpg' }), near: true, dpr: 1 }
    const resolve = (id: string): string | undefined => (id === 'gone' ? undefined : `asset://media/${id}.jpg`)
    const picture: Background = { type: 'image', value: '', assetId: 'pic', fit: 'cover', dim: 0.3 }
    expect(stillBackground(picture, resolve, stills, 240)).toEqual({ ...picture, assetId: undefined, value: 'asset://media/thumbs/pic.jpg' })
    expect(stillBackground(picture, resolve, stills, 960), 'drawn large: the file').toBe(picture)
    const clip: Background = { type: 'video', value: '', assetId: 'clip' }
    expect(stillBackground(clip, resolve, stills, 240), 'a video’s poster is MediaFrame’s').toBe(clip)
    const gone: Background = { type: 'image', value: '', assetId: 'gone' }
    expect(stillBackground(gone, resolve, stills, 240)).toBe(gone)
    const colour: Background = { type: 'solid', value: '#123456' }
    expect(stillBackground(colour, resolve, { ...stills, near: false }, 240)).toBe(colour)
    expect(stillBackground(clip, resolve, { ...stills, near: false }, 240)).toEqual({ ...clip, assetId: undefined, value: '' })
    const asked: Background = { type: 'image', value: '', assetId: 'asked' }
    expect(stillBackground(asked, resolve, stills, 240), 'nothing while its thumbnail is asked for').toEqual({ ...asked, assetId: undefined, value: '' })
  })
})
