/**
 * The ProPresenter text files, end to end: the plan holds in the main process,
 * every kind of content writes what a text element bound to the files would show,
 * blackout empties them, turning the switch on writes the current frame at once,
 * and a folder that could not be made is tried again.
 *
 * The switch is a Standard feature. Only the Integrations page checked it, so a
 * settings import or the assistant turned the output on for a Free profile and
 * the files were written all the same.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { ServiceItem, Slide } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const P = '132pp'
const scratch = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132pp-'))
const watched = join(scratch, 'watched')
const read = (name: string, dir = watched): string => {
  const file = join(dir, name)
  return existsSync(file) ? readFileSync(file, 'utf8') : '(missing)'
}

/** A profile signed in on Standard, the same account.json the app keeps after a gateway sync. */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132pp-std-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec132@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

async function goLive(h: Harness): Promise<void> {
  await invoke(h.page, 'program:setDisplay', null)
  await invoke(h.page, 'program:setLive', true)
}

test.afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

test.describe('below the plan', () => {
  let free: Harness
  test.beforeAll(async () => {
    free = await launch()
  })
  test.afterAll(async () => {
    await free?.close()
  })

  test('a Free profile with the switch on and a folder set writes nothing', async () => {
    // What a settings import or the assistant does: the page that hides the switch is not involved.
    await invoke(free.page, 'settings:patch', { integrations: { proPresenter: true, proPresenterFolder: watched } })
    await goLive(free)
    await invoke(free.page, 'program:show', { type: 'message', text: 'must not reach the folder' })
    await free.page.waitForTimeout(1500)
    expect(existsSync(watched), 'the output wrote on a plan that does not include it').toBe(false)
  })
})

test.describe('on Standard', () => {
  let pro: Harness
  test.beforeAll(async () => {
    pro = await launch({ userData: standardProfile() })
    await goLive(pro)
  })
  test.afterAll(async () => {
    await invoke(pro?.page, 'settings:patch', { integrations: { proPresenter: false, proPresenterFolder: '' } }).catch(() => undefined)
    await invoke(pro?.page, 'program:setLive', false).catch(() => undefined)
    await pro?.close()
  })

  test('turning the switch on writes what is on air at once, without another change', async () => {
    await invoke(pro.page, 'program:show', { type: 'message', text: 'Already up' })
    expect(existsSync(watched)).toBe(false)
    await invoke(pro.page, 'settings:patch', { integrations: { proPresenter: true, proPresenterFolder: watched } })
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('Already up')
    // Each file is written on its own: the text is there a moment before the status.
    await expect.poll(() => read('autosermon-status.txt'), { timeout: 10_000 }).toBe('live')
  })

  test('a message is its text, with no reference', async () => {
    await invoke(pro.page, 'program:show', { type: 'message', text: 'Nursery to room 4' })
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('Nursery to room 4')
    expect(read('autosermon-reference.txt')).toBe('')
    expect(read('autosermon-translation.txt')).toBe('')
  })

  test('a slide is its visible text layers in order, titled by the slide', async () => {
    const layer = (id: string, text: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
      id,
      kind: 'text',
      name: id,
      rect: { x: 96, y: 108, w: 1700, h: 400 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text,
      highlights: [],
      linkedKey: null,
      ...over
    })
    const slide = {
      id: `${P}-s0`,
      kind: 'text',
      title: 'Welcome',
      background: { type: 'solid', value: '#101010' },
      transition: { kind: 'fade', duration: 220 },
      layers: [layer(`${P}-a`, 'First line'), layer(`${P}-b`, 'Not shown', { visible: false }), layer(`${P}-c`, 'Second line')]
    } as unknown as Slide
    const now = Date.now()
    const item = await invoke<ServiceItem>(pro.page, 'library:saveItem', {
      id: `${P}-item`,
      kind: 'presentation',
      name: `${P} slide`,
      color: '#8b9cf5',
      slides: [slide],
      tags: [],
      createdAt: now,
      updatedAt: now
    } as unknown as ServiceItem)
    await invoke(pro.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('First line\nSecond line')
    expect(read('autosermon-reference.txt')).toBe('Welcome')
    await invoke(pro.page, 'library:deleteItem', item.id).catch(() => undefined)
  })

  test('a note is its text, referenced by its kind', async () => {
    const note = { id: `${P}-note`, text: 'Grace is not earned', type: 'point', at: Date.now(), starred: false, shared: false }
    await invoke(pro.page, 'program:show', { type: 'note', note })
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('Grace is not earned')
    expect(read('autosermon-reference.txt')).toBe('point')
  })

  test('a verse writes its reference and translation beside the text', async () => {
    await invoke(pro.page, 'program:show', {
      type: 'scripture',
      verses: [{ book: 'John', chapter: 3, verse: 16, ref: 'John 3:16', bookIndex: 43, translation: 'KJV', text: 'For God so loved the world' }],
      ref: 'John 3:16',
      translation: 'KJV'
    })
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('For God so loved the world')
    expect(read('autosermon-reference.txt')).toBe('John 3:16')
    expect(read('autosermon-translation.txt')).toBe('KJV')
  })

  test('blackout empties the files and lifting it brings the words back', async () => {
    await invoke(pro.page, 'program:blackout', true)
    await expect.poll(() => read('autosermon-status.txt'), { timeout: 10_000 }).toBe('clear')
    expect(read('autosermon-text.txt')).toBe('')
    expect(read('autosermon-reference.txt')).toBe('')
    await invoke(pro.page, 'program:blackout', false)
    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toBe('For God so loved the world')
    expect(read('autosermon-status.txt')).toBe('live')
  })

  test('going off air empties the files', async () => {
    await invoke(pro.page, 'program:setLive', false)
    await expect.poll(() => read('autosermon-status.txt'), { timeout: 10_000 }).toBe('clear')
    expect(read('autosermon-text.txt')).toBe('')
    await invoke(pro.page, 'program:setLive', true)
    await expect.poll(() => read('autosermon-status.txt'), { timeout: 10_000 }).toBe('live')
  })

  test('a folder that could not be made is tried again at the next change', async () => {
    // A file where the folder's parent should be: the folder cannot be created.
    const blocker = join(scratch, 'blocker')
    writeFileSync(blocker, 'not a folder')
    const folder = join(blocker, 'out')
    await invoke(pro.page, 'settings:patch', { integrations: { proPresenterFolder: folder } })
    await invoke(pro.page, 'program:show', { type: 'message', text: 'Second try' })
    await pro.page.waitForTimeout(800)
    expect(read('autosermon-text.txt', folder)).toBe('(missing)')

    // The obstacle goes; the same words are sent again.
    rmSync(blocker)
    await invoke(pro.page, 'program:show', { type: 'message', text: 'Second try' })
    await expect.poll(() => read('autosermon-text.txt', folder), { timeout: 10_000 }).toBe('Second try')
  })
})
