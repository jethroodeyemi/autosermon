/**
 * The browser display and pages of any size: a slide shows whole and centred
 * in the window, as on a screen of the window's shape, cut to its page; a
 * slide set in a theme of another size is drawn on a page of its own; a prop
 * is a page over it; and a window made another shape places them all again.
 */
import { describe, expect, it } from 'vitest'
import { displayPage } from '../../src/main/services/server/pages'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import { slideInTheme } from '../../src/shared/slide-box'
import type { Layer, ProgramContent, Slide, Theme } from '../../src/shared/types'

type El = Record<string, unknown> & { style: Record<string, string>; innerHTML: string; attrs: Record<string, string>; kids: El[] }

const element = (): El => {
  const attrs: Record<string, string> = {}
  const kids: El[] = []
  const el = {
    style: {} as Record<string, string>,
    attrs,
    kids,
    innerHTML: '',
    textContent: '',
    firstChild: { textContent: '' },
    parentNode: null as El | null,
    classList: { add: () => undefined, remove: () => undefined },
    querySelectorAll: () => [],
    querySelector: () => null,
    setAttribute: (k: string, v: string) => {
      attrs[k] = v
    },
    getAttribute: (k: string) => attrs[k] ?? null,
    appendChild: (kid: El) => {
      kids.push(kid)
      kid.parentNode = el
    },
    insertAdjacentHTML: () => undefined,
    offsetHeight: 0
  }
  return el as unknown as El
}

/** The page, in a window of a size, showing what it is sent. */
const open = (width: number, height: number) => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const nodes = new Map<string, El>()
  let placed: El[] = []
  const heard: Record<string, () => void> = {}
  const doc = {
    getElementById: (id: string) => nodes.get(id) ?? nodes.set(id, element()).get(id),
    createElement: () => element(),
    querySelectorAll: (q: string) => (q === '.pg' ? placed : []),
    addEventListener: () => undefined,
    documentElement: { contains: () => true },
    body: element(),
    hidden: false
  }
  const win = {
    innerWidth: width,
    innerHeight: height,
    addEventListener: (name: string, fn: () => void) => {
      heard[name] = fn
    },
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    setInterval: () => 0,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined
  }
  let socket: { onmessage?: (ev: { data: string }) => void } = {}
  function FakeSocket(this: typeof socket): void {
    socket = this
  }
  FakeSocket.prototype.send = () => undefined
  FakeSocket.prototype.close = () => undefined
  new Function('window', 'document', 'location', 'WebSocket', 'navigator', script)(win, doc, { protocol: 'http:', host: 'test' }, FakeSocket, {})
  const show = (slide: Slide | null, more: Record<string, unknown> = {}): string => {
    const content: ProgramContent = slide ? { type: 'slide', itemId: 'i', slideIndex: 0, slide } : ({ type: 'empty' } as ProgramContent)
    const state = { live: true, blackout: false, content, transition: { kind: 'none', duration: 0 }, ...more }
    socket.onmessage?.({ data: JSON.stringify({ ch: 'program', data: { state, display: {} } }) })
    const scenes = [nodes.get('s0')!, nodes.get('s1')!]
    return String(scenes.find((s) => s.innerHTML !== '')?.innerHTML ?? '')
  }
  return {
    show,
    stage: () => nodes.get('stage')!,
    props: () => nodes.get('propl')!,
    resize: (w: number, h: number, pages: El[]) => {
      placed = pages
      win.innerWidth = w
      win.innerHeight = h
      heard.resize?.()
    }
  }
}

const box = (rect: Layer['rect'], over: Record<string, unknown> = {}): Layer =>
  ({ id: 'b', kind: 'shape', name: 'Box', rect, rotation: 0, opacity: 1, visible: true, locked: false, shape: 'rectangle', fill: '#224466', stroke: null, radius: 0, ...over }) as Layer

const slide = (over: Partial<Slide> = {}): Slide => ({ ...textSlide('Words'), id: 's', background: { type: 'solid', value: '#101010' }, ...over })

/** Where a page is, from its style. */
const place = (css: string): Record<string, number> => {
  const px = (name: string): number => parseFloat(new RegExp(`(?:^|;)${name}:(-?[\\d.]+)px`).exec(css)?.[1] ?? 'NaN')
  return { left: px('left'), top: px('top'), width: px('width'), height: px('height'), scale: parseFloat(/scale\(([\d.]+)\)/.exec(css)?.[1] ?? 'NaN') }
}
const first = (html: string): Record<string, number> => place(/<div class="pg"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? '')

describe('the browser display', () => {
  it('fills a 16:9 window with the usual slide', () => {
    const page = open(1920, 1080)
    expect(first(page.show(slide()))).toEqual({ left: 0, top: 0, width: 1920, height: 1080, scale: 1 })
    expect(page.stage().style.transform).toBe('scale(1)')
    expect(open(1280, 720).stage().style.transform).toMatch(/^scale\(0\.66/)
  })

  it('shows a wide slide whole, in the middle', () => {
    const html = open(1920, 1080).show(slide({ size: { width: 3840, height: 1080 } }))
    expect(first(html)).toEqual({ left: 0, top: 270, width: 3840, height: 1080, scale: 0.5 })
    expect(html).toContain('data-w="3840" data-h="1080"')
  })

  it('a window of another shape is a screen of that shape: the usual slide in the middle, its stage all of it', () => {
    const page = open(3840, 1080)
    expect(first(page.show(slide()))).toEqual({ left: 960, top: 0, width: 1920, height: 1080, scale: 1 })
    expect(page.stage().style).toMatchObject({ width: '3840px', height: '1080px', transform: 'scale(1)' })
    // One made for it fills it.
    expect(first(page.show(slide({ size: { width: 3840, height: 1080 } })))).toEqual({ left: 0, top: 0, width: 3840, height: 1080, scale: 1 })
  })

  it('a window made another shape places the pages again, and keeps what is over what', () => {
    const page = open(1920, 1080)
    const pg = element()
    pg.setAttribute('data-w', '3840')
    pg.setAttribute('data-h', '1080')
    pg.style.zIndex = '3'
    page.resize(3840, 1080, [pg])
    expect(place(pg.style.cssText)).toEqual({ left: 0, top: 0, width: 3840, height: 1080, scale: 1 })
    expect(pg.style.cssText).toContain('z-index:3')
  })

  it('a slide set in a theme of another size is drawn on a page of its own', () => {
    const theme = {
      id: 't',
      name: 'T',
      background: { type: 'solid', value: '#000000' },
      textStyle: defaultTextStyle({ fontSize: 60 }),
      textRect: { x: 96, y: 800, w: 1728, h: 200 },
      layers: []
    } as unknown as Theme
    const wide = slide({ size: { width: 3840, height: 1080 }, layers: [box({ x: 1920, y: 0, w: 1920, h: 1080 })] })
    const html = open(1920, 1080).show(slideInTheme(wide, theme))
    expect(first(html)).toMatchObject({ width: 1920, height: 1080, scale: 1 })
    expect(html).toContain('width:3840px;height:1080px;transform:scale(0.5)')
  })

  it('HTML given another size is drawn larger, not in more room', () => {
    const html = (zoom?: number): Layer =>
      ({ id: 'h', kind: 'html', name: 'H', rect: { x: 0, y: 0, w: 800, h: 400 }, rotation: 0, opacity: 1, visible: true, locked: false, html: '<b>x</b>', css: '', ...(zoom ? { zoom } : {}) }) as Layer
    expect(open(1920, 1080).show(slide({ layers: [html(2)] }))).toContain('width:400px;height:200px;transform:scale(2)')
    expect(open(1920, 1080).show(slide({ layers: [html()] }))).not.toContain('scale(2)')
  })

  it('a prop is a page over the slide, of its own size', () => {
    const page = open(1920, 1080)
    page.show(slide(), { props: [{ id: 'p', at: 1, slide: slide({ id: 'ps', size: { width: 3840, height: 1080 } }) }] })
    const pg = page.props().kids[0]
    expect(pg.attrs).toMatchObject({ 'data-w': '3840', 'data-h': '1080' })
    expect(place(pg.style.cssText)).toEqual({ left: 0, top: 270, width: 3840, height: 1080, scale: 0.5 })
    expect(pg.kids[0].attrs['data-prop']).toBe('p')
  })
})
