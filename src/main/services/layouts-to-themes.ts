/**
 * A library's scripture and AI notes layouts made themes, once (1.0.14).
 *
 * Verses and notes were drawn in layouts of their own, edited in an editor of
 * their own. They are set in themes now, as ProPresenter sets them
 * (shared/scripture-themes.ts), so every layout a library has, shipped or the
 * church's own, becomes a theme with the same id: every screen, look and
 * setting that named it names its theme, and nothing about how it looked is
 * lost. What a layout said about how verses read goes to Settings › Bible &
 * AI, from the one the screens used by default.
 *
 * Pure, over plain records: the library runs it on a file written before
 * 1.0.14 and on a restored backup from before then (library.ts).
 */
import type { DisplayLayout, Id, Theme, VerseFormat } from '@shared/types'
import { SCRIPTURE_THEME_IDS, layoutTheme, verseFormatOf } from '@shared/scripture-themes'

export interface LayoutsMerged {
  /** The themes, with every layout's after them. */
  themes: Theme[]
  /** The layouts that became themes. */
  converted: Id[]
  /** Layouts whose id a theme already had: that theme is what the id names, and stays. */
  skipped: Id[]
  /** How verses read, from the default scripture layout, when that differs from the settings; else null. */
  verseFormat: VerseFormat | null
}

const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/**
 * The themes with the layouts made themes beside them.
 *
 * A shipped layout (by its id) is a built-in theme, as the slide themes that
 * ship are, restyled or not; the church's own are its own. `settings` are as
 * saved, unchecked (a backup's): the scripture layout they name is the one
 * whose verse numbers and translation name every screen now takes.
 */
export function mergeLayouts(input: { themes: readonly Theme[]; layouts: readonly DisplayLayout[]; settings: unknown; now?: number }): LayoutsMerged {
  const now = input.now ?? Date.now()
  const themes = [...input.themes]
  const converted: Id[] = []
  const skipped: Id[] = []
  for (const layout of input.layouts) {
    if (themes.some((t) => t.id === layout.id)) {
      skipped.push(layout.id)
      continue
    }
    themes.push(layoutTheme(layout, { system: SCRIPTURE_THEME_IDS.has(layout.id), now }))
    converted.push(layout.id)
  }

  const s = record(input.settings)
  const named = record(s.display).scriptureLayoutId
  const scripture = input.layouts.filter((l) => l.target === 'scripture')
  const source = scripture.find((l) => l.id === named) ?? scripture[0]
  let verseFormat: VerseFormat | null = null
  if (source) {
    const wanted = verseFormatOf(source)
    const general = record(record(s.bible).general)
    const numbers = typeof general.verseNumbers === 'string' ? general.verseNumbers : 'superscript'
    const translation = typeof general.showTranslation === 'boolean' ? general.showTranslation : true
    if (wanted.numbers !== numbers || wanted.translation !== translation) verseFormat = wanted
  }
  return { themes, converted, skipped, verseFormat }
}
