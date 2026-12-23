/**
 * What the slide editor's inspector specs share: a fixture item in the
 * library, the editor opened on it, a layer picked, a Save, the saved slide
 * put on the audience output, and what the page paints for a layer read back
 * from the editor's canvas and from the output.
 *
 * The rule these specs hold to: a control is driven from the inspector, and
 * what it did is read off the saved slide AND off the audience window, never
 * off the code that wrote it.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type {
  Background,
  Layer,
  Output,
  Rect,
  ServiceItem,
  ShapeLayer,
  ShapeName,
  Slide,
  TextLayer,
  TextStyle,
  TimerLayer
} from '../../src/shared/types'
import { invoke, launch, type Harness } from './helpers'
import { saveNow } from './saving'

/** The editor's canvas, and the audience window's slide. */
export const CANVAS = '[class*="frameClip"]'
export const OUTPUT = '[data-program-content]'

/* ------------------------------------------------------------ fixtures */

export const FULL: Rect = { x: 240, y: 270, w: 1440, h: 540 }

export const textLayer = (
  id: string,
  text: string,
  style: Partial<TextStyle> = {},
  over: Partial<TextLayer> = {}
): TextLayer => ({
  id,
  kind: 'text',
  name: id,
  rect: { ...FULL },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle({ fontSize: 100, autofit: 'off', ...style }),
  highlights: [],
  linkedKey: null,
  ...over
})

export const timerLayer = (id: string, over: Partial<TimerLayer> = {}): TimerLayer => ({
  id,
  kind: 'timer',
  name: id,
  rect: { ...FULL },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  format: 'ms',
  showSessionName: false,
  hideWhenInactive: false,
  onEnd: 'zero',
  onOverrun: 'color',
  style: defaultTextStyle({ fontFamily: 'Geist Mono', fontSize: 200, autofit: 'off' }),
  ...over
})

export const shapeLayer = (
  id: string,
  shape: ShapeName,
  rect: Rect,
  over: Partial<ShapeLayer> = {}
): ShapeLayer => ({
  id,
  kind: 'shape',
  name: id,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape,
  fill: '#3b82f6',
  stroke: null,
  radius: 0,
  ...over
})

export const slideOf = (id: string, layers: Layer[], background: Background = { type: 'solid', value: '#101820' }): Slide => ({
  id,
  kind: 'text',
  title: id,
  background,
  layers,
  transition: { kind: 'none', duration: 0 }
})

/** Playwright's computed colour, as numbers: rgb(1, 2, 3) is [1, 2, 3, 1]. */
export const rgba = (css: string): [number, number, number, number] => {
  const m = css.match(/rgba?\(([^)]*)\)/)
  if (!m) throw new Error(`not a colour: ${css}`)
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
}

/* -------------------------------------------------------------- probes */

export interface LayerProbe {
  /** Rendered pixels per canvas unit. */
  unit: number
  wrap: { left: number; top: number; width: number; height: number; opacity: string; transform: string }
  /** The text box's own computed style (the wrapper's first child). */
  box: Record<string, string>
  /** The words' element: the pre-wrap div. */
  leaf: { fontSize: number; lineHeight: number; letterSpacing: number; text: string; listType: string | null; listItems: number } | null
  scroll: {
    direction: string
    copies: number
    /** The feather: the mask on the window the words travel through ('none' when there is none). */
    mask: string
    /** The gap between copies, in rendered pixels. */
    gap: number
    text: string
    track: boolean
    /** One copy of the words, in rendered pixels. */
    copyW: number
    copyH: number
    /** The loop's CSS animation: its name ('none' while the text stands still, as in the editor) and its length in seconds. */
    animation: string
    seconds: number
    /** The one-off entrance a repeating ticker plays when it starts off screen ('none' when it starts on screen). */
    entrance: string
  } | null
  /** The layer wrapper's inner markup is a polygon (triangle, star, arrow) with these attributes. */
  polygon: { points: string; stroke: string; strokeWidth: string; fill: string } | null
  /** The shape element's computed border and radius (rectangles, circles). */
  shape: { borderTopWidth: string; borderTopColor: string; borderRadius: string; background: string } | null
  /** An icon layer: its glyph, colour and size. */
  icon: { color: string; text: string; fontSize: number } | null
  /**
   * A picture or video layer's media element (the one MediaFrame marks `data-media="layer"`): the file it plays,
   * its mode, its corner radius, and for a video the properties the browser holds.
   */
  media: {
    tag: string
    fit: string | null
    src: string
    radius: string
    /** The picture's own transform: where Custom Fit has moved and scaled it ('' for the other modes). */
    transform: string
    video: { autoplay: boolean; loop: boolean; muted: boolean } | null
  } | null
  /** An HTML layer's shadow root text, and whether it has one. */
  html: {
    /** The layer's words (the wrapper's text, without its style rules), and its markup as it was let in. */
    text: string
    markup: string
    /** The wrapper that stands for html and body: its background and text colour. */
    rootBackground: string
    rootColor: string
    /** The first element inside the wrapper, or null when there is none. */
    first: { tag: string; color: string; fontSize: number; background: string } | null
    /** The host the markup is laid out in: the layer's own size, scaled to the surface. */
    hostWidth: number
    hostHeight: number
    hostTransform: string
  } | null
  /**
   * A timer layer that is painted: its digits, the session name above them (null when there is none),
   * and whether it blinks. Null for any other layer, and for a timer that hides itself.
   */
  timer: {
    text: string
    label: string | null
    digitSize: number
    labelSize: number
    letterSpacing: number
    alignItems: string
    blink: boolean
  } | null
}

const BOX_PROPS = [
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'textDecorationLine',
  'color',
  'textAlign',
  'lineHeight',
  'letterSpacing',
  'textTransform',
  'paddingTop',
  'paddingLeft',
  'justifyContent',
  'alignItems',
  'backgroundColor',
  'webkitTextStrokeWidth',
  'webkitTextStrokeColor',
  'textShadow',
  'opacity',
  'display',
  'borderTopLeftRadius'
] as const

/** What the page paints for one layer under `scope`, or null when it paints none. */
export function probeLayer(page: Page, scope: string, id: string): Promise<LayerProbe | null> {
  return page.evaluate(
    ([sel, layerId, props]) => {
      const root = document.querySelector(sel as string)
      const wrap = root?.querySelector<HTMLElement>(`[data-slide-layer="${layerId}"]`)
      if (!root || !wrap) return null
      const slideRoot = wrap.parentElement as HTMLElement
      const unit = parseFloat(getComputedStyle(slideRoot).width) / 1920
      const w = getComputedStyle(wrap)
      // Past the box an entrance or a fade runs on (always there on the screens), to what the layer draws.
      const outer = wrap.firstElementChild as HTMLElement | null
      let first = (outer?.hasAttribute('data-layer-motion') ? outer.firstElementChild : outer) as HTMLElement | null
      // And past the boxes its motion's steps, its loop and its new words are drawn in (shared/motion.ts).
      while (first && (first.hasAttribute('data-words-out') || first.hasAttribute('data-motion-box') || first.hasAttribute('data-motion-loop') || first.hasAttribute('data-words-in')))
        first = (first.hasAttribute('data-words-out') ? first.nextElementSibling : first.firstElementChild) as HTMLElement | null
      const box: Record<string, string> = {}
      if (first) {
        const c = getComputedStyle(first) as unknown as Record<string, string>
        for (const p of props as readonly string[]) box[p] = String(c[p] ?? '')
      }
      const leafEl = Array.from(wrap.querySelectorAll<HTMLElement>('div')).find(
        (d) => getComputedStyle(d).whiteSpace === 'pre-wrap' && !d.closest('[data-scroll]')
      )
      const ul = leafEl?.querySelector('ul') ?? null
      const sc = wrap.querySelector<HTMLElement>('[data-scroll]')
      const track = sc?.querySelector<HTMLElement>('[data-scroll-track]') ?? null
      const entranceEl = sc?.querySelector<HTMLElement>('[data-scroll-entrance]') ?? null
      // The feather is a mask on whichever ancestor of the track carries one.
      let maskValue = 'none'
      for (let el = track?.parentElement ?? null; el && sc && el !== sc; el = el.parentElement) {
        const m = getComputedStyle(el).maskImage
        if (m && m !== 'none') {
          maskValue = m
          break
        }
      }
      const poly = wrap.querySelector('polygon')
      const html = wrap.querySelector<HTMLElement>('[data-html-layer]')
      const mediaEl = wrap.querySelector<HTMLElement>('[data-media="layer"]')
      const mediaFront = mediaEl
        ? mediaEl instanceof HTMLImageElement || mediaEl instanceof HTMLVideoElement
          ? mediaEl
          : mediaEl.querySelector<HTMLImageElement | HTMLVideoElement>(':scope > img:not([data-media-backdrop]), :scope > video')
        : null
      const iconEl =
        first &&
        !mediaEl &&
        !html &&
        !poly &&
        getComputedStyle(first).display === 'grid' &&
        getComputedStyle(first).placeItems.startsWith('center')
          ? first
          : null
      const shapeEl = !poly && !leafEl && !sc && !html && !mediaEl && !iconEl && first ? first : null
      const timerEl =
        first && getComputedStyle(first).fontVariantNumeric.includes('tabular-nums') && first.querySelector('span') ? first : null
      const timerDigits = timerEl?.querySelector<HTMLElement>('[data-timer-digits]') ?? undefined
      const timerLabelEl = timerEl?.querySelector<HTMLElement>('[data-timer-label]') ?? null
      return {
        unit,
        wrap: {
          left: parseFloat(w.left),
          top: parseFloat(w.top),
          width: parseFloat(w.width),
          height: parseFloat(w.height),
          opacity: w.opacity,
          transform: w.transform
        },
        box,
        leaf: leafEl
          ? {
              fontSize: parseFloat(getComputedStyle(leafEl).fontSize),
              lineHeight: parseFloat(getComputedStyle(leafEl).lineHeight),
              letterSpacing: parseFloat(getComputedStyle(leafEl).letterSpacing) || 0,
              text: leafEl.innerText,
              listType: ul ? getComputedStyle(ul).listStyleType : null,
              listItems: ul ? ul.querySelectorAll('li').length : 0
            }
          : null,
        scroll: sc
          ? {
              direction: sc.getAttribute('data-scroll') ?? '',
              copies: sc.querySelectorAll('[data-scroll-copy]').length,
              mask: maskValue,
              gap: track ? parseFloat(getComputedStyle(track).columnGap) || 0 : 0,
              text: sc.querySelector('[data-scroll-copy]')?.textContent ?? '',
              track: Boolean(track),
              copyW: sc.querySelector('[data-scroll-copy]')?.getBoundingClientRect().width ?? 0,
              copyH: sc.querySelector('[data-scroll-copy]')?.getBoundingClientRect().height ?? 0,
              animation: track ? getComputedStyle(track).animationName : 'none',
              seconds: track ? parseFloat(getComputedStyle(track).animationDuration) || 0 : 0,
              entrance: entranceEl ? getComputedStyle(entranceEl).animationName : 'none'
            }
          : null,
        polygon: poly
          ? {
              points: poly.getAttribute('points') ?? '',
              stroke: poly.getAttribute('stroke') ?? '',
              strokeWidth: poly.getAttribute('stroke-width') ?? '',
              fill: poly.getAttribute('fill') ?? ''
            }
          : null,
        shape: shapeEl
          ? {
              borderTopWidth: getComputedStyle(shapeEl).borderTopWidth,
              borderTopColor: getComputedStyle(shapeEl).borderTopColor,
              borderRadius: getComputedStyle(shapeEl).borderTopLeftRadius,
              background: getComputedStyle(shapeEl).backgroundColor
            }
          : null,
        icon: iconEl
          ? {
              color: getComputedStyle(iconEl).color,
              text: iconEl.textContent ?? '',
              fontSize: parseFloat(getComputedStyle(iconEl).fontSize)
            }
          : null,
        media: mediaEl
          ? {
              tag: mediaEl.tagName,
              fit: mediaEl.getAttribute('data-media-fit'),
              src: mediaFront?.getAttribute('src') ?? '',
              radius: getComputedStyle(mediaEl).borderTopLeftRadius,
              transform: mediaFront?.style.transform ?? '',
              video:
                mediaFront instanceof HTMLVideoElement
                  ? { autoplay: mediaFront.autoplay, loop: mediaFront.loop, muted: mediaFront.muted }
                  : null
            }
          : null,
        html: html
          ? (() => {
              const root = html.shadowRoot?.querySelector<HTMLElement>('.as-html-root') ?? null
              const first = root?.firstElementChild as HTMLElement | null | undefined
              return {
                text: root?.textContent ?? '',
                markup: root?.innerHTML ?? '',
                rootBackground: root ? getComputedStyle(root).backgroundColor : '',
                rootColor: root ? getComputedStyle(root).color : '',
                first: first
                  ? {
                      tag: first.tagName,
                      color: getComputedStyle(first).color,
                      fontSize: parseFloat(getComputedStyle(first).fontSize),
                      background: getComputedStyle(first).backgroundColor
                    }
                  : null,
                hostWidth: parseFloat(getComputedStyle(html).width),
                hostHeight: parseFloat(getComputedStyle(html).height),
                hostTransform: getComputedStyle(html).transform
              }
            })()
          : null,
        timer: timerEl
          ? {
              text: timerDigits?.textContent ?? '',
              label: timerLabelEl ? (timerLabelEl.textContent ?? '') : null,
              digitSize: timerDigits ? parseFloat(getComputedStyle(timerDigits).fontSize) : 0,
              labelSize: timerLabelEl ? parseFloat(getComputedStyle(timerLabelEl).fontSize) : 0,
              letterSpacing: timerDigits ? parseFloat(getComputedStyle(timerDigits).letterSpacing) || 0 : 0,
              alignItems: getComputedStyle(timerEl).alignItems,
              blink: timerEl.hasAttribute('data-timer-blink')
            }
          : null
      }
    },
    [scope, id, BOX_PROPS] as const
  ) as Promise<LayerProbe | null>
}

export interface SlideProbe {
  /** The slide's own box: what its background is painted on. */
  backgroundColor: string
  backgroundImage: string
  backgroundSize: string
  /** The dim overlay's alpha, or null when the slide has none. */
  dim: number | null
  /** A background painted as an element of its own (a video, or a picture in Scale + Blur or Custom Fit). */
  media: {
    tag: string
    fit: string | null
    src: string
    transform: string
    video: { autoplay: boolean; loop: boolean; muted: boolean } | null
  } | null
}

/** What the page paints for the slide itself (its background and dim) under `scope`, or null when it paints no slide. */
export function probeSlide(page: Page, scope: string): Promise<SlideProbe | null> {
  return page.evaluate((sel) => {
    const scopeEl = document.querySelector(sel)
    if (!scopeEl) return null
    const layer = scopeEl.querySelector('[data-slide-layer]')
    let root = layer?.parentElement ?? null
    if (!root) {
      root =
        Array.from(scopeEl.querySelectorAll<HTMLElement>('div')).find((d) => {
          const c = getComputedStyle(d)
          const r = d.getBoundingClientRect()
          return c.position === 'relative' && c.overflow === 'hidden' && r.width > 100 && Math.abs(r.width / r.height - 16 / 9) < 0.02
        }) ?? null
    }
    if (!root) return null
    // On the screens the background is a box of its own, the last of them this slide's (the one before it is going).
    const boxes = Array.from(root.children).filter((c) => c.hasAttribute('data-slide-backdrop'))
    const bgEl = (boxes[boxes.length - 1] as HTMLElement | undefined) ?? root
    const cs = getComputedStyle(bgEl)
    const overlay = Array.from(bgEl.children).find(
      (c) =>
        !c.hasAttribute('data-slide-layer') &&
        !c.hasAttribute('data-media') &&
        /^rgba\(0, 0, 0, [\d.]+\)$/.test(getComputedStyle(c).backgroundColor)
    )
    const alpha = overlay ? Number(/rgba\(0, 0, 0, ([\d.]+)\)/.exec(getComputedStyle(overlay).backgroundColor)![1]) : null
    const mediaEl = Array.from(bgEl.children).find((c) => c.getAttribute('data-media') === 'background') as HTMLElement | undefined
    const front = mediaEl
      ? mediaEl instanceof HTMLImageElement || mediaEl instanceof HTMLVideoElement
        ? mediaEl
        : mediaEl.querySelector<HTMLImageElement | HTMLVideoElement>(':scope > img:not([data-media-backdrop]), :scope > video')
      : null
    return {
      backgroundColor: cs.backgroundColor,
      backgroundImage: cs.backgroundImage,
      backgroundSize: cs.backgroundSize,
      dim: alpha,
      media: mediaEl
        ? {
            tag: mediaEl.tagName,
            fit: mediaEl.getAttribute('data-media-fit'),
            src: front?.getAttribute('src') ?? '',
            transform: front?.style.transform ?? '',
            video:
              front instanceof HTMLVideoElement ? { autoplay: front.autoplay, loop: front.loop, muted: front.muted } : null
          }
        : null
    }
  }, scope) as Promise<SlideProbe | null>
}

/* ----------------------------------------------------------------- rig */

type Store = { getState: () => Record<string, (...a: unknown[]) => unknown> }

/** One launched app, its fixture items, its editor and its audience output. */
export class Rig {
  h!: Harness
  out!: Page
  /** The item the editor is open on. */
  itemId = ''
  /** The slide the editor is on, for Save and show. */
  slideIndex = 0

  constructor(readonly tag: string) {}

  get page(): Page {
    return this.h.page
  }

  async start(options: { output?: boolean; userData?: string; env?: Record<string, string> } = {}): Promise<void> {
    this.h = await launch({ userData: options.userData, env: options.env })
    if (options.output !== false) this.out = await this.openOutput()
  }

  async stop(): Promise<void> {
    if (this.h) {
      await invoke(this.page, 'program:clear').catch(() => undefined)
      await invoke(this.page, 'program:setLive', false).catch(() => undefined)
    }
    await this.h?.close()
  }

  store(fn: string, ...args: unknown[]): Promise<unknown> {
    return this.page.evaluate(
      async ([name, rest]) => {
        const st = (window as unknown as { __STORE__: Store }).__STORE__.getState()
        return await st[name as string]!(...(rest as unknown[]))
      },
      [fn, args] as const
    )
  }

  snapshot(): Promise<LibrarySnapshot> {
    return invoke<LibrarySnapshot>(this.page, 'library:snapshot')
  }

  async saved(id = this.itemId): Promise<ServiceItem> {
    const item = (await this.snapshot()).items.find((i) => i.id === id)
    if (!item) throw new Error(`${id} is not in the library`)
    return item
  }

  /** The saved slide at `index` (the one the editor is on by default). */
  async savedSlide(index = this.slideIndex, id = this.itemId): Promise<Slide> {
    return (await this.saved(id)).slides[index]
  }

  /** A saved layer, by id, on a saved slide. */
  async savedLayer<T extends Layer = Layer>(layerId: string, index = this.slideIndex, id = this.itemId): Promise<T> {
    const layer = (await this.savedSlide(index, id)).layers.find((l) => l.id === layerId)
    if (!layer) throw new Error(`layer ${layerId} is not on the saved slide`)
    return layer as T
  }

  /** A placeholder output, with the monitors' own outputs off (a covered window stops painting). */
  async openOutput(): Promise<Page> {
    for (const o of await invoke<Output[]>(this.page, 'program:outputs')) {
      if (!o.windowed && o.enabled) await invoke(this.page, 'program:updateOutput', o.id, { enabled: false })
    }
    const placeholder = await invoke<Output>(this.page, 'program:addOutput', `${this.tag} output`, null, { windowed: true })
    await invoke(this.page, 'program:setLive', true)
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const win = this.h.app
        .windows()
        .find((w) => w.url().includes('projection.html') && w.url().includes(placeholder.id))
      if (win) {
        await win.waitForLoadState('domcontentloaded')
        await win.waitForSelector('body', { timeout: 10_000 })
        return win
      }
      await this.page.waitForTimeout(200)
    }
    throw new Error('the audience output window never opened')
  }

  /** Saves a presentation item to the library, and the desk reloads it. */
  async putItem(id: string, name: string, slides: Slide[]): Promise<void> {
    const now = Date.now()
    await invoke(this.page, 'library:saveItem', {
      id,
      kind: 'presentation',
      name,
      color: '#8b9cf5',
      tags: [],
      slides,
      createdAt: now,
      updatedAt: now
    })
    await this.store('refreshLibrary')
  }

  /* ---------------------------------------------------------- the editor */

  async closeEditor(): Promise<void> {
    await this.store('setOverlay', { editorOpen: false, mediaModal: null })
    await this.page.waitForTimeout(250)
  }

  async openEditor(itemId: string, slideIndex = 0): Promise<void> {
    await this.closeEditor()
    this.itemId = itemId
    this.slideIndex = slideIndex
    // The editor opens on the slide the Service screen has selected, which an earlier test may have left anywhere.
    await this.store('selectSlide', 0)
    await this.store('setOverlay', { editorOpen: true, editorItemId: itemId, editorThemeId: null })
    await this.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
    if (slideIndex > 0) await this.pickSlide(slideIndex)
  }

  /** The slide list's thumbnails, by position. */
  async pickSlide(index: number): Promise<void> {
    this.slideIndex = index
    await this.page.locator('[class*="slidesScroll"] > [class*="slideRow"]').nth(index).click()
  }

  layerRow(layerId: string): Locator {
    return this.page.locator(`[data-editor-layer="${layerId}"] button[class*="layerMain"]`)
  }

  async select(layerId: string, extend = false): Promise<void> {
    await this.layerRow(layerId).click(extend ? { modifiers: ['ControlOrMeta'] } : undefined)
  }

  async tab(name: 'Text' | 'Layer' | 'Slide' | 'HTML' | 'Canvas'): Promise<void> {
    await this.page.getByRole('button', { name, exact: true }).click()
  }

  get pane(): Locator {
    return this.page.locator('[class*="rightPane"]')
  }

  /** A labelled field in the right pane (the label wraps the field). */
  field(label: string | RegExp): Locator {
    return this.pane.getByLabel(label, { exact: typeof label === 'string' })
  }

  /** A pressed-state button by its title or text. */
  btn(name: string): Locator {
    return this.pane.getByRole('button', { name, exact: true })
  }

  /** The select inside a label that starts with `label`. */
  select_(label: RegExp | string): Locator {
    return this.pane.locator('label', { hasText: label }).locator('select')
  }

  /** Types a number char by char, as a person does, and leaves the field. */
  async type(field: Locator, text: string, leave = true): Promise<void> {
    await field.click()
    await field.press('ControlOrMeta+A')
    await field.press('Delete')
    if (text !== '') await field.pressSequentially(text)
    if (leave) await field.press('Enter')
  }

  /** Writes the editor's work to the library and waits for it to land. */
  async save(): Promise<void> {
    const before = (await this.saved()).updatedAt
    await saveNow(this.page)
    await expect
      .poll(async () => (await this.saved()).updatedAt, { timeout: 10_000, message: 'Save did not reach the library' })
      .toBeGreaterThan(before)
  }

  /** The saved slide, on the audience output; waits for it to paint. */
  async show(index = this.slideIndex, marker: string | null = null): Promise<Slide> {
    const item = await this.saved()
    const slide = item.slides[index]
    await invoke(this.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: index, slide })
    await this.settle(marker)
    return slide
  }

  async settle(marker: string | null = null): Promise<void> {
    await this.out.waitForFunction(
      (want) => {
        const root = document.querySelector('[data-program-content]')
        if (!root) return false
        if (want !== null && !(root.textContent ?? '').includes(want)) return false
        return Array.from(document.querySelectorAll('[data-fit]')).every(
          (el) => (el as HTMLElement).dataset.fit === 'settled'
        )
      },
      marker,
      { timeout: 20_000 }
    )
    await this.out.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  }

  /** Save, then put the saved slide on the output. */
  async push(marker: string | null = null): Promise<Slide> {
    await this.save()
    return this.show(this.slideIndex, marker)
  }

  async onCanvas(layerId: string): Promise<LayerProbe> {
    const p = await probeLayer(this.page, CANVAS, layerId)
    if (!p) throw new Error(`the canvas paints no layer ${layerId}`)
    return p
  }

  /** The slide itself, on the editor's canvas. */
  async slideOnCanvas(): Promise<SlideProbe> {
    const p = await probeSlide(this.page, CANVAS)
    if (!p) throw new Error('the canvas paints no slide')
    return p
  }

  /** The slide itself, on the audience output. */
  async slideOnOutput(): Promise<SlideProbe> {
    const p = await probeSlide(this.out, OUTPUT)
    if (!p) throw new Error('the output paints no slide')
    return p
  }

  async onOutput(layerId: string): Promise<LayerProbe> {
    const p = await probeLayer(this.out, OUTPUT, layerId)
    if (!p) throw new Error(`the output paints no layer ${layerId}`)
    return p
  }

  /**
   * The editor's canvas and the audience window both hold `check`: what the
   * operator sees while editing is what the room gets once it is saved.
   */
  async both(layerId: string, check: (p: LayerProbe, where: 'canvas' | 'output') => void | Promise<void>): Promise<void> {
    await check(await this.onCanvas(layerId), 'canvas')
    await check(await this.onOutput(layerId), 'output')
  }
}

/** The mean of two numbers is close enough: layout rounds to a pixel. */
export const near = (actual: number, expected: number, tolerance = 1): void => {
  expect(Math.abs(actual - expected), `${actual} is not within ${tolerance} of ${expected}`).toBeLessThanOrEqual(tolerance)
}
