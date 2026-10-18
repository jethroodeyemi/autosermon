/**
 * How a SearchSelect narrows its options as the operator types.
 * See src/renderer/src/components/ui/searchOptions.ts.
 */
import { describe, expect, it } from 'vitest'
import { filterOptions, norm, optionHeadings, searchKeys, type SearchOption } from '@/components/ui/searchOptions'

const none: SearchOption = { value: '', label: 'None' }
const options: SearchOption[] = [
  { value: 'a', label: 'Alpha tune', group: 'Évening', sub: 'Song' },
  { value: 'b', label: 'Bravo tune', group: 'Évening', sub: 'Presentation' },
  { value: 'c', label: 'Charlie café', group: 'Morning' },
  { value: 'd', label: 'Delta words' }
]

describe('filterOptions', () => {
  it('lists none first, then every option, with nothing typed', () => {
    expect(filterOptions(options, '', none).map((o) => o.value)).toEqual(['', 'a', 'b', 'c', 'd'])
    expect(filterOptions(options, '   ')).toBe(options)
  })

  it('finds by label, heading and second line, without case or accents', () => {
    expect(filterOptions(options, 'CAFE').map((o) => o.value)).toEqual(['c'])
    expect(filterOptions(options, 'evening').map((o) => o.value)).toEqual(['a', 'b'])
    expect(filterOptions(options, 'presentation').map((o) => o.value)).toEqual(['b'])
  })

  it('leaves none out of a search', () => {
    expect(filterOptions(options, 'tune', none).map((o) => o.value)).toEqual(['a', 'b'])
    expect(filterOptions(options, 'zzz', none)).toEqual([])
  })

  it('folds each list once, and a new list afresh', () => {
    expect(searchKeys(options)).toBe(searchKeys(options))
    const changed = [...options, { value: 'e', label: 'Echo' }]
    expect(searchKeys(changed)).toHaveLength(5)
    expect(filterOptions(changed, 'echo').map((o) => o.value)).toEqual(['e'])
  })

  it('folds accents the way it always has', () => {
    expect(norm('Évening Café')).toBe('evening cafe')
  })
})

describe('optionHeadings', () => {
  it('heads each run of a group once, and never none or an option with no group', () => {
    expect(optionHeadings(filterOptions(options, '', none), none)).toEqual([null, 'Évening', null, 'Morning', null])
  })

  it('heads a group again when it comes back after another', () => {
    const shown: SearchOption[] = [
      { value: '1', label: 'One', group: 'A' },
      { value: '2', label: 'Two', group: 'B' },
      { value: '3', label: 'Three', group: 'A' }
    ]
    expect(optionHeadings(shown)).toEqual(['A', 'B', 'A'])
  })
})
