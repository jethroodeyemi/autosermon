/**
 * The ProPresenter text files: what each kind of content writes, that nothing
 * is written below the plan or while the switch is off, that two quick changes
 * leave the folder holding one frame and not two torn together, and that a
 * folder that could not be written is tried again at the next change.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: 0,
  failures: 0,
  /** Milliseconds a write to a file of this name takes, per write. */
  slow: (_name: string, _nth: number): number => 0
}))

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    mkdir: async () => undefined,
    writeFile: async (path: string, content: string) => {
      const name = String(path).split(/[\\/]/).pop() as string
      const nth = disk.writes++
      if (disk.failures > 0) {
        disk.failures -= 1
        throw new Error('the drive is not there')
      }
      const wait = disk.slow(name, nth)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      disk.files.set(name, content)
    }
  }
})

import { frameOf, syncProPresenter } from '../../src/main/services/propresenter'
import type { ProgramState, Settings } from '../../src/shared/types'

const settings = (over: Partial<Settings['integrations']> = {}): Settings =>
  ({ integrations: { proPresenter: true, proPresenterFolder: '/watched', ...over } }) as Settings

const message = (text: string): ProgramState =>
  ({ live: true, blackout: false, content: { type: 'message', text } }) as unknown as ProgramState

const settle = (ms = 200): Promise<void> => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  disk.files.clear()
  disk.writes = 0
  disk.failures = 0
  disk.slow = () => 0
  // Forget what an earlier test wrote, as turning the switch off does.
  syncProPresenter(message(''), settings({ proPresenter: false }))
})

describe('what each kind of content writes', () => {
  it('a slide is its text layers top to bottom, titled by the slide', () => {
    const state = {
      live: true,
      blackout: false,
      content: {
        type: 'slide',
        slide: {
          title: 'Welcome',
          layers: [
            { kind: 'text', text: 'First line', visible: true },
            { kind: 'shape', visible: true },
            { kind: 'text', text: 'Hidden', visible: false },
            { kind: 'text', text: 'Second line' }
          ]
        }
      }
    } as unknown as ProgramState
    expect(frameOf(state)).toEqual({ text: 'First line\nSecond line', reference: 'Welcome', translation: '', status: 'live' })
  })

  it('a note is its text, referenced by its kind', () => {
    const state = { live: true, blackout: false, content: { type: 'note', note: { text: 'Grace', type: 'keyword' } } } as unknown as ProgramState
    expect(frameOf(state)).toEqual({ text: 'Grace', reference: 'keyword', translation: '', status: 'live' })
  })

  it('a message is its text, with no reference', () => {
    expect(frameOf(message('Nursery to room 4'))).toEqual({ text: 'Nursery to room 4', reference: '', translation: '', status: 'live' })
  })

  it('a verse is joined on one line with its reference and translation', () => {
    const state = {
      live: true,
      blackout: false,
      content: { type: 'scripture', ref: 'John 3:16', translation: 'KJV', verses: [{ text: 'For God  so' }, { text: 'loved\nthe world' }] }
    } as unknown as ProgramState
    expect(frameOf(state)).toEqual({ text: 'For God so loved the world', reference: 'John 3:16', translation: 'KJV', status: 'live' })
  })

  it('a blacked-out or off-air screen is an empty frame, whatever is queued', () => {
    const clear = { text: '', reference: '', translation: '', status: 'clear' }
    expect(frameOf({ ...message('x'), blackout: true })).toEqual(clear)
    expect(frameOf({ ...message('x'), live: false })).toEqual(clear)
    expect(frameOf({ live: true, blackout: false, content: null } as unknown as ProgramState)).toEqual(clear)
  })
})

describe('when the files are written', () => {
  it('writes nothing below the plan, though the switch and folder are set', async () => {
    syncProPresenter(message('Locked'), settings(), false)
    await settle()
    expect(disk.writes).toBe(0)
    syncProPresenter(message('Open'), settings(), true)
    await settle()
    expect(disk.files.get('autosermon-text.txt')).toBe('Open')
  })

  it('writes nothing with the switch off or no folder chosen', async () => {
    syncProPresenter(message('a'), settings({ proPresenter: false }))
    syncProPresenter(message('b'), settings({ proPresenterFolder: '   ' }))
    await settle()
    expect(disk.writes).toBe(0)
  })

  it('does not touch the disk again for a frame that has not changed', async () => {
    syncProPresenter(message('Same'), settings())
    await settle()
    const first = disk.writes
    expect(first).toBe(4)
    syncProPresenter(message('Same'), settings())
    await settle()
    expect(disk.writes).toBe(first)
  })

  it('writes again when the folder changes', async () => {
    syncProPresenter(message('Same'), settings())
    await settle()
    syncProPresenter(message('Same'), settings({ proPresenterFolder: '/other' }))
    await settle()
    expect(disk.writes).toBe(8)
  })
})

describe('two changes in quick succession', () => {
  it('leave the folder holding the newest frame whole, however long each file took', async () => {
    // The first frame's text file is slow, and the second frame overtakes it.
    disk.slow = (name, nth) => (name === 'autosermon-text.txt' && nth < 4 ? 80 : 0)
    syncProPresenter(
      { live: true, blackout: false, content: { type: 'scripture', ref: 'John 3:16', translation: 'KJV', verses: [{ text: 'old verse' }] } } as unknown as ProgramState,
      settings()
    )
    syncProPresenter(message('new words'), settings())
    await settle(400)
    expect(disk.files.get('autosermon-text.txt')).toBe('new words')
    expect(disk.files.get('autosermon-reference.txt')).toBe('')
    expect(disk.files.get('autosermon-translation.txt')).toBe('')
    expect(disk.files.get('autosermon-status.txt')).toBe('live')
  })

  it('write only the newest of a burst', async () => {
    disk.slow = () => 20
    for (let i = 1; i <= 6; i++) syncProPresenter(message(`line ${i}`), settings())
    await settle(400)
    expect(disk.files.get('autosermon-text.txt')).toBe('line 6')
    // The first went out at once, the last after it; the four between were overtaken.
    expect(disk.writes).toBe(8)
  })
})

describe('a folder that could not be written', () => {
  it('is tried again at the next change, though the frame is the one that failed', async () => {
    disk.failures = 4
    syncProPresenter(message('Lost'), settings())
    await settle()
    expect(disk.files.size).toBe(0)

    // The same frame again: it was never written, so it is not "already written".
    syncProPresenter(message('Lost'), settings())
    await settle()
    expect(disk.files.get('autosermon-text.txt')).toBe('Lost')
  })
})
