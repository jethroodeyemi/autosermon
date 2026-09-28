/**
 * What's new, as the update feed carries it and as the dialog lays it out.
 *
 * electron-updater hands release notes over as the feed has them — Markdown
 * from build/release-notes.md, HTML from a hosted release page, or one entry
 * per version when a machine is several releases behind — and the dialog must
 * show the words, never the markup.
 */
import { describe, expect, it } from 'vitest'
import { notesOf } from '../../src/main/services/update-notes'
import { noteBlocks } from '../../src/renderer/src/overlays/WhatsNewModal'

describe('release notes from the feed', () => {
  it('keeps Markdown as it is written', () => {
    expect(notesOf({ releaseNotes: '## Songs\n- Sooner\n- Held\n\n\n\nFixes.' })).toBe('## Songs\n- Sooner\n- Held\n\nFixes.')
  })

  it('turns HTML into lines of text', () => {
    const html = '<h3>Songs</h3><ul><li>Sooner &amp; steadier</li><li>Held</li></ul><p>Fixes&nbsp;too.</p>'
    expect(notesOf({ releaseNotes: html })).toBe('Songs\n\n- Sooner & steadier\n\n- Held\n\nFixes too.')
  })

  it('does not decode one entity into another', () => {
    expect(notesOf({ releaseNotes: 'a &amp;lt; b' })).toBe('a &lt; b')
  })

  it('lists every release a machine skipped, newest as the feed orders them', () => {
    const skipped = [
      { version: '2.1.0', note: '- Medleys' },
      { version: '2.0.1', note: '<p>Fixes</p>' }
    ]
    expect(notesOf({ releaseNotes: skipped })).toBe('2.1.0\n- Medleys\n\n2.0.1\nFixes')
  })

  it('has nothing to say when the release has no notes', () => {
    expect(notesOf({ version: '2.1.0' })).toBeUndefined()
    expect(notesOf({ releaseNotes: '  <p></p> ' })).toBeUndefined()
    expect(notesOf(null)).toBeUndefined()
  })
})

describe('the dialog’s layout of them', () => {
  it('makes headings, lists and paragraphs, and drops the markers', () => {
    expect(noteBlocks('## Songs\n- **Sooner** switching\n* Held\n\nFixes for `ProPresenter`.')).toEqual([
      { kind: 'heading', text: 'Songs' },
      { kind: 'list', items: ['Sooner switching', 'Held'] },
      { kind: 'text', text: 'Fixes for ProPresenter.' }
    ])
  })

  it('starts a new list after a paragraph', () => {
    expect(noteBlocks('- One\nBetween\n- Two')).toEqual([
      { kind: 'list', items: ['One'] },
      { kind: 'text', text: 'Between' },
      { kind: 'list', items: ['Two'] }
    ])
  })
})
