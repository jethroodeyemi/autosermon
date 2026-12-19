/**
 * The bundled slide fonts, read in when a window opens.
 *
 * A face loads the first time something is set in it, and until it has, the
 * words in it are held back (font-display: block in theme/fonts.css) — on
 * the projector, the first slide in Anton would come up a moment after its
 * background. Reading them in at the start takes that moment out of the
 * service. Each is one variable file for every weight.
 *
 * The operator's window reads Latin only, the subset every slide uses, and
 * the rest of a family comes when a slide needs it. The screens read every
 * face bundled, Latin Extended and italic too (`every`): a slide's Latin
 * Extended letters, the Quote layout's Playfair italic or the stage's italic
 * lines were held back on the screens the first time each was shown, while
 * the face was read from disk, and came up after the rest of the slide
 * (17 Dec).
 */
const SLIDE_FONTS = ['Geist', 'Geist Mono', 'Inter', 'Anton', 'Playfair Display']

/** A letter from each subset bundled, Latin and Latin Extended (the unicode-ranges in theme/fonts.css). */
export const EVERY_SUBSET = 'A\u0100'

/** What is asked of `document.fonts.load` for each face to be read in: the font, and words in it. */
export const slideFontLoads = (every = false): Array<{ font: string; text?: string }> =>
  SLIDE_FONTS.flatMap((family) =>
    every
      ? ['', 'italic '].map((style) => ({ font: `${style}16px "${family}"`, text: EVERY_SUBSET }))
      : [{ font: `16px "${family}"` }]
  )

export const preloadSlideFonts = (options: { every?: boolean } = {}): void => {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  for (const { font, text } of slideFontLoads(options.every === true)) {
    void (text === undefined ? document.fonts.load(font) : document.fonts.load(font, text)).catch(() => undefined)
  }
}

/** The fonts a text box can be set in: the bundled faces and the common system ones. */
export const FONTS: Array<{ value: string; label: string }> = [
  { value: 'Geist', label: 'Default (Geist)' },
  { value: 'Geist Mono', label: 'Geist Mono' },
  { value: 'Inter', label: 'Inter' },
  { value: 'Anton', label: 'Anton' },
  { value: 'Georgia', label: 'Georgia' },
  { value: 'Times New Roman', label: 'Times New Roman' },
  { value: 'Playfair Display', label: 'Playfair Display' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Helvetica', label: 'Helvetica' },
  { value: 'Verdana', label: 'Verdana' },
  { value: 'Trebuchet MS', label: 'Trebuchet MS' },
  { value: 'Impact', label: 'Impact' },
  { value: 'Courier New', label: 'Courier New' }
]
