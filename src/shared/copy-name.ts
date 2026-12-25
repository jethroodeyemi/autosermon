/**
 * What a copy is called: "Easter copy", then "Easter copy 2".
 *
 * A copy of a copy counts on rather than piling up ("Easter copy copy"), and
 * none takes the name of one beside it, as Finder and File Explorer have it.
 */
export const copyName = (name: string, beside: Iterable<string> = []): string => {
  const taken = new Set([...beside].map((one) => one.trim().toLowerCase()))
  const stem = name.replace(/ copy(?: \d+)?$/i, '').trimEnd() || name
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? `${stem} copy` : `${stem} copy ${n}`
    if (!taken.has(next.toLowerCase())) return next
  }
}
