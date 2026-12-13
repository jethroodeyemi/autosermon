/**
 * How the room sang each song before.
 *
 * A church's way through a song is mostly its own and mostly the same each
 * time: verse 1, the chorus, verse 2, the chorus twice, the bridge. The file
 * keeps its sections in one order and the room sings another, and the follower
 * cannot know the room's way on from the file: on 7 services (8 Dec 2026) a
 * fifth of the moves went back to a slide sung before and a tenth skipped one.
 * So the order the room sang each song in is kept here at the end of the song,
 * and the next time the song is sung the follower starts from it
 * (song-follower.ts `remember`).
 *
 * In the library folder, song-orders.json: per song, the orders of its last
 * services, newest last, as slide ids, so a song edited since keeps what it
 * knew of the slides it still has.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Id } from '@shared/types'
import { writeJsonAtomic } from '../formats'

/** The services kept per song. */
const KEEP = 6

type Orders = Record<Id, Array<{ at: number; order: Id[] }>>

let orders: Orders = {}
let file = ''
/** Writes one after another, so two songs ending close together cannot race for the file. */
let saving: Promise<void> = Promise.resolve()

/** Read the orders kept in `libraryDir`. Nothing kept, or a file that cannot be read, is no orders. */
export const loadSongOrders = async (libraryDir: string): Promise<void> => {
  file = join(libraryDir, 'song-orders.json')
  try {
    const read = JSON.parse(await readFile(file, 'utf8')) as unknown
    orders = read && typeof read === 'object' && !Array.isArray(read) ? (read as Orders) : {}
  } catch {
    orders = {}
  }
}

/** The orders song `itemId` was sung in, oldest first, as slide ids. */
export const songOrders = (itemId: Id): Id[][] => (orders[itemId] ?? []).map((o) => o.order).filter((o) => Array.isArray(o))

/** The room sang song `itemId` in this order of slides (two at least, or it says nothing). */
export const keepSongOrder = (itemId: Id, order: Id[]): void => {
  if (order.length < 2) return
  const kept = [...(orders[itemId] ?? []), { at: Date.now(), order }]
  orders = { ...orders, [itemId]: kept.slice(-KEEP) }
  if (!file) return
  const to = file
  const snapshot = orders
  saving = saving.then(() => writeJsonAtomic(to, snapshot)).catch(() => undefined)
}

/** Every order kept so far is on disk. */
export const songOrdersSaved = (): Promise<void> => saving

/** For tests: forget everything, and keep nothing on disk. */
export const resetSongOrders = (): void => {
  orders = {}
  file = ''
}
