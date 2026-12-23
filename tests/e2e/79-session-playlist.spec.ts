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
 * The editor offers None or a list by its name, and the director follows a list the
 * service names (@shared/service-playlist), never the library's first.
 */
test('the session editor offers None or a list by its own name, and the director follows the list the service names', async () => {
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
  const link = dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })

  // An item with no list says None: there is no "Service playlist" to choose, which read as attached at random (12 Oct).
  const welcome = h.page.locator('[role="row"]', { hasText: 'Welcome' }).first()
  await expect(welcome, 'the schedule row never appeared').toBeVisible({ timeout: 10_000 })
  await welcome.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(link).toHaveText('None')
  await link.click()
  const options = h.page.getByRole('listbox', { name: 'Presentation or playlist' }).getByRole('option')
  await expect(options.first()).toHaveText('None')
  await expect(options.filter({ hasText: 'Service playlist' })).toHaveCount(0)
  await expect(options.filter({ hasText: 'Closing songs' })).toHaveCount(1)
  await h.page.keyboard.press('Escape')
  // Esc closes the list, not the dialog under it.
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()

  // The director follows the list another item names.
  const resolved = await invoke<DirectorState>(h.page, 'director:use', schedule.id, null)
  expect(resolved.playlistId, 'the director follows no list the service names').toBe(send.id)

  // The item that names it shows it.
  const closingRow = h.page.locator('[role="row"]', { hasText: 'Closing Songs' }).first()
  await closingRow.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(link).toHaveAttribute('data-value', `playlist:${send.id}`)

  await h.close()
})
