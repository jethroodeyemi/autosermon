/**
 * The bundled slide fonts, read in when a window opens.
 *
 * A face loads the first time something is set in it, and until it has, the
 * words in it are held back (font-display: block in theme/fonts.css) — on
 * the projector, the first slide in Anton would come up a moment after its
 * background. Reading them in at the start takes that moment out of the
 * service. Latin only, the subset every slide uses; the rest of a family
 * comes when a slide needs it. Each is one variable file for every weight.
 */
const SLIDE_FONTS = ['Geist', 'Geist Mono', 'Inter', 'Anton', 'Playfair Display']

export const preloadSlideFonts = (): void => {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  for (const family of SLIDE_FONTS) void document.fonts.load(`16px "${family}"`).catch(() => undefined)
}
