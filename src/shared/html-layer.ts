/**
 * An HTML layer's markup and CSS, made safe to draw inside a slide.
 *
 * A layer's CSS used to be injected into the page as it was written, so a
 * `body{background:red}` or a `*{font-size:3px}` in one slide restyled the
 * operator's own window and every slide drawn after it. The layer is now drawn
 * inside a shadow root (the slide renderer's HtmlLayerView, and a declarative
 * one in the PNG export): its CSS reaches only its own markup, and page CSS
 * reaches nothing of it. This module makes the two strings that go in.
 *
 * - `html`, `body` and `:root` in a layer's CSS mean the layer (the wrapper
 *   its markup sits in), the way they meant the page when the author wrote them.
 * - Script, frames, plugins, links, metas, bases and templates are dropped, and
 *   so are inline event handlers and javascript: addresses. The projector
 *   window has no Content-Security-Policy of its own; the editor window has
 *   one, which silently refused what the projector then ran.
 * - Tags are rebuilt from their parts rather than passed through, so a
 *   half-tag cannot be completed by the text around it.
 */

/** The wrapper a layer's markup sits in, standing for html and body. */
export const HTML_LAYER_ROOT = 'as-html-root'

/** What a layer's own CSS is laid over: the wrapper fills the layer and the text is the slide's default. */
export const HTML_LAYER_BASE_CSS =
  `:host{display:block;width:100%;height:100%;overflow:hidden}` +
  `.${HTML_LAYER_ROOT}{width:100%;height:100%;overflow:hidden;box-sizing:border-box;` +
  `font:600 16px/1.2 Geist,system-ui,sans-serif;color:#fff}` +
  `.${HTML_LAYER_ROOT} *,.${HTML_LAYER_ROOT} *::before,.${HTML_LAYER_ROOT} *::after{box-sizing:border-box}`

const DROPPED_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'template',
  'noscript',
  'portal',
  'title',
  'head',
  'html',
  'body'
])

/** Elements whose content goes with them. */
const DROPPED_WITH_CONTENT = ['script', 'iframe', 'object', 'applet', 'noscript', 'template', 'frameset']

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'data', 'poster', 'background', 'srcset'])

const decodeEntities = (value: string): string =>
  value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_m, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&(?:tab|newline);/gi, '')

const safeChar = (code: number): string => (Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '')

/** Whether an address would run script (or load a page) rather than point at media. */
const unsafeUrl = (raw: string): boolean => {
  // eslint-disable-next-line no-control-regex
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]+/g, '').toLowerCase()
  return /^(javascript|vbscript|livescript):/.test(v) || /^data:(?:text\/html|application\/xhtml)/.test(v)
}

const attrsOf = (source: string): string => {
  const out: string[] = []
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m: RegExpExecArray | null
  while ((m = pattern.exec(source)) !== null) {
    const name = m[1]
    const lower = name.toLowerCase()
    const value = m[2] ?? m[3] ?? m[4]
    if (lower.startsWith('on') || lower === 'srcdoc' || lower === 'is' || lower === 'slot' || lower === 'part') continue
    if (value === undefined) {
      out.push(name)
      continue
    }
    if (URL_ATTRS.has(lower) && unsafeUrl(value)) continue
    if (lower === 'style' && /expression\s*\(|javascript:|@import/i.test(decodeEntities(value))) continue
    out.push(`${name}="${value.replace(/"/g, '&quot;')}"`)
  }
  return out.length ? ` ${out.join(' ')}` : ''
}

/** A CSS comment or string at `i`, so a brace inside one is not read as structure. Returns the index after it. */
const skipQuoted = (css: string, i: number): number => {
  const c = css[i]
  if (c === '/' && css[i + 1] === '*') {
    const end = css.indexOf('*/', i + 2)
    return end === -1 ? css.length : end + 2
  }
  if (c === '"' || c === "'") {
    let j = i + 1
    while (j < css.length && css[j] !== c) j += css[j] === '\\' ? 2 : 1
    return Math.min(css.length, j + 1)
  }
  return i
}

/** The index of the `}` that closes the block opened just before `from`, or the end of the text. */
const closeOf = (css: string, from: number): number => {
  let depth = 1
  let i = from
  while (i < css.length) {
    const skipped = skipQuoted(css, i)
    if (skipped !== i) {
      i = skipped
      continue
    }
    if (css[i] === '{') depth += 1
    else if (css[i] === '}' && (depth -= 1) === 0) return i
    i += 1
  }
  return css.length
}

/** `html`, `body` and `:root`, as whole words in one selector list, become the layer's wrapper. */
const retarget = (selectors: string): string =>
  selectors.replace(/(^|[\s,>+~(])(html|body|:root)(?![\w-])/gi, (_m, lead: string) => `${lead}.${HTML_LAYER_ROOT}`)

const NESTING_AT_RULES = /^@(media|supports|layer|container|scope|document)\b/i

const scopeRules = (css: string): string => {
  let out = ''
  let i = 0
  while (i < css.length) {
    // One rule: everything up to its `{`.
    let j = i
    while (j < css.length && css[j] !== '{' && css[j] !== ';' && css[j] !== '}') {
      const skipped = skipQuoted(css, j)
      j = skipped !== j ? skipped : j + 1
    }
    if (j >= css.length) {
      out += css.slice(i)
      break
    }
    const prelude = css.slice(i, j)
    const mark = css[j]
    if (mark !== '{') {
      // A statement (`@import …;`, `@charset …;`) or a stray brace.
      const text = prelude.trim()
      if (!/^@(import|namespace|charset)\b/i.test(text)) out += prelude + mark
      i = j + 1
      continue
    }
    const end = closeOf(css, j + 1)
    const body = css.slice(j + 1, end)
    const head = prelude.trim()
    if (head.startsWith('@')) {
      out += NESTING_AT_RULES.test(head) ? `${prelude}{${scopeRules(body)}}` : `${prelude}{${body}}`
    } else {
      out += `${retarget(prelude)}{${body}}`
    }
    i = end + 1
  }
  return out
}

/**
 * A layer's CSS for its shadow root: html, body and :root mean the layer, an
 * @import (a fetch from the projector) is dropped, and nothing can close the
 * style element it sits in.
 */
export const scopeLayerCss = (css: string): string =>
  scopeRules(String(css ?? '').replace(/<\/style/gi, '<\\/style').replace(/<!--/g, ''))

/** A layer's markup with anything that runs or loads a page taken out. */
export const sanitizeLayerHtml = (html: string): string => {
  let text = String(html ?? '')
  // Their content goes with them; an unclosed one takes the rest of the text.
  for (const tag of DROPPED_WITH_CONTENT) {
    text = text.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, 'gi'), '')
  }
  // A layer's own <style> blocks are scoped like its CSS field.
  text = text.replace(/<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi, (_m, css: string) => `<style>${scopeLayerCss(css)}</style>`)
  return text.replace(/<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g, (_m, close: string, name: string, rest: string) => {
    if (DROPPED_TAGS.has(name.toLowerCase())) return ''
    if (close) return `</${name}>`
    const selfClosing = /\/\s*$/.test(rest) ? ' /' : ''
    return `<${name}${attrsOf(rest.replace(/\/\s*$/, ''))}${selfClosing}>`
  })
}

/** What goes inside a layer's shadow root: the base rules, the layer's CSS, then its markup in the wrapper. */
export const htmlLayerShadowMarkup = (layer: { html: string; css: string }): string =>
  `<style>${HTML_LAYER_BASE_CSS}${scopeLayerCss(layer.css)}</style>` +
  `<div class="${HTML_LAYER_ROOT}">${sanitizeLayerHtml(layer.html)}</div>`
