/**
 * The Store's "What's new" is the app's own release notes, as plain text.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { storeReleaseNotes } from '../../scripts/store-release-notes.mjs'

describe('Store release notes', () => {
  it('turns the markdown into the text the Store shows as typed', () => {
    const md = '## A title\n\n- One **thing**\n* Another, see [the docs](https://autosermon.app/docs)\n'
    expect(storeReleaseNotes(md)).toBe('A title\n• One thing\n• Another, see the docs')
  })

  it('keeps within the Store limit of 1500 characters, on a word', () => {
    const out: string = storeReleaseNotes(`- ${'word '.repeat(600)}`)
    expect(out.length).toBeLessThanOrEqual(1500)
    expect(out.endsWith('word…')).toBe(true)
  })

  it('reads the notes this release ships with', () => {
    const notes: string = storeReleaseNotes(readFileSync(join(__dirname, '../../build/release-notes.md'), 'utf8'))
    expect(notes.length).toBeGreaterThan(0)
    expect(notes).not.toMatch(/^#|\*\*/m)
  })
})
