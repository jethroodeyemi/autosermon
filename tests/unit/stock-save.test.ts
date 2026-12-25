/**
 * Saving a Commons picture whose title Windows would refuse as a file name.
 *
 * The download used to wait in a temp file named after the Commons title.
 * Commons allows ? * and " in titles and Windows does not, so writing it
 * failed and the save with it; a title near Commons' length limit failed on
 * every system. The staging name is now the app's own, and the title only
 * ever reaches the asset's name.
 */
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StockResult } from '../../src/shared/ipc'
import type { MediaAsset } from '../../src/shared/types'

vi.mock('../../src/main/services/media', () => ({ VIDEO_EXTENSIONS: ['mp4', 'webm', 'mov', 'm4v'] }))

import stock, { stagingPath } from '../../src/main/services/stock'

const picture = (title: string): StockResult => ({
  id: `File:${title}.jpg`,
  title,
  kind: 'image',
  author: 'Someone',
  licence: 'CC BY-SA 4.0',
  pageUrl: 'https://commons.wikimedia.org/wiki/File:x.jpg'
})

/** The stock service against a stand-in media library, with Commons faked. */
async function harness() {
  const handlers = new Map<string, (...args: never[]) => unknown>()
  const staged: string[] = []
  const updates: Array<Partial<MediaAsset>> = []
  const media = {
    importPaths: async (paths: string[]) => {
      // The file has to be really there, under a name the system accepted.
      for (const p of paths) {
        expect(existsSync(p)).toBe(true)
        staged.push(p)
      }
      return [{ id: 'a1', name: basename(paths[0]), file: 'hash.jpg' } as MediaAsset]
    },
    update: (_id: string, patch: Partial<MediaAsset>) => updates.push(patch),
    flush: async () => undefined
  }
  const ctx = {
    handle: (key: string, fn: (...args: never[]) => unknown) => handlers.set(key, fn),
    emit: () => undefined,
    services: { media }
  }
  await stock.register(ctx as never)
  const save = handlers.get('stock:save') as unknown as (r: StockResult, folder: string | null) => Promise<{ ok: boolean; error?: string }>
  const search = handlers.get('stock:search') as unknown as (kind: 'image' | 'video', query: string) => Promise<StockResult[]>
  return { save, search, staged, updates }
}

const commons = (): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('https://commons.wikimedia.org/w/api.php')) {
        return new Response(
          JSON.stringify({ query: { pages: { '1': { imageinfo: [{ url: 'https://upload.wikimedia.org/a/b/Pic.jpg' }] } } } }),
          { status: 200 }
        )
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { status: 200 })
    })
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('stock save', () => {
  it('stages under a name of its own, keeping only the extension', () => {
    const own = /^autosermon-stock-42-[0-9a-f-]{36}\./
    expect(basename(stagingPath('Is this a cat?.jpg', 42))).toMatch(new RegExp(`${own.source}jpg$`))
    expect(basename(stagingPath('"Star*".WEBM', 42))).toMatch(new RegExp(`${own.source}webm$`))
    expect(basename(stagingPath(`${'x'.repeat(300)}.png`, 42))).toMatch(new RegExp(`${own.source}png$`))
    // Two saves in the same millisecond never share a staging file.
    expect(stagingPath('Pic.jpg', 42)).not.toBe(stagingPath('Pic.jpg', 42))
  })

  it.each(['Is this a cat?', 'Star*', '"Quoted"', 'x'.repeat(250)])('saves a picture titled %s', async (title) => {
    commons()
    const { save, staged, updates } = await harness()
    const result = await save(picture(title), null)
    expect(result).toEqual({ ok: true, id: 'a1' })
    expect(staged).toHaveLength(1)
    expect(basename(staged[0])).toMatch(/^autosermon-stock-\d+-[0-9a-f-]{36}\.jpg$/)
    // The staging copy is gone and the title is what the operator sees.
    expect(existsSync(staged[0])).toBe(false)
    expect(updates[0]?.name).toBe(title)
  })

  it('names an untitled result from its Commons file name', async () => {
    commons()
    const { save, updates } = await harness()
    await save({ ...picture('Sunrise?'), title: '' }, null)
    expect(updates[0]?.name).toBe('Sunrise?')
  })
})

describe('stock search', () => {
  const refusal = (code: string): Response => new Response(JSON.stringify({ error: { code, info: 'Not now.' } }), { status: 200 })
  const found = (): Response =>
    new Response(
      JSON.stringify({
        query: { pages: { '1': { title: 'File:Sunrise.jpg', imageinfo: [{ url: 'https://upload.wikimedia.org/a/Sunrise.jpg', thumburl: 'https://upload.wikimedia.org/a/320px-Sunrise.jpg' }] } } }
      }),
      { status: 200 }
    )

  it('asks again when Commons is too busy, which it is at random', async () => {
    let asked = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (!url.startsWith('https://commons.wikimedia.org/w/api.php')) return new Response(new Uint8Array([0xff, 0xd8]), { status: 200, headers: { 'content-type': 'image/jpeg' } })
        return ++asked <= 2 ? refusal('cirrussearch-too-busy-error') : found()
      })
    )
    const { search } = await harness()
    expect((await search('image', 'sunrise')).map((r) => r.title)).toEqual(['Sunrise'])
    expect(asked).toBe(3)
  })

  it('says Commons is busy when it keeps refusing, rather than that nothing was found', async () => {
    const fetch = vi.fn(async () => refusal('cirrussearch-too-busy-error'))
    vi.stubGlobal('fetch', fetch)
    const { search } = await harness()
    await expect(search('image', 'sunrise')).rejects.toThrow('Wikimedia Commons is busy.')
    expect(fetch).toHaveBeenCalledTimes(4)
  }, 10_000)

  it('asks once when the refusal is of another kind', async () => {
    const fetch = vi.fn(async () => refusal('badvalue'))
    vi.stubGlobal('fetch', fetch)
    const { search } = await harness()
    await expect(search('image', 'sunrise')).rejects.toThrow('Wikimedia Commons is busy.')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
