/**
 * The stream's cameras kept open (stream/feeds.ts): a camera added or
 * changed is the only one opened, so the one on air stays on air; one that
 * drops out mid-service shows as missing at once and comes back by itself,
 * as a video input layer does; and two identical cameras are opened apart.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FeedKeeper, REOPEN_MS, feedKey, type Feed, type WantedFeed } from '@/stream/feeds'

const SIZE = { width: 1920, height: 1080, fps: 30 }

interface FakeTrack {
  deviceId: string
  stopped: boolean
  end: () => void
}

/** A pretend system: its cameras by id and name, what each open asked for, and the tracks it handed out. */
const system = () => {
  let devices: Array<{ deviceId: string; label: string }> = []
  const asked: string[] = []
  const tracks: FakeTrack[] = []
  const refuse = new Set<string>()
  const listeners = new Set<() => void>()
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: async () => devices.map((d) => ({ ...d, kind: 'videoinput', groupId: '', toJSON: () => ({}) })),
      getUserMedia: async (c: MediaStreamConstraints) => {
        const id = ((c.video as MediaTrackConstraints).deviceId as { exact: string }).exact
        asked.push(id)
        if (refuse.has(id)) throw Object.assign(new Error('busy'), { name: 'NotReadableError' })
        const ended = new Set<() => void>()
        const track: FakeTrack = {
          deviceId: id,
          stopped: false,
          end: () => ended.forEach((f) => f())
        }
        tracks.push(track)
        const media = {
          getVideoTracks: () => [
            {
              getSettings: () => ({ deviceId: id }),
              addEventListener: (_: string, f: () => void) => ended.add(f)
            }
          ],
          getTracks: () => [{ stop: () => (track.stopped = true) }]
        }
        return media as unknown as MediaStream
      },
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f)
    }
  })
  return {
    asked,
    tracks,
    refuse,
    plug: (list: Array<[string, string]>) => {
      devices = list.map(([deviceId, label]) => ({ deviceId, label }))
    },
    /** The system says its devices changed. */
    changed: () => listeners.forEach((f) => f()),
    listening: () => listeners.size
  }
}

/** A keeper, and what it last said. */
const keep = () => {
  let last: ReadonlyMap<string, Feed> = new Map()
  const k = new FeedKeeper((now) => (last = now))
  return { k, feeds: () => last }
}

const settle = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms)
}

const cam = (key: string, label: string, index = 0): WantedFeed => ({ key, label, index })

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the cameras wanted change', () => {
  it('adding a camera opens that one and keeps the one on air as it is', async () => {
    const sys = system()
    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam']
    ])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'Pulpit cam')], SIZE)
    await settle()
    const onAir = feeds().get('cam:1')?.stream
    expect(onAir).toBeTruthy()

    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Choir cam')], SIZE)
    await settle()
    expect(feeds().get('cam:1')?.stream).toBe(onAir)
    expect(feeds().get('cam:2')?.status).toBe('ok')
    expect(sys.asked).toEqual(['a', 'b'])
    expect(sys.tracks[0].stopped).toBe(false)
    k.close()
  })

  it('changing one camera’s device reopens that one only, and a camera removed is let go', async () => {
    const sys = system()
    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam'],
      ['c', 'Wide cam']
    ])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Choir cam')], SIZE)
    await settle()
    const pulpit = feeds().get('cam:1')?.stream

    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Wide cam')], SIZE)
    await settle()
    expect(feeds().get('cam:1')?.stream).toBe(pulpit)
    expect(sys.asked).toEqual(['a', 'b', 'c'])
    expect(sys.tracks[1].stopped).toBe(true)

    k.set([cam('cam:1', 'Pulpit cam')], SIZE)
    await settle()
    expect([...feeds().keys()]).toEqual(['cam:1'])
    expect(sys.tracks[2].stopped).toBe(true)
    expect(sys.tracks[0].stopped).toBe(false)
    k.close()
  })

  it('the same cameras at the same size open nothing; another size opens them again', async () => {
    const sys = system()
    sys.plug([['a', 'Pulpit cam']])
    const { k } = keep()
    k.set([cam('cam:1', 'Pulpit cam')], SIZE)
    await settle()
    k.set([cam('cam:1', 'Pulpit cam')], { ...SIZE })
    await settle()
    expect(sys.asked).toEqual(['a'])
    k.set([cam('cam:1', 'Pulpit cam')], { width: 1280, height: 720, fps: 30 })
    await settle()
    expect(sys.asked).toEqual(['a', 'a'])
    expect(sys.tracks[0].stopped).toBe(true)
    k.close()
  })

  it('close lets every camera go and stops listening', async () => {
    const sys = system()
    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam']
    ])
    const { k } = keep()
    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Choir cam')], SIZE)
    await settle()
    expect(sys.listening()).toBe(1)
    k.close()
    expect(sys.tracks.every((t) => t.stopped)).toBe(true)
    expect(sys.listening()).toBe(0)
  })
})

describe('a camera that drops out', () => {
  it('shows as missing at once, and comes back by itself when it is plugged back in', async () => {
    const sys = system()
    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam']
    ])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Choir cam')], SIZE)
    await settle()
    const choir = feeds().get('cam:2')?.stream

    // Unplugged mid-service.
    sys.plug([['b', 'Choir cam']])
    sys.tracks[0].end()
    expect(feeds().get('cam:1')).toMatchObject({ status: 'missing', stream: null })

    // Tried again shortly: still not there, so it waits to be plugged back in.
    await settle(REOPEN_MS)
    expect(feeds().get('cam:1')?.status).toBe('missing')
    const tries = sys.asked.length
    await settle(REOPEN_MS * 3)
    expect(sys.asked.length).toBe(tries)

    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam']
    ])
    sys.changed()
    await settle()
    expect(feeds().get('cam:1')?.status).toBe('ok')
    expect(feeds().get('cam:1')?.stream).toBeTruthy()
    // The other camera was never touched.
    expect(feeds().get('cam:2')?.stream).toBe(choir)
    expect(sys.asked.filter((id) => id === 'b')).toEqual(['b'])
    k.close()
  })

  it('a camera that stops and is still listed, such as a capture card resetting, is opened again a few seconds later', async () => {
    const sys = system()
    sys.plug([['a', 'Capture card']])
    const { k, feeds } = keep()
    k.set([cam('program', 'Capture card')], SIZE)
    await settle()
    sys.tracks[0].end()
    expect(feeds().get('program')?.status).toBe('missing')
    await settle(REOPEN_MS)
    expect(feeds().get('program')?.status).toBe('ok')
    expect(sys.asked).toEqual(['a', 'a'])
    k.close()
  })

  it('one that would not open, such as another app having it, is tried every few seconds until it opens', async () => {
    const sys = system()
    sys.plug([['a', 'Pulpit cam']])
    sys.refuse.add('a')
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'Pulpit cam')], SIZE)
    await settle()
    expect(feeds().get('cam:1')?.status).toBe('failed')
    await settle(REOPEN_MS)
    expect(sys.asked).toEqual(['a', 'a'])
    sys.refuse.delete('a')
    await settle(REOPEN_MS)
    expect(feeds().get('cam:1')?.status).toBe('ok')
    await settle(REOPEN_MS * 3)
    expect(sys.asked).toEqual(['a', 'a', 'a'])
    k.close()
  })

  it('a retry that fails as before says nothing, so the pictures of it are not drawn again', async () => {
    const sys = system()
    sys.plug([['a', 'Pulpit cam']])
    sys.refuse.add('a')
    let told = 0
    const k = new FeedKeeper(() => (told += 1))
    k.set([cam('cam:1', 'Pulpit cam')], SIZE)
    await settle()
    // Once for the camera wanted, once for its first failure.
    expect(told).toBe(2)
    await settle(REOPEN_MS * 3)
    expect(sys.asked).toEqual(['a', 'a', 'a', 'a'])
    expect(told).toBe(2)
    sys.refuse.delete('a')
    await settle(REOPEN_MS)
    expect(told).toBe(3)
    k.close()
  })

  it('a change to the devices leaves the healthy cameras alone', async () => {
    const sys = system()
    sys.plug([
      ['a', 'Pulpit cam'],
      ['b', 'Choir cam']
    ])
    const { k } = keep()
    k.set([cam('cam:1', 'Pulpit cam'), cam('cam:2', 'Choir cam')], SIZE)
    await settle()
    sys.changed()
    await settle()
    expect(sys.asked).toEqual(['a', 'b'])
    k.close()
  })
})

describe('two identical cameras', () => {
  it('are opened apart by which of the name each one is', async () => {
    const sys = system()
    sys.plug([
      ['one', 'USB Video'],
      ['two', 'USB Video']
    ])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'USB Video', 0), cam('cam:2', 'USB Video', 1)], SIZE)
    await settle()
    expect(sys.asked).toEqual(['one', 'two'])
    expect(feeds().get('cam:1')?.status).toBe('ok')
    expect(feeds().get('cam:2')?.status).toBe('ok')
    k.close()
  })

  it('with one unplugged, the other is not its stand-in, and each gets its own back', async () => {
    const sys = system()
    sys.plug([
      ['one', 'USB Video'],
      ['two', 'USB Video']
    ])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'USB Video', 0), cam('cam:2', 'USB Video', 1)], SIZE)
    await settle()

    sys.plug([['two', 'USB Video']])
    sys.tracks[0].end()
    await settle(REOPEN_MS)
    // Only the second is plugged in, and it is open as the second.
    expect(feeds().get('cam:1')?.status).toBe('missing')
    expect(sys.asked.filter((id) => id === 'two')).toEqual(['two'])

    // Back, and listed after the other this time: the first camera gets its own again.
    sys.plug([
      ['two', 'USB Video'],
      ['one', 'USB Video']
    ])
    sys.changed()
    await settle()
    expect(feeds().get('cam:1')?.status).toBe('ok')
    expect(sys.asked.at(-1)).toBe('one')
    k.close()
  })

  it('two sources set to the very same device both show it, as they did before devices could be told apart', async () => {
    const sys = system()
    sys.plug([['one', 'USB Video']])
    const { k, feeds } = keep()
    k.set([cam('cam:1', 'USB Video'), cam('cam:2', 'USB Video')], SIZE)
    await settle()
    expect(feeds().get('cam:1')?.status).toBe('ok')
    expect(feeds().get('cam:2')?.status).toBe('ok')
    k.close()
  })

  it('share a key between the windows by name and index', () => {
    expect(feedKey('USB Video')).toBe('USB Video#0')
    expect(feedKey('USB Video', 1)).not.toBe(feedKey('USB Video'))
  })
})
