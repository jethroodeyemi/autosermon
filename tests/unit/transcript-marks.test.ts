import { describe, expect, it } from 'vitest'
import { escapeRe, makeHighlighter, type Mark, type MarkGroup } from '../../src/renderer/src/screens/service/transcriptMarks'

/*
 * The panel's highlighting as it was before one expression replaced it: a
 * regular expression per source, every match kept, then drawn left to right
 * taking the earliest, the longest at a tie, and skipping what it overlaps.
 */
const collect = (text: string, source: string, className: string, marks: Mark[]): void => {
  const re = new RegExp(source, 'gi')
  let match = re.exec(text)
  while (match) {
    if (match[0].length) marks.push({ start: match.index, end: match.index + match[0].length, className })
    if (re.lastIndex === match.index) re.lastIndex += 1
    match = re.exec(text)
  }
}

const before = (text: string, groups: MarkGroup[]): Mark[] => {
  const marks: Mark[] = []
  for (const g of groups) for (const source of g.sources) collect(text, escapeRe(source), g.className, marks)
  const drawn: Mark[] = []
  let cursor = 0
  for (const m of marks.slice().sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (m.start < cursor) continue
    drawn.push(m)
    cursor = m.end
  }
  return drawn
}

const groups = (verses: string[], notes: string[] = [], query = ''): MarkGroup[] => [
  { className: 'verse', sources: verses },
  { className: 'note', sources: notes },
  { className: 'query', sources: query ? [query] : [] }
]

describe('transcript highlighting', () => {
  it('marks a detected reference and the words it was heard as', () => {
    const g = groups(['John 3:16', 'John chapter three verse sixteen'])
    const text = 'Turn with me to John chapter three verse sixteen. John 3:16 says for God so loved'
    expect(makeHighlighter(g)(text)).toEqual(before(text, g))
    expect(makeHighlighter(g)(text).map((m) => text.slice(m.start, m.end))).toEqual([
      'John chapter three verse sixteen',
      'John 3:16'
    ])
  })

  it('draws the same marks as before on overlapping sources', () => {
    const cases: Array<[string, MarkGroup[]]> = [
      // A reference inside the heard words, and the heard words inside a note.
      ['john 3:16 for god so loved the world', groups(['John 3', 'John 3:16 for god'], ['for god so loved the world'])],
      // A search over a verse: the verse stays green where both start together.
      ['the lord is my shepherd i shall not want', groups(['the lord is my shepherd'], [], 'the lord is my shepherd')],
      // A search inside a verse, and one that starts inside it and runs past.
      ['the lord is my shepherd i shall not want', groups(['lord is my'], [], 'shepherd i shall')],
      ['the lord is my shepherd i shall not want', groups(['lord is my shepherd'], [], 'shepherd i')],
      // Same words in two cases, and a query in another case again.
      ['Grace and GRACE and grace', groups(['grace', 'Grace'], [], 'GRACE')],
      // Characters a regular expression would otherwise read as syntax.
      ['Psalm 23:1-6 (KJV) costs $5? [sic] a.b', groups(['Psalm 23:1-6 (KJV)', '$5?'], ['[sic] a.b'], 'a.b')],
      // Nothing to mark.
      ['amen', groups(['John 3:16'], ['a note that is long'], 'zz')],
      ['', groups(['John 3:16'])]
    ]
    for (const [text, g] of cases) expect(makeHighlighter(g)(text), text).toEqual(before(text, g))
  })

  it('matches the old highlighting over many generated lines', () => {
    const words = 'the lord is my shepherd i shall not want grace mercy john chapter three verse sixteen for god so loved'.split(' ')
    let seed = 11
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * n)
    }
    const phrase = (n: number): string => Array.from({ length: n }, () => words[next(words.length)]).join(' ')
    for (let round = 0; round < 300; round += 1) {
      const g = groups(
        Array.from({ length: 1 + next(8) }, () => phrase(1 + next(4))),
        Array.from({ length: next(4) }, () => phrase(3 + next(5))),
        next(2) ? phrase(1 + next(2)) : ''
      )
      const text = phrase(30 + next(40))
      expect(makeHighlighter(g)(text), `${text} | ${JSON.stringify(g)}`).toEqual(before(text, g))
    }
  })

  it('still marks a later match the old drawing lost behind an overlapping one', () => {
    // Before: "bcb" matched at 1 only, lost under "ab", and its match at 3 was never looked for.
    const g = groups(['ab', 'bcb'])
    expect(before('abcbcb', g)).toEqual([{ start: 0, end: 2, className: 'verse' }])
    expect(makeHighlighter(g)('abcbcb')).toEqual([
      { start: 0, end: 2, className: 'verse' },
      { start: 3, end: 6, className: 'verse' }
    ])
  })

  it('marks nothing when there is nothing to look for', () => {
    expect(makeHighlighter(groups([]))('John 3:16')).toEqual([])
  })
})
