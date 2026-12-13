import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { keepSongOrder, loadSongOrders, resetSongOrders, songOrders, songOrdersSaved } from '../../src/main/services/director/song-orders'

describe('song orders', () => {
  let dir = ''
  afterEach(() => {
    resetSongOrders()
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  it('keeps the order a song was sung in, and reads it back at the next service', async () => {
    dir = mkdtempSync(join(tmpdir(), 'orders-'))
    await loadSongOrders(dir)
    expect(songOrders('song-1')).toEqual([])
    keepSongOrder('song-1', ['v1', 'c', 'v2', 'c', 'b', 'c'])
    await songOrdersSaved()
    resetSongOrders()
    await loadSongOrders(dir)
    expect(songOrders('song-1')).toEqual([['v1', 'c', 'v2', 'c', 'b', 'c']])
  })

  it('keeps the last six services of a song, oldest first', async () => {
    dir = mkdtempSync(join(tmpdir(), 'orders-'))
    await loadSongOrders(dir)
    for (let i = 0; i < 8; i += 1) keepSongOrder('s', ['a', `x${i}`])
    await songOrdersSaved()
    const kept = songOrders('s')
    expect(kept).toHaveLength(6)
    expect(kept[0]).toEqual(['a', 'x2'])
    expect(kept[5]).toEqual(['a', 'x7'])
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'song-orders.json'), 'utf8')))).toEqual(['s'])
  })

  it('keeps nothing of a song that never left its first slide', async () => {
    dir = mkdtempSync(join(tmpdir(), 'orders-'))
    await loadSongOrders(dir)
    keepSongOrder('s', ['a'])
    expect(songOrders('s')).toEqual([])
  })

  it('reads a damaged file as no orders', async () => {
    dir = mkdtempSync(join(tmpdir(), 'orders-'))
    writeFileSync(join(dir, 'song-orders.json'), '{ not json')
    await loadSongOrders(dir)
    expect(songOrders('s')).toEqual([])
  })
})
