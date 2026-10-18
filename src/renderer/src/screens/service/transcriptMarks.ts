/**
 * What the transcript colours, and where.
 *
 * The panel used to build a regular expression per source per line on every
 * render: forty references, forty heard texts and forty notes, over every
 * line of a two-hour service, several times a second while someone spoke.
 * Here every source goes into one expression, built once when the sources
 * change, and a line is scanned once.
 *
 * Longest source first, so where two start at the same place the longer one
 * is marked, as before; between sources of one length, the earlier group
 * wins, so a verse stays green when a search for the same words is typed.
 */

export interface Mark {
  start: number
  end: number
  className: string
}

export interface MarkGroup {
  className: string
  sources: readonly string[]
}

/** The marks for one line: in order, never overlapping. */
export type Highlighter = (text: string) => Mark[]

export const escapeRe = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const NONE: Mark[] = []

/** Longest first, so an alternation tries the longer of two sources first. */
const alternation = (sources: readonly string[], flags: string): RegExp =>
  new RegExp(sources.slice().sort((a, b) => b.length - a.length).map(escapeRe).join('|'), flags)

export const makeHighlighter = (groups: readonly MarkGroup[]): Highlighter => {
  // Each source once, in the first group that has it.
  const seen = new Set<string>()
  const kept: MarkGroup[] = []
  for (const group of groups) {
    const sources = group.sources.filter((source) => source && !seen.has(source))
    sources.forEach((source) => seen.add(source))
    if (sources.length) kept.push({ className: group.className, sources })
  }
  if (kept.length === 0) return () => NONE
  const scan = alternation(kept.flatMap((g) => g.sources), 'gi')
  /*
   * Which group a match belongs to, asked only where something matched: the
   * first group with a source that long matching there. A capture group per
   * source would say it in the scan, and makes the scan several times slower.
   */
  const byGroup = kept.length > 1 ? kept.map((g) => ({ className: g.className, at: alternation(g.sources, 'iy') })) : null
  const classAt = (text: string, start: number, length: number): string => {
    if (!byGroup) return kept[0].className
    for (const g of byGroup) {
      g.at.lastIndex = start
      if (g.at.exec(text)?.[0].length === length) return g.className
    }
    return kept[0].className
  }

  return (text) => {
    let marks: Mark[] | null = null
    scan.lastIndex = 0
    let match = scan.exec(text)
    while (match) {
      const length = match[0].length
      if (length) {
        if (!marks) marks = []
        marks.push({ start: match.index, end: match.index + length, className: classAt(text, match.index, length) })
      }
      if (scan.lastIndex === match.index) scan.lastIndex += 1
      match = scan.exec(text)
    }
    return marks ?? NONE
  }
}
