/**
 * Book names must resolve to their own book.
 *
 * Aliases are generated: a numbered book crosses every ordinal prefix with
 * every short form it accepts, and keys drop whitespace. That is how 1 Samuel
 * came to own "isa" — its generated "i sa" (roman numeral + the alias "sa")
 * normalises to the same key as Isaiah's own abbreviation, and the canon is
 * built in canonical order, so book 9 got there first. Every operator typing
 * "Isa 1:1" was shown 1 Samuel.
 *
 * The rule this locks down: invented shorthand may collide with other invented
 * shorthand, but it may never take a key that is some real book's name or
 * abbreviation.
 */
import { describe, expect, it } from 'vitest'
import { BOOKS, findBook, normaliseBookKey } from '../../src/main/services/bible/books'

describe('book aliases', () => {
  it('resolves every canonical name to its own book', () => {
    const wrong = BOOKS.filter((b) => findBook(b.name)?.name !== b.name).map(
      (b) => `${b.name} -> ${findBook(b.name)?.name ?? '(unresolved)'}`
    )
    expect(wrong, `${wrong.length} book name(s) resolve elsewhere`).toEqual([])
  })

  it('resolves every abbreviation to its own book', () => {
    const wrong = BOOKS.filter((b) => findBook(b.abbr)?.name !== b.name).map(
      (b) => `${b.abbr} (${b.name}) -> ${findBook(b.abbr)?.name ?? '(unresolved)'}`
    )
    expect(wrong, `${wrong.length} abbreviation(s) resolve elsewhere`).toEqual([])
  })

  it('sends Isa to Isaiah, not to 1 Samuel', () => {
    // The specific regression. Spelt out because a count in a list is easy to
    // stop reading, and this one shipped.
    for (const spelling of ['Isa', 'isa', 'ISA', 'Isa.', 'Isaiah']) {
      expect(findBook(spelling)?.name, `"${spelling}"`).toBe('Isaiah')
    }
  })

  it('still resolves the ordinal shorthand that generated the collision', () => {
    expect(findBook('1 Sa')?.name).toBe('1 Samuel')
    expect(findBook('i samuel')?.name).toBe('1 Samuel')
    expect(findBook('ii samuel')?.name).toBe('2 Samuel')
    expect(findBook('1st samuel')?.name).toBe('1 Samuel')
    expect(findBook('2 Kgs')?.name).toBe('2 Kings')
    expect(findBook('1 John')?.name).toBe('1 John')
    expect(findBook('John')?.name).toBe('John')
    expect(findBook('Song of Solomon')?.name).toBe('Song of Solomon')
  })

  it('no two books claim the same name key', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const b of BOOKS) {
      for (const text of [b.name, b.abbr]) {
        const key = normaliseBookKey(text)
        const owner = seen.get(key)
        if (owner && owner !== b.name) clashes.push(`${key}: ${owner} vs ${b.name}`)
        else seen.set(key, b.name)
      }
    }
    expect(clashes).toEqual([])
  })
})
