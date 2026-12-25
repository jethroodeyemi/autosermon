/**
 * A theme's slide box: a layer of the theme that each slide's own pictures
 * and videos are scaled to fit inside.
 *
 * A screen's theme sets a slide's words where that screen wants them, and
 * left its pictures and videos where the slide had them: across the whole
 * screen. A look that sets the slide beside a camera, the slide in a box on
 * one side and the camera on the other, had a deck's words in the box and its
 * pictures over the whole frame, the camera on top of them. Marked as the
 * slide box (LayerBase.slideBox), a layer of the theme holds the slide: its
 * background picture or video, its other layers, and the text boxes the
 * theme leaves where they are, drawn as the slide would be on a screen the
 * box's size, centred in it whole, and cut to the box and its rounded corners.
 *
 * Text boxes the theme places (a box of its with a place of its own) go where
 * it puts them, as on any other theme; a slide's background colour gives way
 * to the theme's, as it always has.
 *
 * A slide with a look of its own (Slide.ownLook) keeps it on every screen: a
 * PowerPoint slide brought in to edit shows as the picture of it would, in
 * the box where there is one. Its white page gave way to the church's navy
 * and every box on it took the lyrics' style, so a deck lost its design as
 * soon as it was live on a screen with a theme.
 */
import { CANVAS } from './defaults'
import { keptSize, pageFit, pageInTheme, resizeTheme, sameSize, sizeOf, withSize } from './sizes'
import { themedLayers } from './text-slots'
import { isThemeLayer } from './theming'
import type { Layer, Rect, Slide, SlideBoxFit, SlideCanvas, Theme } from './types'

/** The theme's slide box: the first of its layers marked as one. */
export const slideBoxOf = (theme: Theme): Layer | null => theme.layers.find((l) => l.slideBox === true) ?? null

/** How far a layer's own border reaches in from its edge: the slide is drawn inside it. */
const borderOf = (l: Layer): number => {
  const stroke = l.kind === 'shape' || l.kind === 'image' || l.kind === 'video' || l.kind === 'videoInput' ? l.stroke : null
  return stroke && stroke.width > 0 ? stroke.width : 0
}

/** The rounding of a layer's corners, where it has corners to round. */
const cornerOf = (l: Layer): number => {
  if (l.kind === 'shape') return l.shape === 'rectangle' || l.shape === 'rounded' ? Math.max(0, l.radius) : 0
  if (l.kind === 'image' || l.kind === 'video' || l.kind === 'videoInput') return Math.max(0, l.radius)
  return 0
}

/** A slide of `page`'s size drawn whole in the box, centred, inside its border (as Scale to Fit draws a picture). */
export const boxFit = (box: Layer, page: SlideCanvas = CANVAS): SlideBoxFit => {
  const border = Math.max(0, Math.min(borderOf(box), box.rect.w / 2 - 1, box.rect.h / 2 - 1))
  const rect = { x: box.rect.x + border, y: box.rect.y + border, w: Math.max(1, box.rect.w - 2 * border), h: Math.max(1, box.rect.h - 2 * border) }
  const scale = Math.min(rect.w / page.width, rect.h / page.height)
  const own = keptSize(page)
  return {
    rect,
    radius: Math.max(0, cornerOf(box) - border),
    scale,
    x: rect.x + (rect.w - page.width * scale) / 2,
    y: rect.y + (rect.h - page.height * scale) / 2,
    ...(own ? { page: own } : {})
  }
}

const wholeOf = (slide: Slide): Rect => {
  const size = sizeOf(slide)
  return { x: 0, y: 0, w: size.width, h: size.height }
}

/**
 * A slide's background picture or video as layers at the back of its own,
 * with its dim over it: in a box they are part of the slide. A colour or a
 * gradient gives way to the theme's background, as it does without a box.
 */
export const backgroundLayers = (slide: Slide): Layer[] => {
  const bg = slide.background
  if (bg.type !== 'image' && bg.type !== 'video') return []
  const url = bg.assetId ? null : bg.value?.trim() || null
  if (!bg.assetId && !url) return []
  const whole = wholeOf(slide)
  const base = { rotation: 0, opacity: 1, visible: true, locked: false }
  const out: Layer[] = [
    {
      ...base,
      id: `${slide.id}:background`,
      name: 'Background',
      rect: whole,
      kind: bg.type,
      assetId: bg.assetId ?? null,
      url,
      fit: bg.fit ?? 'cover',
      ...(bg.crop ? { crop: { ...bg.crop } } : {}),
      loop: bg.loop !== false,
      autoplay: bg.autoplay !== false,
      muted: bg.muted !== false,
      radius: 0
    }
  ]
  if (typeof bg.dim === 'number' && bg.dim > 0) {
    out.push({ ...base, id: `${slide.id}:background-dim`, name: 'Background dim', rect: whole, kind: 'shape', shape: 'rectangle', fill: `rgba(0,0,0,${Math.min(1, bg.dim)})`, stroke: null, radius: 0 })
  }
  return out
}

/** What a slide with a look of its own is drawn on, as a layer: its colour or gradient, or the black around its picture. */
const page = (slide: Slide): Layer[] => {
  const bg = slide.background
  const fill = bg.type === 'solid' || bg.type === 'gradient' ? bg.value : bg.type === 'image' || bg.type === 'video' ? '#000000' : ''
  if (!fill) return []
  return [{ id: `${slide.id}:page`, name: 'Page', rect: wholeOf(slide), rotation: 0, opacity: 1, visible: true, locked: false, kind: 'shape', shape: 'rectangle', fill, stroke: null, radius: 0 }]
}

/**
 * A slide as a screen's theme paints it: the theme's background, the slide's
 * text boxes styled and placed by the theme's boxes they match, the theme's
 * own layers in its order (shared/text-slots.ts), and with a slide box, the
 * slide's own pictures and the words the theme leaves in place set in it.
 * An item theme's layers stamped on the slide give way to the screen's. A
 * slide with a look of its own is drawn as it was made, page and all.
 *
 * It is drawn on the theme's page, of the theme's size: a slide of another
 * size is set whole in it, as in a box (shared/sizes.ts). A theme that only
 * styles words leaves the slide on its own, and one with no size of its own
 * takes that of a slide made in the `screen`'s shape.
 */
export const slideInTheme = (slide: Slide, applied: Theme, screen?: SlideCanvas | null): Slide => {
  const own = slide.layers.filter((l) => !isThemeLayer(l))
  const from = sizeOf(slide)
  const canvas = pageInTheme(slide, applied, screen)
  const theme = resizeTheme(applied, canvas)
  const box = slideBoxOf(theme)
  const fit = box ? boxFit(box, from) : sameSize(from, canvas) ? null : pageFit(from, canvas)
  const asMade = slide.ownLook === true
  const content = [...(asMade ? page(slide) : []), ...(asMade || box ? backgroundLayers(slide) : []), ...own]
  return withSize(
    {
      ...slide,
      background: { ...theme.background },
      layers: themedLayers(content, theme.layers, theme, fit, asMade)
    },
    canvas
  )
}

/** Where a layer of a slide as it is drawn sits on the slide's page: one set in a box is scaled into it, and cut to it. */
export const drawnRect = (layer: Layer): Rect => {
  const box = layer.inBox
  if (!box) return layer.rect
  const left = Math.max(box.rect.x, box.x + layer.rect.x * box.scale)
  const top = Math.max(box.rect.y, box.y + layer.rect.y * box.scale)
  const right = Math.min(box.rect.x + box.rect.w, box.x + (layer.rect.x + layer.rect.w) * box.scale)
  const bottom = Math.min(box.rect.y + box.rect.h, box.y + (layer.rect.y + layer.rect.h) * box.scale)
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
}

/** The theme's layers with the slide box on `layerId` alone, or on none: a theme has one. */
export const withSlideBox = (layers: readonly Layer[], layerId: string | null): Layer[] =>
  layers.map((l) => {
    const on = l.id === layerId
    if (on === (l.slideBox === true)) return l
    if (on) return { ...l, slideBox: true }
    const { slideBox: _off, ...rest } = l
    return rest as Layer
  })
