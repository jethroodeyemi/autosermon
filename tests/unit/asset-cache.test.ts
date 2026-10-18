/**
 * The renderer's media URL cache heals by itself.
 *
 * After a whole ProPresenter library was imported with the app open, imported
 * slides drew black and a clicked background never reached the program until
 * a reload: a refresh asked for mid-refresh was dropped, and an id that missed
 * once was never asked for again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetsChanged, changeTouchesAssets, reloadAssets, resetAssetCache, resolveAsset, onAssetsChanged } from '../../src/renderer/src/lib/assets'

let urls: Record<string, string>
let urlsCalls: number
let pending: Array<() => void>
let single: Record<string, string | undefined>

beforeEach(() => {
  vi.useFakeTimers()
  resetAssetCache()
  urls = {}
  urlsCalls = 0
  pending = []
  single = {}
  ;(globalThis as unknown as { window: unknown }).window = {
    autosermon: {
      // Held until released, so a second refresh can arrive while one is under way.
      'media:urls': () =>
        new Promise<Record<string, string>>((resolve) => {
          urlsCalls += 1
          const snapshot = { ...urls }
          pending.push(() => resolve(snapshot))
        }),
      'media:url': (id: string) => (single[id] ? Promise.resolve(single[id]) : Promise.reject(new Error('gone'))),
      on: () => () => undefined
    }
  }
})

afterEach(() => {
  vi.useRealTimers()
})

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('the media URL cache', () => {
  it('runs a refresh asked for while one was under way, once it is done', async () => {
    urls = { a: 'asset://media/a.jpg' }
    void reloadAssets()
    // The import adds a picture while the first refresh is still out.
    urls = { a: 'asset://media/a.jpg', b: 'asset://media/b.jpg' }
    assetsChanged()
    assetsChanged()
    expect(urlsCalls).toBe(1)
    pending.shift()?.()
    await flush()
    expect(urlsCalls, 'the refresh asked for mid-refresh was dropped').toBe(2)
    pending.shift()?.()
    await flush()
    expect(resolveAsset('b')).toBe('asset://media/b.jpg')
  })

  it('asks again for an id that missed, after a while, and paints when it arrives', async () => {
    const painted = vi.fn()
    onAssetsChanged(painted)
    expect(resolveAsset('late')).toBeUndefined()
    await flush()
    // Still being imported: the lookup failed. Now it is there.
    single.late = 'asset://media/late.jpg'
    expect(resolveAsset('late'), 'asked again at once, every paint').toBeUndefined()
    vi.advanceTimersByTime(2000)
    expect(painted, 'nothing asked for a repaint after the miss').toHaveBeenCalled()
    expect(resolveAsset('late')).toBeUndefined()
    await flush()
    expect(resolveAsset('late')).toBe('asset://media/late.jpg')
  })

  it('asks for a missing id even before the first full refresh has answered', async () => {
    single.x = 'asset://media/x.jpg'
    void reloadAssets()
    expect(resolveAsset('x')).toBeUndefined()
    await flush()
    expect(resolveAsset('x')).toBe('asset://media/x.jpg')
  })
})

describe('which library changes fetch the URL map again', () => {
  it('only a media change, a change that names nothing, or items in bulk', () => {
    expect(changeTouchesAssets(['media'])).toBe(true)
    expect(changeTouchesAssets(undefined)).toBe(true)
    // An import or a restore: items without their ids, which can bring their slides' pictures.
    expect(changeTouchesAssets(['items', 'folders'], null)).toBe(true)
    // A song saved, a playlist edited, a schedule written, a translation installed.
    expect(changeTouchesAssets(['items', 'playlists', 'trash'], ['a'])).toBe(false)
    expect(changeTouchesAssets(['playlists'])).toBe(false)
    expect(changeTouchesAssets(['schedules'])).toBe(false)
    expect(changeTouchesAssets([])).toBe(false)
  })
})
