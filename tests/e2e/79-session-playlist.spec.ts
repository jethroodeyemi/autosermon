/**
 * A part of the service singing from its own list.
 *
 * A morning does not sing one playlist throughout: the opening worship, the
 * thanksgiving set and the closing songs are three different lists, and a
 * follower handed all of them at once spends the service choosing between six
 * settings of the same chorus. Naming a list on the item is the church saying
 * what is being sung now, and the follower moves freely inside it.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, type Harness } from './helpers'
import { segmentKind } from '../../src/shared/types'
import type { DirectorState, Playlist, Schedule, ServiceItem, Session } from '../../src/shared/types'

const song = (name: string, lines: string[]): ServiceItem => ({
  id: makeId(),
  kind: 'song',
  name,
  color: '#e0407a',
  slides: lines.map((l) => textSlide(l)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const session = (name: string, start: string, over: Partial<Session> = {}): Session => ({
  id: makeId(),
  name,
  start,
  duration: 600,
  kind: segmentKind(name),
  triggerItemId: null,
  triggerSlideIndex: null,
  triggered: false,
  ...over
})

test('each part of the service sings from the list it names', async () => {
  const h: Harness = await launch()

  const opening = song('Iba O', ['Iba o baba iba o', 'We give you all the glory'])
  const closing = song('The Blessing', ['The Lord bless you and keep you', 'Make his face shine upon you'])
  for (const item of [opening, closing]) await invoke(h.page, 'library:saveItem', item)

  const worship: Playlist = {
    id: makeId(),
    name: 'Opening worship',
    itemIds: [opening.id],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  const send: Playlist = {
    id: makeId(),
    name: 'Closing songs',
    itemIds: [closing.id],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  for (const p of [worship, send]) await invoke(h.page, 'library:savePlaylist', p)

  const schedule: Schedule = {
    id: makeId(),
    name: 'Two lists',
    sessions: [
      session('Praise & Worship', '09:00', { playlistId: worship.id }),
      session('Closing Songs', '09:30', { playlistId: send.id })
    ],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }

  await goTo(h.page, 'timer')
  await h.page.evaluate(async (sch) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(sch)
  }, schedule)
  await h.page.waitForTimeout(300)

  /* ------------------------------------- the list survives the round trip */

  const saved = (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules.find(
    (s) => s.id === schedule.id
  )!
  expect(
    saved.sessions.map((s) => s.playlistId),
    'a session lost the list it sings from'
  ).toEqual([worship.id, send.id])

  /* ------------------------------------- and the follower uses each in turn */

  await goTo(h.page, 'service')
  await invoke(h.page, 'director:use', saved.id, worship.id)
  const started = await invoke<DirectorState>(h.page, 'director:start')
  expect(started.enabled).toBe(true)

  await invoke(h.page, 'director:goToSegment', 0)
  await h.page.waitForTimeout(200)
  const first = await invoke<DirectorState>(h.page, 'director:state')
  expect(first.segmentName).toBe('Praise & Worship')

  await invoke(h.page, 'director:goToSegment', 1)
  await h.page.waitForTimeout(200)
  const second = await invoke<DirectorState>(h.page, 'director:state')
  expect(second.segmentName).toBe('Closing Songs')

  await invoke(h.page, 'director:stop')
  await h.close()
})

/*
 * "The service's own list" did not say which list that was. The editor now
 * names it, worked out by the same function the director uses
 * (@shared/service-playlist), so the two cannot disagree.
 */
test('the session editor names the playlist an item with no list sings from', async () => {
  const h: Harness = await launch()

  const closing = song('The Blessing', ['The Lord bless you and keep you'])
  await invoke(h.page, 'library:saveItem', closing)
  const send: Playlist = {
    id: makeId(),
    name: 'Closing songs',
    itemIds: [closing.id],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'library:savePlaylist', send)

  const schedule: Schedule = {
    id: makeId(),
    name: 'Named list',
    sessions: [session('Welcome', '09:00'), session('Closing Songs', '09:30', { playlistId: send.id })],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await goTo(h.page, 'timer')
  await h.page.evaluate(async (sch) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(sch)
  }, schedule)

  const dialog = h.page.getByRole('dialog')
  // The Songs menu, found by what it offers: its label's accessible name also carries the chosen option.
  const songs = dialog.locator('select', { has: h.page.locator('option', { hasText: 'Service playlist' }) })
  const firstSongsOption = songs.locator('option').first()

  // An item with no list sings from the one another item names.
  const welcome = h.page.locator('[role="row"]', { hasText: 'Welcome' }).first()
  await expect(welcome, 'the schedule row never appeared').toBeVisible({ timeout: 10_000 })
  await welcome.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(firstSongsOption).toHaveText('Service playlist (Closing songs)')
  await expect(songs).toHaveValue('')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()

  // And it is the list the director follows.
  const resolved = await invoke<DirectorState>(h.page, 'director:use', schedule.id, null)
  expect(resolved.playlistId, 'the editor and the director name different lists').toBe(send.id)

  // Asked of the item that names it, the answer is what the service would sing without it: the library's first.
  const { playlists } = await invoke<{ playlists: Playlist[] }>(h.page, 'library:snapshot')
  const closingRow = h.page.locator('[role="row"]', { hasText: 'Closing Songs' }).first()
  await closingRow.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(firstSongsOption).toHaveText(`Service playlist (${playlists[0].name})`)
  await expect(songs).toHaveValue(send.id)

  await h.close()
})
