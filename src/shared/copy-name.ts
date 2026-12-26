/**
 * What a copy is called: "Easter copy", then "Easter copy 2".
 *
 * A copy of a copy counts on rather than piling up ("Easter copy copy"), and
 * none takes the name of one beside it, as Finder and File Explorer have it.
 */
import { tr } from './i18n'

const pattern = (text: string): RegExp =>
  new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace('{name}', '([^]+)').replace('{n}', '\\d+')}$`, 'i')

/** What a copy is named, here and in English: a library may have copies made in either. */
const copies = (): RegExp[] => [tr('{name} copy'), tr('{name} copy {n}'), '{name} copy', '{name} copy {n}'].map(pattern)

export const copyName = (name: string, beside: Iterable<string> = []): string => {
  const taken = new Set([...beside].map((one) => one.trim().toLowerCase()))
  const stem = copies().map((copy) => copy.exec(name)?.[1]).find(Boolean)?.trimEnd() || name
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? tr('{name} copy', { name: stem }) : tr('{name} copy {n}', { name: stem, n })
    if (!taken.has(next.toLowerCase())) return next
  }
}
