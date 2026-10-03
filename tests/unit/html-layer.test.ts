/**
 * An HTML layer's CSS and markup, made safe to draw inside a slide: the CSS
 * reaches only the layer, and nothing in the markup runs.
 */
import { describe, expect, it } from 'vitest'
import {
  HTML_LAYER_ROOT,
  htmlLayerShadowMarkup,
  sanitizeLayerHtml,
  scopeLayerCss
} from '../../src/shared/html-layer'

describe('scopeLayerCss', () => {
  it('turns html, body and :root into the layer\'s own wrapper', () => {
    const out = scopeLayerCss('body{background:red} html, :root { color:blue } body > div{margin:0}')
    expect(out).toContain(`.${HTML_LAYER_ROOT}{background:red}`)
    expect(out).toContain(`.${HTML_LAYER_ROOT}, .${HTML_LAYER_ROOT} { color:blue }`)
    expect(out).toContain(`.${HTML_LAYER_ROOT} > div{margin:0}`)
    expect(out).not.toMatch(/(^|[\s,])body\b/)
  })

  it('leaves class names and values that merely contain those words alone', () => {
    const out = scopeLayerCss('.body{x:1} .html-note{y:2} p{font-family:body, sans-serif}')
    expect(out).toContain('.body{x:1}')
    expect(out).toContain('.html-note{y:2}')
    expect(out).toContain('font-family:body, sans-serif')
  })

  it('reaches inside media queries but not keyframes or font faces', () => {
    const out = scopeLayerCss('@media (min-width:1px){body{color:red}} @keyframes k{from{opacity:0}to{opacity:1}} @font-face{font-family:x;src:url(a)}')
    expect(out).toContain(`@media (min-width:1px){.${HTML_LAYER_ROOT}{color:red}}`)
    expect(out).toContain('@keyframes k{from{opacity:0}to{opacity:1}}')
    expect(out).toContain('@font-face{font-family:x;src:url(a)}')
  })

  it('drops @import and cannot close its own style element', () => {
    const out = scopeLayerCss('@import url(https://example.com/a.css); p{color:red} /* </style><script>x</script> */')
    expect(out).not.toContain('@import')
    expect(out).not.toMatch(/<\/style/i)
    expect(out).toContain('p{color:red}')
  })

  it('does not read a brace inside a string as structure', () => {
    const out = scopeLayerCss('p::after{content:"} body {"} body{color:red}')
    expect(out).toContain('p::after{content:"} body {"}')
    expect(out).toContain(`.${HTML_LAYER_ROOT}{color:red}`)
  })
})

describe('sanitizeLayerHtml', () => {
  it('keeps ordinary markup and attributes', () => {
    const html = '<div class="a" style="color:red"><h1>Hello</h1><img src="https://x.test/a.png" alt="a"><br/></div>'
    expect(sanitizeLayerHtml(html)).toBe(html.replace('<br/>', '<br />'))
  })

  it('drops script, frames, plugins, links, metas and bases with what is inside them', () => {
    const out = sanitizeLayerHtml(
      '<p>a</p><script>alert(1)</script><iframe src="x">y</iframe><object data="x"></object><embed src="x"><link rel="stylesheet" href="x"><meta http-equiv="refresh" content="0"><base href="x"><p>b</p>'
    )
    expect(out).toBe('<p>a</p><p>b</p>')
  })

  it('drops event handlers and javascript addresses, however they are written', () => {
    const out = sanitizeLayerHtml(
      '<img src=x onerror="alert(1)"><a href="JaVa\tScRiPt:alert(1)">a</a><a href="jav&#x61;script:alert(1)">b</a><a href="https://ok.test">c</a><div ONCLICK=x>d</div>'
    )
    expect(out).not.toMatch(/onerror|onclick|javascript/i)
    expect(out).toContain('href="https://ok.test"')
    expect(out).toContain('<img src="x">')
  })

  it('does not let the text around a removed tag finish a new one', () => {
    const out = sanitizeLayerHtml('<scr<script>ipt>alert(1)</scr</script>ipt>')
    expect(out).not.toMatch(/<script/i)
  })

  it('scopes a style block written inside the markup', () => {
    const out = sanitizeLayerHtml('<style>body{color:red}</style><p>x</p>')
    expect(out).toContain(`.${HTML_LAYER_ROOT}{color:red}`)
  })
})

describe('htmlLayerShadowMarkup', () => {
  it('puts the base rules, the layer css and the markup in the wrapper', () => {
    const out = htmlLayerShadowMarkup({ html: '<p>hi</p>', css: 'p{color:red}' })
    expect(out).toMatch(/^<style>.*p\{color:red\}<\/style><div class="as-html-root"><p>hi<\/p><\/div>$/s)
  })
})
