/**
 * Which argument, among whatever else is on the command line, names one of
 * AutoSermon's own document files.
 */
import { describe, expect, it } from 'vitest'
import { fileToOpen } from '../../src/main/openFile'

describe('fileToOpen', () => {
  it('finds the one argument that is an AutoSermon document, by its extension', () => {
    expect(fileToOpen(['/path/electron', 'out/main/index.js', '--no-sandbox', 'C:\\Songs\\Amazing Grace.asitem'])).toBe(
      'C:\\Songs\\Amazing Grace.asitem'
    )
    expect(fileToOpen(['/path/electron', '/Users/pat/Sunday.asbak'])).toBe('/Users/pat/Sunday.asbak')
  })

  it('knows every one of AutoSermon’s own document kinds, not only a couple', () => {
    for (const ext of ['assvc', 'asitem', 'astheme', 'astpl', 'assched', 'aslayout', 'asbible', 'asbak']) {
      expect(fileToOpen([`/tmp/thing.${ext}`]), ext).toBe(`/tmp/thing.${ext}`)
    }
  })

  it('is not fooled by case, or by a flag that happens to contain a dot', () => {
    expect(fileToOpen(['/tmp/Thing.ASITEM'])).toBe('/tmp/Thing.ASITEM')
    expect(fileToOpen(['--user-data-dir=/tmp/profile.old'])).toBeNull()
  })

  it('finds nothing in an ordinary launch, dev or packaged, with no file named at all', () => {
    expect(fileToOpen(['/path/electron', 'out/main/index.js', '--no-sandbox', '--disable-gpu'])).toBeNull()
    expect(fileToOpen(['/Applications/AutoSermon.app/Contents/MacOS/AutoSermon'])).toBeNull()
  })

  it('ignores a foreign file AutoSermon can import but was never asked to register for', () => {
    // .pptx and the like are things doc:import accepts when the operator
    // chooses them, not file types the OS should hand to AutoSermon on sight.
    expect(fileToOpen(['/tmp/slides.pptx', '/tmp/notes.docx'])).toBeNull()
  })

  it('returns the first match, keeping the command line’s own order', () => {
    expect(fileToOpen(['/tmp/first.asitem', '/tmp/second.astheme'])).toBe('/tmp/first.asitem')
  })
})
