/**
 * Videos that have left the page (leavingVideos.ts, 21 Dec).
 *
 * Copying out a leaving video's last frame held each window for up to a
 * second, just as the next video was opening, and the new one stood still with
 * it. The copy now waits until the new video is up, and is not made at all of
 * a video that never opens where it was left.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Fake {
  name: string
  autoplay: boolean
  error: null
  readyState: number
  videoWidth: number
  videoHeight: number
  paused: boolean
  src: string | null
  pause: () => void
  load: () => void
  hasAttribute: () => boolean
  getAttribute: () => string | null
  removeAttribute: () => void
}

let onPage: Fake[] = []
let log: string[] = []
let lib: typeof import('@/lib/leavingVideos')

const video = (name: string, src = `media://${name}`, readyState = 4): Fake => {
  const v: Fake = {
    name,
    autoplay: true,
    error: null,
    readyState,
    videoWidth: 1920,
    videoHeight: 1080,
    paused: false,
    src,
    pause: () => {
      v.paused = true
    },
    load: () => log.push(`let go ${name}`),
    hasAttribute: () => v.src !== null,
    getAttribute: () => v.src,
    removeAttribute: () => {
      v.src = null
    }
  }
  return v
}
const leave = (v: Fake, src: string | null = v.src): void => lib.retireVideo(v as unknown as HTMLVideoElement, src)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.resetModules()
  onPage = []
  log = []
  vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 })
  vi.stubGlobal('document', {
    querySelectorAll: () => onPage,
    createElement: () => {
      let of = ''
      return {
        getContext: () => ({ drawImage: (v: Fake) => (of = v.name) }),
        toDataURL: () => {
          log.push(`copied ${of}`)
          return `frame of ${of}`
        }
      }
    }
  })
  lib = await import('@/lib/leavingVideos')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('a video that leaves the page', () => {
  it('stops at once, and is copied and let go only a moment later', () => {
    const old = video('countdown')
    leave(old)
    expect(old.paused).toBe(true)
    expect(log).toEqual([])
    vi.advanceTimersByTime(1400)
    expect(log).toEqual([])
    vi.advanceTimersByTime(200)
    expect(log).toEqual(['copied countdown', 'let go countdown'])
    expect(lib.lastFrameOf('media://countdown')).toBe('frame of countdown')
  })

  it('waits for the new one to have its picture, but not for ever', () => {
    const fireworks = video('fireworks', undefined, 0)
    onPage = [fireworks]
    leave(video('countdown'))
    vi.advanceTimersByTime(3000)
    expect(log).toEqual([])
    fireworks.readyState = 2
    vi.advanceTimersByTime(300)
    expect(log).toEqual(['copied countdown', 'let go countdown'])

    log = []
    fireworks.readyState = 0
    leave(video('another'))
    vi.advanceTimersByTime(4900)
    expect(log).toEqual([])
    vi.advanceTimersByTime(600)
    expect(log).toEqual(['copied another', 'let go another'])
  })

  it('does not wait for a still, which never plays', () => {
    onPage = [{ ...video('thumbnail', undefined, 1), autoplay: false }]
    leave(video('countdown'))
    vi.advanceTimersByTime(1600)
    expect(log).toContain('let go countdown')
  })

  it('goes one at a time', () => {
    leave(video('a'))
    leave(video('b'))
    vi.advanceTimersByTime(1500)
    expect(log).toEqual(['copied a', 'let go a'])
    vi.advanceTimersByTime(250)
    expect(log).toEqual(['copied a', 'let go a', 'copied b', 'let go b'])
  })

  it('never keeps more than four waiting, however fast they leave', () => {
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) leave(video(name))
    expect(log.filter((l) => l.startsWith('let go'))).toEqual(['let go a', 'let go b'])
  })
})

describe('its last frame', () => {
  it('is copied at once when the same video is already opening again', () => {
    onPage = [video('again', 'media://background', 0)]
    leave(video('background'))
    expect(log).toEqual(['copied background'])
    expect(lib.lastFrameOf('media://background')).toBe('frame of background')
  })

  it('is there for the same video put up again before it was let go, and is copied once', () => {
    leave(video('background'))
    expect(lib.lastFrameOf('media://background')).toBe('frame of background')
    vi.advanceTimersByTime(2000)
    expect(log).toEqual(['copied background', 'let go background'])
  })

  it('is not kept of one nobody comes back to: that goes at once', () => {
    leave(video('countdown'), null)
    expect(log).toEqual(['let go countdown'])
  })

  it('is not kept of one that never had a picture', () => {
    leave(video('unopened', undefined, 1))
    vi.advanceTimersByTime(3000)
    expect(log).toEqual(['let go unopened'])
    expect(lib.lastFrameOf('media://unopened')).toBeUndefined()
  })
})
