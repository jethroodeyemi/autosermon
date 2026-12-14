/**
 * Whether NVIDIA's stream keeps up with the room (driver.ts BacklogWatch).
 *
 * The 160 ms stream does about three times the work of the default's, and on
 * a computer too slow for it the words fall further behind the room with
 * every sentence while the screen looks normal. Marks posted behind the audio
 * time it, and the operator is told what to do.
 */
import { describe, expect, it } from 'vitest'
import { BacklogWatch, behindMessage } from '../../src/main/services/transcription/nvidia/driver'
import { NVIDIA_DEFAULT } from '../../src/main/services/transcription/nvidia/install'

const watch = (): BacklogWatch => new BacklogWatch({ everySeconds: 5, behindMs: 3000, caughtUpMs: 1000 })

describe('the stream’s backlog', () => {
  it('posts a mark after every five seconds of audio', () => {
    const w = watch()
    const ids: Array<number | null> = []
    // A tenth of a second at a time, as the capture delivers it.
    for (let i = 0; i < 120; i += 1) ids.push(w.audio(0.1, i * 100))
    const marks = ids.filter((id): id is number => id !== null)
    expect(marks).toEqual([1, 2])
    expect(ids.indexOf(1)).toBeGreaterThanOrEqual(48)
  })

  it('says behind once a mark comes back three seconds late, and nothing more until it is back in step', () => {
    const w = watch()
    const at = (id: number | null): number => {
      expect(id).not.toBeNull()
      return id as number
    }
    const a = at(w.audio(5, 0))
    expect(w.answered(a, 400)).toEqual({ lagMs: 400, change: null })
    const b = at(w.audio(5, 5000))
    expect(w.answered(b, 8200)).toEqual({ lagMs: 3200, change: 'behind' })
    const c = at(w.audio(5, 10_000))
    expect(w.answered(c, 15_000)?.change).toBeNull()
    // Still behind, though less: not yet back.
    const d = at(w.audio(5, 15_000))
    expect(w.answered(d, 17_000)?.change).toBeNull()
    const e = at(w.audio(5, 20_000))
    expect(w.answered(e, 20_600)).toEqual({ lagMs: 600, change: 'caught up' })
    // And a new fall behind is said again.
    const f = at(w.audio(5, 25_000))
    expect(w.answered(f, 29_000)?.change).toBe('behind')
  })

  it('ignores a mark it did not post, and one answered twice', () => {
    const w = watch()
    expect(w.answered(7, 1000)).toBeNull()
    const id = w.audio(6, 0)!
    expect(w.answered(id, 100)).not.toBeNull()
    expect(w.answered(id, 200)).toBeNull()
  })
})

describe('what the operator is told', () => {
  it('names the lighter pair when the 160 ms stream falls behind, and the processor for the default', () => {
    expect(behindMessage('nvidia-nemotron-parakeet-160')).toBe(
      'Transcription is falling behind on this computer. Choose NVIDIA Nemotron + Parakeet in Settings → Transcription.'
    )
    expect(behindMessage(NVIDIA_DEFAULT)).toBe('Transcription is falling behind on this computer. Close programs you are not using.')
  })
})
