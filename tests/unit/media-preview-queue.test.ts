/**
 * The media bin asking for its tiles' posters: what is on screen first, and
 * the store written a few times a second at most.
 *
 * Asks were queued first come first served and never dropped, so scrolling
 * through a shelf of videos without posters queued every row paused on ahead
 * of where the operator stopped. And each reply, three files at a time,
 * replaced the whole media list, drawing again everything that reads it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaPreview } from '../../src/shared/ipc'
import type { MediaAsset } from '../../src/shared/types'
import { previewSettled, requestPreviews, resetPreviews } from '../../src/renderer/src/lib/mediaPreviews'
import { useStore } from '../../src/renderer/src/store'

let sent: string[][]
let replies: Array<() => void>

const video = (id: string): MediaAsset => ({ id, kind: 'video', name: id, file: `${id}.mp4` }) as unknown as MediaAsset

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

/** Answers the oldest request still out, with a poster for each file in it. */
const answer = async (): Promise<void> => {
  replies.shift()?.()
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  resetPreviews()
  sent = []
  replies = []
  ;(globalThis as unknown as { window: unknown }).window = {
    autosermon: {
      'media:previews': (ids: string[]) =>
        new Promise<MediaPreview[]>((resolve) => {
          sent.push(ids)
          replies.push(() => resolve(ids.map((id) => ({ id, thumb: `data:${id}`, duration: 5 }))))
        })
    }
  }
  useStore.setState({ media: 'abcdefxyz'.split('').map(video) })
})

afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('poster requests', () => {
  it('sends what is on screen now, not what was scrolled past', async () => {
    requestPreviews(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(sent).toEqual([['a', 'b', 'c']])
    // Scrolled on before d, e and f were sent.
    requestPreviews(['x', 'y'])
    await answer()
    expect(sent[1]).toEqual(['x', 'y'])
    await answer()
    expect(sent, 'd, e and f were scrolled past').toHaveLength(2)
    // Back on screen: d is asked for; a, answered, is not.
    requestPreviews(['a', 'd'])
    expect(sent[2]).toEqual(['d'])
  })

  it('does not ask again for a file on its way', async () => {
    requestPreviews(['a', 'b', 'c'])
    requestPreviews(['a', 'b', 'c'])
    expect(sent).toEqual([['a', 'b', 'c']])
  })

  it('writes the store at most four times a second, the first answer at once', async () => {
    let writes = 0
    const off = useStore.subscribe((st, was) => {
      if (st.media !== was.media) writes += 1
    })
    requestPreviews(['a', 'b', 'c', 'd', 'e', 'f', 'x', 'y', 'z'])
    await answer()
    expect(writes, 'the first posters show at once').toBe(1)
    expect(previewSettled('a')).toBe(true)
    await answer()
    await answer()
    expect(writes, 'the next two wait for the next write').toBe(1)
    expect(previewSettled('d')).toBe(false)
    vi.advanceTimersByTime(250)
    expect(writes).toBe(2)
    expect(previewSettled('z')).toBe(true)
    const media = useStore.getState().media
    expect(media.every((a) => a.thumb === `data:${a.id}`)).toBe(true)
    off()
  })
})
