/**
 * A text box's style as CSS, in rendered pixels.
 *
 * Shared by the slide renderer and the scrolling text inside it, so a box
 * looks the same standing still as it does moving.
 */
import type React from 'react'
import type { TextStyle } from '@shared/types'
import { boxFill } from '@shared/box-fill'

export const textStyleToCss = (st: TextStyle, scale: number): React.CSSProperties => ({
  fontFamily: st.fontFamily === 'Geist Mono' ? "'Geist Mono', monospace" : `${st.fontFamily}, Geist, sans-serif`,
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
    : undefined
})

/**
 * A slide's text box: its style, with the box's fill at its Box opacity.
 *
 * Box opacity is the fill's, not the box's: it used to be set as the whole
 * box's opacity, so ticking "Text box background" faded the words to 72%
 * along with it. (A stage layout's box keeps its opacity in the colour's own
 * alpha, which is why textStyleToCss leaves the fill as it is.)
 */
export const slideTextCss = (st: TextStyle, scale: number): React.CSSProperties => ({
  ...textStyleToCss(st, scale),
  background: boxFill(st),
  // Rounded corners belong to the fill: a box without one has none to round.
  ...(st.boxBackground && st.boxRadius ? { borderRadius: st.boxRadius * scale } : {})
})
