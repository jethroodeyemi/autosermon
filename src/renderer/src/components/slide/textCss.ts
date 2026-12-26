/**
 * A text box's style as CSS, in rendered pixels.
 *
 * Shared by the slide renderer and the scrolling text inside it, so a box
 * looks the same standing still as it does moving.
 */
import type React from 'react'
import type { TextStyle } from '@shared/types'
import { boxFill } from '@shared/box-fill'
import { fontCss } from '@shared/fonts'
import { setHeavy, wordBreak } from '@shared/typesetting'

/** `text` is what is in the box, set as its language is (shared/typesetting.ts); its `lang` goes on the same element. */
export const textStyleToCss = (st: TextStyle, scale: number, text = ''): React.CSSProperties => ({
  fontFamily: fontCss(st.fontFamily),
  fontWeight: st.fontWeight,
  fontStyle: st.italic ? 'italic' : 'normal',
  textDecoration: [st.underline && 'underline', st.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none',
  color: st.color,
  textAlign: st.align,
  lineHeight: st.lineHeight,
  letterSpacing: st.letterSpacing ? `${st.letterSpacing}em` : undefined,
  textTransform: st.textTransform === 'none' ? undefined : st.textTransform,
  padding: st.padding * scale,
  justifyContent: st.verticalAlign === 'top' ? 'flex-start' : st.verticalAlign === 'bottom' ? 'flex-end' : 'center',
  background: st.boxBackground ?? undefined,
  WebkitTextStroke: st.stroke ? `${st.stroke.width * scale}px ${st.stroke.color}` : undefined,
  textShadow: st.shadow
    ? `${st.shadow.x * scale}px ${st.shadow.y * scale}px ${st.shadow.blur * scale}px ${st.shadow.color}`
    : undefined,
  wordBreak: wordBreak(text),
  ...(setHeavy(text, st.fontFamily) ? { fontWeight: 900, fontSynthesisWeight: 'none' } : {})
})

/**
 * A slide's text box: its style, with the box's fill at its Box opacity.
 *
 * Box opacity is the fill's, not the box's: it used to be set as the whole
 * box's opacity, so ticking "Text box background" faded the words to 72%
 * along with it. (A stage layout's box keeps its opacity in the colour's own
 * alpha, which is why textStyleToCss leaves the fill as it is.)
 */
export const slideTextCss = (st: TextStyle, scale: number, text?: string): React.CSSProperties => ({
  ...textStyleToCss(st, scale, text),
  background: boxFill(st),
  // Rounded corners belong to the fill: a box without one has none to round.
  ...(st.boxBackground && st.boxRadius ? { borderRadius: st.boxRadius * scale } : {})
})
