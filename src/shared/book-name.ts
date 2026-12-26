/**
 * A reference as people see it.
 *
 * Every reference in the app is written with the book's English name, which is
 * what it is looked up, compared and stored by. A verse from a translation in
 * another language carries that language's name for its book too
 * (Verse.localBook), and this puts it in the reference: "John 3:16" read from
 * the Reina-Valera is shown as "Juan 3:16".
 */
import type { BibleBook, Verse } from './types'

type Named = Pick<Verse, 'book' | 'localBook'>

export const shownRef = (ref: string, verses: readonly Named[] | Named | null | undefined): string => {
  const verse = Array.isArray(verses) ? (verses as readonly Named[])[0] : (verses as Named | null | undefined)
  return verse?.localBook && ref.startsWith(verse.book) ? `${verse.localBook}${ref.slice(verse.book.length)}` : ref
}

/** A verse's own reference as it is shown. */
export const verseRefShown = (verse: Named & Pick<Verse, 'ref'>): string => shownRef(verse.ref, verse)

/** A reference as it is shown, from a Bible's list of books: where none of its verses is to hand. */
export const refShownIn = (ref: string, books: readonly Pick<BibleBook, 'name' | 'localName'>[]): string => {
  const book = books.find((b) => b.localName && ref.startsWith(`${b.name} `))
  return book ? `${book.localName}${ref.slice(book.name.length)}` : ref
}

/** A book's name as it is shown. */
export const bookShown = (book: Pick<BibleBook, 'name' | 'localName'>): string => book.localName ?? book.name
