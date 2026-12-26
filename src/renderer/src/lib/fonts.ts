import { tr } from '@shared/i18n'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { BUNDLED_FONTS, fontNames, type FontFace } from '@shared/fonts'
import type { SearchOption } from '@/components/ui/searchOptions'
import { keyPlatform } from './chord'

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
 * face bundled, the other alphabets and italic too (`every`): a slide's Latin
 * Extended letters, the Quote layout's Playfair italic or the stage's italic
 * lines were held back on the screens the first time each was shown, while
 * the face was read from disk, and came up after the rest of the slide
 * (17 Dec).
 */
/** A letter from each subset bundled: Latin, Latin Extended, Cyrillic and Vietnamese (the unicode-ranges in theme/fonts.css). */
export const EVERY_SUBSET = 'A\u0100\u0416\u1EA1'

/** What is asked of `document.fonts.load` for each face to be read in: the font, and words in it. */
export const slideFontLoads = (every = false): Array<{ font: string; text?: string }> =>
  BUNDLED_FONTS.flatMap((family) =>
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

/* ------------------------------------------------- installed fonts */

/** Offered until the computer has said what it has, or when it will not say. */
const COMMON_FONTS = ['Arial', 'Courier New', 'Georgia', 'Helvetica', 'Impact', 'Times New Roman', 'Trebuchet MS', 'Verdana']

/** Local Font Access, which this window has and the DOM types do not. */
type LocalFonts = { queryLocalFonts?: () => Promise<FontFace[]> }

/** How long an answer stands before a list being opened asks again. */
const FRESH_MS = 10_000

let installed: readonly string[] | null = null
let readAt = -Infinity
let reading: Promise<readonly string[]> | null = null
const listeners = new Set<() => void>()

/** Every font installed on this computer, by name; the common ones when it will not say. */
export const readInstalledFonts = (): Promise<readonly string[]> => {
  if (installed && performance.now() - readAt < FRESH_MS) return Promise.resolve(installed)
  reading ??= (async () => {
    try {
      const names = fontNames((await (window as LocalFonts).queryLocalFonts?.()) ?? [], keyPlatform === 'win32')
      if (names.length && names.join('\n') !== installed?.join('\n')) {
        installed = names
        for (const tell of listeners) tell()
      }
      readAt = performance.now()
    } catch (err) {
      console.warn('fonts: could not list the installed fonts', err)
    } finally {
      reading = null
    }
    return installed ?? COMMON_FONTS
  })()
  return reading
}

/**
 * Whether words set in `family` come up in it here, for a name the computer
 * did not list: one it answers to all the same (Helvetica, which Windows sets
 * in Arial), or one it lacks. In a font it has, the words are as wide
 * whichever font would stand in for it.
 */
export const fontWorks = (family: string): boolean => {
  const pen = document.createElement('canvas').getContext('2d')
  if (!pen) return true
  const width = (fallback: string): number => {
    pen.font = `72px "${family.replace(/["\\]/g, '')}", ${fallback}`
    return pen.measureText('mmmwwwiiilll0123456789').width
  }
  return width('monospace') === width('serif')
}

/** The fonts to choose from, AutoSermon's own first; a chosen one that is in neither list leads. */
export const fontOptions = (installed: readonly string[] | null, chosen: string, works: (family: string) => boolean = fontWorks): SearchOption[] => {
  const own = new Set(BUNDLED_FONTS.map((f) => f.toLowerCase()))
  const here = (installed ?? COMMON_FONTS).filter((f) => !own.has(f.toLowerCase()))
  // CSS does not mind the case a name is written in, so a file's "georgia" is the Georgia in the list.
  const isChosen = (f: string): boolean => f.toLowerCase() === chosen.toLowerCase()
  const option = (f: string, label: string, group: string): SearchOption => ({ value: isChosen(f) ? chosen : f, label, group })
  const listed = BUNDLED_FONTS.some(isChosen) || here.some(isChosen)
  return [
    ...(chosen && !listed ? [{ value: chosen, label: works(chosen) ? chosen : tr('{font} (not installed)', { font: chosen }) }] : []),
    ...BUNDLED_FONTS.map((f) => option(f, f === 'Geist' ? tr('{font} (default)', { font: f }) : f, tr('Included'))),
    ...here.map((f) => option(f, f, tr('On this computer')))
  ]
}

const subscribe = (tell: () => void): (() => void) => {
  listeners.add(tell)
  return () => {
    listeners.delete(tell)
  }
}

/** `fontOptions` for a font list on show, read again when the window comes back to the front: a font may just have been installed. */
export const useFontOptions = (chosen: string): SearchOption[] => {
  const here = useSyncExternalStore(subscribe, () => installed)
  useEffect(() => {
    const read = (): void => void readInstalledFonts()
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [])
  return useMemo(() => fontOptions(here, chosen), [here, chosen])
}
