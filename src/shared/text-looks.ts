/**
 * The Text look presets: each sets how the type looks and leaves the rest to
 * the operator.
 *
 * A look owns the same six fields, every one of them: colour, weight, case,
 * spacing, outline and glow. So any look replaces the one before entirely, and
 * Manual takes a look off. None touches the font, the alignment or the line
 * height: those are the operator's, and a look that set them (Hero split's
 * left and bottom, Hollow + serif's Georgia) left them behind when changed.
 */
import { tr } from './i18n'
import type { TextStyle } from './types'

/** The style fields a look owns; anything not listed is left to the operator. */
export type LookPatch = Pick<TextStyle, 'color' | 'fontWeight' | 'textTransform' | 'letterSpacing' | 'stroke' | 'shadow'>

export interface TextLook {
  name: string
  tip: string
  patch: LookPatch
}

export const TEXT_LOOKS: TextLook[] = [
  {
    get name() { return tr('Manual') },
    get tip() { return tr('Plain white text, no effects') },
    patch: { color: '#ffffff', fontWeight: 600, textTransform: 'none', letterSpacing: 0, stroke: null, shadow: null }
  },
  {
    get name() { return tr('Neon street') },
    get tip() { return tr('Bright fill with a violet glow') },
    patch: {
      color: '#ffffff',
      fontWeight: 700,
      textTransform: 'uppercase',
      letterSpacing: 0.02,
      stroke: null,
      shadow: { x: 0, y: 0, blur: 42, color: '#a855f7' }
    }
  },
  {
    get name() { return tr('Outline pop') },
    get tip() { return tr('Hollow letters with a heavy white outline') },
    patch: {
      color: 'transparent',
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: 0.01,
      stroke: { width: 3, color: '#ffffff' },
      shadow: null
    }
  },
  {
    get name() { return tr('Hollow amber') },
    get tip() { return tr('Hollow letters outlined in warm amber') },
    patch: {
      color: 'transparent',
      fontWeight: 700,
      textTransform: 'none',
      letterSpacing: 0,
      stroke: { width: 2, color: '#f0a24b' },
      shadow: null
    }
  },
  {
    get name() { return tr('Retro RGB') },
    get tip() { return tr('Chromatic offset — cyan shadow, red edge') },
    patch: {
      color: '#f5f5f5',
      fontWeight: 700,
      textTransform: 'uppercase',
      letterSpacing: 0.04,
      stroke: { width: 1.5, color: '#e5484d' },
      shadow: { x: 6, y: 6, blur: 0, color: '#22d3ee' }
    }
  },
  {
    get name() { return tr('Celebrate') },
    get tip() { return tr('Warm headline with a deep drop shadow') },
    patch: {
      color: '#f0a24b',
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: 0.02,
      stroke: null,
      shadow: { x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.65)' }
    }
  },
  {
    get name() { return tr('Hero') },
    get tip() { return tr('Heavy capitals over a soft shadow') },
    patch: {
      color: '#ffffff',
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: -0.01,
      stroke: null,
      shadow: { x: 0, y: 4, blur: 18, color: 'rgba(0,0,0,.5)' }
    }
  },
  {
    get name() { return tr('Warm gold') },
    get tip() { return tr('Gold fill, soft shadow') },
    patch: {
      color: '#f5c451',
      fontWeight: 600,
      textTransform: 'none',
      letterSpacing: 0,
      stroke: null,
      shadow: { x: 0, y: 2, blur: 14, color: 'rgba(0,0,0,.55)' }
    }
  },
  {
    get name() { return tr('Cool cyan') },
    get tip() { return tr('Cyan fill with a matching halo') },
    patch: {
      color: '#67e8f9',
      fontWeight: 600,
      textTransform: 'none',
      letterSpacing: 0,
      stroke: null,
      shadow: { x: 0, y: 0, blur: 30, color: 'rgba(103,232,249,.55)' }
    }
  },
  {
    get name() { return tr('Wide caps') },
    get tip() { return tr('Light, widely tracked capitals') },
    patch: { color: '#ffffff', fontWeight: 500, textTransform: 'uppercase', letterSpacing: 0.18, stroke: null, shadow: null }
  },
  {
    get name() { return tr('Soft glow') },
    get tip() { return tr('White type with a gentle bloom') },
    patch: {
      color: '#ffffff',
      fontWeight: 500,
      textTransform: 'none',
      letterSpacing: 0,
      stroke: null,
      shadow: { x: 0, y: 0, blur: 34, color: 'rgba(255,255,255,.45)' }
    }
  }
]
