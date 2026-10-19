/**
 * Whether a field's caret is on its first or last line as drawn.
 *
 * In the reflow editor ↑ on a field's first line goes to the slide before
 * and ↓ on its last to the slide after, as in ProPresenter. A sermon's slide
 * is often one long paragraph, wrapped, so the lines that count are the drawn
 * ones, not the line breaks: the words are laid out again in a hidden copy of
 * the field, with a mark at the start, the caret and the end, and the marks'
 * heights compared. Only asked on ↑ and ↓, and only when no line break
 * already answers it.
 */

/** What the copy has to share with the field for its words to wrap where the field's do. */
const COPIED = [
  'box-sizing',
  'width',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-style',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-stretch',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-align',
  'text-transform',
  'text-indent',
  'tab-size',
  'word-break',
  'overflow-wrap'
]

/** A mark with no width and no place to break at, so it moves no word to another line. */
const mark = (): HTMLSpanElement => {
  const el = document.createElement('span')
  el.textContent = '⁠'
  return el
}

/**
 * Whether a line break comes before and after the caret at `at`. At the very
 * start nothing comes before it: lastIndexOf reads a start below 0 as 0, so a
 * field whose words begin with a line break would seem to have one there.
 */
export const breaksAround = (text: string, at: number): { before: boolean; after: boolean } => ({
  before: at > 0 && text.lastIndexOf('\n', at - 1) !== -1,
  after: text.indexOf('\n', at) !== -1
})

export function caretLines(field: HTMLTextAreaElement): { first: boolean; last: boolean } {
  const text = field.value
  const at = field.selectionStart
  const { before: breakBefore, after: breakAfter } = breaksAround(text, at)
  // A line break on each side: neither, whatever the wrapping.
  if (breakBefore && breakAfter) return { first: false, last: false }

  const copy = document.createElement('div')
  const style = window.getComputedStyle(field)
  for (const prop of COPIED) copy.style.setProperty(prop, style.getPropertyValue(prop))
  copy.style.position = 'absolute'
  copy.style.visibility = 'hidden'
  copy.style.left = '-10000px'
  copy.style.top = '0'
  copy.style.height = 'auto'
  copy.style.whiteSpace = 'pre-wrap'
  const start = mark()
  const caret = mark()
  const end = mark()
  copy.append(start, text.slice(0, at), caret, text.slice(at), end)
  document.body.appendChild(copy)
  try {
    const line = Math.max(1, caret.offsetHeight / 2)
    return {
      first: !breakBefore && Math.abs(caret.offsetTop - start.offsetTop) < line,
      last: !breakAfter && Math.abs(end.offsetTop - caret.offsetTop) < line
    }
  } finally {
    copy.remove()
  }
}
