/**
 * Two small readings on the recorder and network pages: which free space the
 * Recorder screen shows (the store's only while a take runs, the screen's own
 * reading of the folder set now the rest of the time), and the HTTP API token,
 * made from secure random bytes rather than ids.
 */
import { describe, expect, it } from 'vitest'
import type { RecorderStatus } from '../../src/shared/types'
import { diskShown } from '../../src/renderer/src/screens/recorder/disk'
import { newApiToken } from '../../src/renderer/src/screens/settings/pages/apiToken'

const status = (video: RecorderStatus['video']['state'], audio: RecorderStatus['audio']['state'], free: number, total: number): RecorderStatus => ({
  video: { state: video, elapsed: 0, file: null },
  audio: { state: audio, elapsed: 0, file: null },
  diskFree: free,
  diskTotal: total
})

describe('diskShown', () => {
  const asked = { free: 5, total: 500 }

  it('idle, shows what the screen asked for, not the reading from the app starting', () => {
    expect(diskShown(status('idle', 'idle', 90, 100), asked)).toEqual(asked)
  })

  it('while a take runs, shows the store, which hears it every second', () => {
    expect(diskShown(status('recording', 'idle', 90, 100), asked)).toEqual({ free: 90, total: 100 })
    expect(diskShown(status('idle', 'paused', 90, 100), asked)).toEqual({ free: 90, total: 100 })
  })

  it('falls back to the store when nothing was asked yet, and to nothing when neither knows', () => {
    expect(diskShown(status('idle', 'idle', 90, 100), null)).toEqual({ free: 90, total: 100 })
    expect(diskShown(status('recording', 'idle', 0, 0), asked)).toEqual(asked)
    expect(diskShown(status('idle', 'idle', 0, 0), null)).toBeNull()
  })
})

describe('newApiToken', () => {
  it('is 32 bytes as hex, different every time', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newApiToken()))
    expect(tokens.size).toBe(50)
    for (const t of tokens) expect(t).toMatch(/^[0-9a-f]{64}$/)
  })
})
