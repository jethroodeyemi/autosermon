/**
 * Dragging a presentation to a new place in the running order.
 *
 * The rows are draggable, the above/below indicator draws, and the handler
 * computes the right index — but the row sits inside the list, and the row's
 * drop handler never stopped the event, so the list's own handler ran on the
 * same drop and re-appended the item to the END. The indicator said one thing
 * and the running order did another.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, libraryReady, storeState, type Harness } from './helpers'
import type { Playlist, ServiceItem } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})
test.afterAll(async () => {
  await h?.close()
})

const order = async (): Promise<string[]> => {
  const playlists = await storeState<Playlist[]>(h.page, 'playlists')
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const active = await storeState<string | null>(h.page, 'activePlaylistId')
  const playlist = playlists.find((p) => p.id === active) ?? playlists[0]
  return playlist.itemIds.map((id) => items.find((i) => i.id === id)?.name ?? id)
}

/*
 * A row of the running order, in the Library tab's lower list. Scoped to it
 * because "Service Assets" is also a folder above, and a text match finds that
 * first.
 */
const row = (name: string) =>
  h.page
    .locator('[data-library-region="bottom"][data-shows="playlist"] button', { hasText: name })
    .first()

test('the sample playlist starts in a known order', async () => {
  expect(await order()).toEqual(['Service Assets', 'Amazing Grace', 'Sample Sermon', 'Untitled presentation'])
})

test('dragging the last item onto the first puts it first, not back at the end', async () => {
  const before = await order()
  const last = before[before.length - 1]

  await row(last).dragTo(row(before[0]))
  await h.page.waitForTimeout(600)

  const after = await order()
  expect(
    after[0],
    `dropping "${last}" on "${before[0]}" left the order as ${JSON.stringify(after)} — the drop bubbled ` +
      `to the list handler, which appends to the end whatever the row handler just worked out`
  ).toBe(last)
  expect(after.length, 'reordering must not add or lose an item').toBe(before.length)
  expect([...after].sort(), 'reordering must not change which items are in the playlist').toEqual(
    [...before].sort()
  )
})

test('dropping below a row puts the item after it, not at the end', async () => {
  /*
   * The indicator draws above or below depending on which half of the row the
   * pointer is in, so the drop has to land in the lower half to mean "after".
   * This is the case that used to be indistinguishable from the bug: with the
   * list handler also firing, "after row 1" and "last" were the same result
   * whenever row 1 was second-to-last.
   */
  const before = await order()
  const moved = before[0]
  const onto = before[1]
  const box = await row(onto).boundingBox()
  expect(box, 'the target row is not on screen').not.toBeNull()

  await row(moved).dragTo(row(onto), { targetPosition: { x: box!.width / 2, y: box!.height - 3 } })
  await h.page.waitForTimeout(600)

  const after = await order()
  expect(after.indexOf(moved), 'the item did not move past the row it was dropped below').toBe(
    after.indexOf(onto) + 1
  )
  expect(
    after[after.length - 1],
    'the item was appended to the end instead of landing where it was dropped'
  ).toBe(before[before.length - 1])
  expect([...after].sort()).toEqual([...before].sort())
})

test('a reorder survives a reload, because it was written to the playlist', async () => {
  const saved = await order()
  await invoke(h.page, 'library:snapshot')
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 20_000 })
  await libraryReady(h.page)
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(600)

  expect(await order(), 'the order shown after a reload is not the one that was saved').toEqual(saved)
})
