/**
 * Narrowing a SearchSelect's options by what is typed (SearchSelect.tsx).
 *
 * A church's library runs to thousands of items, and each keystroke folded
 * the accents and case of every one of them again. Each list's words are
 * folded once, the first time it is searched, and kept while it is the same list.
 */

export interface SearchOption {
  value: string
  label: string
  /** The heading it is listed under: a folder's name. */
  group?: string
  /** A second, dimmer line: what it is, how many slides. */
  sub?: string
}

/** Lower case without accents, so "cafe" finds "Café". */
export const norm = (text: string): string => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const folded = new WeakMap<readonly SearchOption[], string[]>()

/** What each option is found by: its label, heading and second line, folded. */
export const searchKeys = (options: readonly SearchOption[]): string[] => {
  let keys = folded.get(options)
  if (!keys) {
    keys = options.map((o) => norm(`${o.label} ${o.group ?? ''} ${o.sub ?? ''}`))
    folded.set(options, keys)
  }
  return keys
}

/** The options `query` finds, in their order; with nothing typed, `none` first and then all of them. */
export function filterOptions(options: readonly SearchOption[], query: string, none?: SearchOption): readonly SearchOption[] {
  const q = norm(query.trim())
  if (!q) return none ? [none, ...options] : options
  const keys = searchKeys(options)
  return options.filter((_, i) => keys[i].includes(q))
}

/** The heading drawn above each option: its group where that changes, else null. `none` has none. */
export function optionHeadings(shown: readonly SearchOption[], none?: SearchOption): Array<string | null> {
  let last: string | undefined
  return shown.map((o) => {
    if (o === none) return null
    const heading = o.group !== undefined && o.group !== last ? o.group : null
    last = o.group
    return heading
  })
}
