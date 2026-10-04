/**
 * Text inspector: timer options (for timer layers), typography, the named
 * looks, style, colour, list and the element actions.
 *
 * Every control writes straight into the selected layer's `TextStyle`, so the
 * canvas — which renders through the same SlideView the projector uses — shows
 * exactly what the audience will get.
 */
import React from 'react'
import type {
  Layer,
  ListStyle,
  TextAlign,
  TextScroll,
  TextStyle,
  TextTransform,
  TimerLayer,
  VerticalAlign
} from '@shared/types'
import { ColorField, cx, Select } from '@/components/ui'
import s from './editor.module.css'
import { keyLabel } from '@/lib/chord'
import { InspectorScroll } from './InspectorScroll'
import { NumberInput } from './NumberInput'

/* ---------------------------------------------------------------- looks */

/** The style fields a look owns; anything not listed is left to the operator. */
export type LookPatch = Pick<TextStyle, 'color' | 'fontWeight' | 'textTransform' | 'letterSpacing' | 'stroke' | 'shadow'> &
  Partial<Pick<TextStyle, 'fontFamily' | 'align' | 'verticalAlign' | 'lineHeight'>>

export interface TextLook {
  name: string
  tip: string
  patch: LookPatch
}

export const TEXT_LOOKS: TextLook[] = [
  {
    name: 'Manual',
    tip: 'Plain white type — clears strokes, glows and transforms',
    patch: { color: '#ffffff', fontWeight: 600, textTransform: 'none', letterSpacing: 0, stroke: null, shadow: null }
  },
  {
    name: 'Neon street',
    tip: 'Bright fill with a violet glow',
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
    name: 'Outline pop',
    tip: 'Hollow letters with a heavy white outline',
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
    name: 'Hollow + serif',
    tip: 'Georgia, outlined in warm amber',
    patch: {
      fontFamily: 'Georgia',
      color: 'transparent',
      fontWeight: 700,
      textTransform: 'none',
      letterSpacing: 0,
      stroke: { width: 2, color: '#f0a24b' },
      shadow: null
    }
  },
  {
    name: 'Retro RGB',
    tip: 'Chromatic offset — cyan shadow, red edge',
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
    name: 'Celebrate',
    tip: 'Warm headline with a deep drop shadow',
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
    name: 'Hero split',
    tip: 'Left-aligned, bottom-anchored hero type',
    patch: {
      color: '#ffffff',
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: -0.01,
      stroke: null,
      shadow: { x: 0, y: 4, blur: 18, color: 'rgba(0,0,0,.5)' },
      align: 'left',
      verticalAlign: 'bottom',
      lineHeight: 1.05
    }
  },
  {
    name: 'Warm gold',
    tip: 'Gold fill, soft shadow',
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
    name: 'Cool cyan',
    tip: 'Cyan fill with a matching halo',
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
    name: 'Wide caps',
    tip: 'Light, widely tracked capitals',
    patch: { color: '#ffffff', fontWeight: 500, textTransform: 'uppercase', letterSpacing: 0.18, stroke: null, shadow: null }
  },
  {
    name: 'Soft glow',
    tip: 'White type with a gentle bloom',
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

const sig = (st: Pick<TextStyle, 'color' | 'stroke' | 'shadow' | 'textTransform'>): string =>
  [
    st.color,
    st.stroke ? `${st.stroke.width}/${st.stroke.color}` : '-',
    st.shadow ? `${st.shadow.x}/${st.shadow.y}/${st.shadow.blur}/${st.shadow.color}` : '-',
    st.textTransform
  ].join('|')

export const FONTS: Array<{ value: string; label: string }> = [
  { value: 'Geist', label: 'Default (Geist)' },
  { value: 'Geist Mono', label: 'Geist Mono' },
  { value: 'Inter', label: 'Inter' },
  { value: 'Anton', label: 'Anton' },
  { value: 'Georgia', label: 'Georgia' },
  { value: 'Times New Roman', label: 'Times New Roman' },
  { value: 'Playfair Display', label: 'Playfair Display' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Helvetica', label: 'Helvetica' },
  { value: 'Verdana', label: 'Verdana' },
  { value: 'Trebuchet MS', label: 'Trebuchet MS' },
  { value: 'Impact', label: 'Impact' },
  { value: 'Courier New', label: 'Courier New' }
]

const BOX_BG = 'rgba(0,0,0,.55)'

export interface InspectorTextProps {
  layer: Layer | null
  onStyle: (patch: Partial<TextStyle>, coalesce?: string) => void
  onTimer: (patch: Partial<Omit<TimerLayer, 'id' | 'kind' | 'style'>>) => void
  onLinked: (linked: boolean) => void
  onDuplicate: () => void
  onDelete: () => void
  onAddText: () => void
  /** Scrolling text for the selected text box. */
  onScroll?: (scroll: TextScroll, coalesce?: string) => void
  /** In a message theme: whether this box is where the message's words go. */
  messageText?: { on: boolean; onChange: (on: boolean) => void }
  /**
   * Parts a caller has no use for: a stage layout's objects are not linked
   * across slides, have no list style (their box is set elsewhere), and have
   * their own Duplicate and Delete. Everything shows when this is absent.
   */
  hide?: { linked?: boolean; list?: boolean; actions?: boolean }
}

const ToggleBtn: React.FC<{
  on: boolean
  title?: string
  onClick: () => void
  children: React.ReactNode
  style?: React.CSSProperties
}> = ({ on, title, onClick, children, style }) => (
  <button
    type="button"
    className={cx(s.groupBtn, on && s.groupBtnOn)}
    title={title}
    aria-pressed={on}
    onClick={onClick}
    style={style}
  >
    {children}
  </button>
)

export const InspectorText: React.FC<InspectorTextProps> = ({
  layer,
  onStyle,
  onTimer,
  onLinked,
  onDuplicate,
  onDelete,
  onAddText,
  onScroll,
  messageText,
  hide
}) => {
  if (!layer || (layer.kind !== 'text' && layer.kind !== 'timer')) {
    return (
      <div className={s.emptyPanel}>
        <span style={{ fontSize: 20, opacity: 0.5 }}>T</span>
        <span>No text box selected</span>
        <button type="button" className={s.textBtn} onClick={onAddText}>
          Add text box
        </button>
      </div>
    )
  }

  const st = layer.style
  const timer = layer.kind === 'timer' ? layer : null
  const bold = st.fontWeight >= 600
  const current = sig(st)

  return (
    <>
      {timer && (
        <div className={cx(s.section, s.sectionGap10)}>
          <div className={s.secLabel}>Timer</div>
          <Select
            title="Time format"
            value={timer.format}
            onChange={(e) => onTimer({ format: e.target.value as TimerLayer['format'] })}
            style={{ height: 32 }}
            options={[
              { value: 'ms', label: '0:00 (M:S)' },
              { value: 'hms', label: '00:00:00 (H:M:S)' }
            ]}
          />
          <label className={s.check}>
            <input
              type="checkbox"
              checked={timer.showSessionName}
              onChange={(e) => onTimer({ showSessionName: e.target.checked })}
            />
            Show session name
          </label>
          <label className={s.check}>
            <input
              type="checkbox"
              checked={timer.hideWhenInactive}
              onChange={(e) => onTimer({ hideWhenInactive: e.target.checked })}
            />
            Hide when timer is inactive
          </label>
          <div className={s.two}>
            <label className={s.fieldLabel}>
              When timer ends
              <Select
                value={timer.onEnd}
                onChange={(e) => onTimer({ onEnd: e.target.value as TimerLayer['onEnd'] })}
                style={{ height: 30 }}
                options={[
                  { value: 'zero', label: 'Show 0:00' },
                  { value: 'hide', label: 'Hide' }
                ]}
              />
            </label>
            <label className={s.fieldLabel}>
              On overrun
              <Select
                value={timer.onOverrun}
                onChange={(e) => onTimer({ onOverrun: e.target.value as TimerLayer['onOverrun'] })}
                style={{ height: 30 }}
                options={[
                  { value: 'color', label: 'Change color' },
                  { value: 'blink', label: 'Blink' }
                ]}
              />
            </label>
          </div>
        </div>
      )}

      {messageText && layer.kind === 'text' && (
        <div className={s.section}>
          {/* The words go in one box: it is moved by checking another, not by clearing this one (that falls back to the first). */}
          <label className={s.check} title={messageText.on ? 'The message goes in this box. Check another text box to move it.' : undefined}>
            <input
              type="checkbox"
              checked={messageText.on}
              disabled={messageText.on}
              onChange={(e) => messageText.onChange(e.target.checked)}
            />
            Message text goes here
          </label>
        </div>
      )}

      <div className={s.section}>
        <div className={s.secLabel}>Typography</div>
        <Select
          title="Font family"
          value={st.fontFamily}
          onChange={(e) => onStyle({ fontFamily: e.target.value })}
          style={{ height: 32 }}
          options={FONTS}
        />
        {!hide?.linked && (
          <label className={s.check}>
            <input
              type="checkbox"
              disabled={layer.kind !== 'text'}
              checked={layer.kind === 'text' && layer.linkedKey !== null}
              onChange={(e) => onLinked(e.target.checked)}
            />
            Linked text (shared across slides)
          </label>
        )}
      </div>

      <div className={s.section}>
        <div className={s.secLabel}>Text look</div>
        <div className={s.lookGrid}>
          {TEXT_LOOKS.map((look) => (
            <button
              key={look.name}
              type="button"
              className={cx(s.lookBtn, sig({ ...st, ...look.patch }) === current && s.lookBtnOn)}
              title={`${look.name} — ${look.tip}`}
              onClick={() => onStyle(look.patch)}
            >
              <span
                style={{
                  fontFamily: look.patch.fontFamily ? `${look.patch.fontFamily}, Geist, sans-serif` : undefined,
                  fontWeight: look.patch.fontWeight,
                  letterSpacing: `${(look.patch.letterSpacing ?? 0) * 0.6}em`,
                  textTransform: look.patch.textTransform === 'none' ? undefined : look.patch.textTransform,
                  color: look.patch.color,
                  WebkitTextStroke: look.patch.stroke
                    ? `${Math.max(0.5, look.patch.stroke.width / 4)}px ${look.patch.stroke.color}`
                    : undefined,
                  textShadow: look.patch.shadow
                    ? `${look.patch.shadow.x / 4}px ${look.patch.shadow.y / 4}px ${look.patch.shadow.blur / 4}px ${look.patch.shadow.color}`
                    : undefined,
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '100%'
                }}
              >
                {look.name}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className={s.section}>
        <div className={s.secLabel}>Style</div>
        <div className={s.group}>
          <ToggleBtn
            on={bold}
            title={`Bold (${keyLabel('Mod+B')})`}
            onClick={() => onStyle({ fontWeight: bold ? 400 : 700 })}
            style={{ fontWeight: 700 }}
          >
            B
          </ToggleBtn>
          <ToggleBtn
            on={st.italic}
            title={`Italic (${keyLabel('Mod+I')})`}
            onClick={() => onStyle({ italic: !st.italic })}
            style={{ fontStyle: 'italic' }}
          >
            I
          </ToggleBtn>
          <ToggleBtn
            on={st.underline}
            title={`Underline (${keyLabel('Mod+U')})`}
            onClick={() => onStyle({ underline: !st.underline })}
            style={{ textDecoration: 'underline' }}
          >
            U
          </ToggleBtn>
          <ToggleBtn
            on={st.strikethrough}
            title="Strikethrough"
            onClick={() => onStyle({ strikethrough: !st.strikethrough })}
            style={{ textDecoration: 'line-through' }}
          >
            S
          </ToggleBtn>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <div className={s.group} style={{ flex: 1 }}>
            {([
              ['left', 'L', 'Align left'],
              ['center', 'C', 'Align center'],
              ['right', 'R', 'Align right'],
              ['justify', 'J', 'Justify']
            ] as Array<[TextAlign, string, string]>).map(([value, label, title]) => (
              <ToggleBtn key={value} on={st.align === value} title={title} onClick={() => onStyle({ align: value })}>
                {label}
              </ToggleBtn>
            ))}
          </div>
          <div className={s.group} style={{ flex: 1 }}>
            {([
              ['top', '↑', 'Align top'],
              ['middle', '·', 'Align middle'],
              ['bottom', '↓', 'Align bottom']
            ] as Array<[VerticalAlign, string, string]>).map(([value, label, title]) => (
              <ToggleBtn
                key={value}
                on={st.verticalAlign === value}
                title={title}
                onClick={() => onStyle({ verticalAlign: value })}
              >
                {label}
              </ToggleBtn>
            ))}
          </div>
        </div>

        <div className={s.group}>
          {([
            ['uppercase', 'AA', 'Uppercase'],
            ['lowercase', 'aa', 'Lowercase'],
            ['capitalize', 'Aa', 'Capitalize']
          ] as Array<[TextTransform, string, string]>).map(([value, label, title]) => (
            <ToggleBtn
              key={value}
              on={st.textTransform === value}
              title={title}
              onClick={() => onStyle({ textTransform: st.textTransform === value ? 'none' : value })}
            >
              {label}
            </ToggleBtn>
          ))}
        </div>
      </div>

      <div className={s.section}>
        <div className={s.inline}>
          <span className={s.secLabel} style={{ width: 48, flex: 'none' }}>
            Color
          </span>
          <ColorField
            value={st.color === 'transparent' ? '#ffffff' : st.color}
            title="Text color"
            width={130}
            onChange={(hex) => onStyle({ color: hex }, `color:${layer.id}`)}
          />
        </div>

        <label className={s.check}>
          <input
            type="checkbox"
            checked={st.color === 'transparent'}
            onChange={(e) => onStyle({ color: e.target.checked ? 'transparent' : '#ffffff' })}
          />
          Transparent fill (outline only)
        </label>

        <div className={s.two}>
          <label className={s.fieldLabel}>
            Size
            <NumberInput
              className={s.numInput}
              placeholder={timer ? '220' : 'auto'}
              aria-label="Font size"
              value={st.fontSize}
              min={4}
              max={1000}
              decimals={1}
              allowEmpty
              onCommit={(n) => onStyle({ fontSize: n }, `size:${layer.id}`)}
            />
          </label>
          {/* A timer is one line at its size: it has nothing to fit and no list. */}
          {!timer && (
            <label className={s.fieldLabel}>
              Autofit
              <Select
                value={st.autofit}
                onChange={(e) => onStyle({ autofit: e.target.value as TextStyle['autofit'] })}
                style={{ height: 28 }}
                options={[
                  { value: 'off', label: 'Off (fixed size)' },
                  { value: 'both', label: 'Scale to fit (both)' },
                  { value: 'shrink', label: 'Shrink only' }
                ]}
              />
            </label>
          )}
        </div>

        <div className={s.fieldLabel}>
          <div className={s.rowBetween}>
            Line height
            <span className={s.mono}>{st.lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={1}
            max={2}
            step={0.05}
            value={st.lineHeight}
            aria-label="Line height"
            onChange={(e) => onStyle({ lineHeight: Number(e.target.value) }, `lh:${layer.id}`)}
            style={{ width: '100%' }}
          />
        </div>

        <div className={s.two}>
          <label className={s.fieldLabel}>
            Padding
            <NumberInput
              className={s.numInput}
              aria-label="Padding"
              value={st.padding}
              min={0}
              max={500}
              decimals={1}
              onCommit={(n) => n !== null && onStyle({ padding: n }, `pad:${layer.id}`)}
            />
          </label>
          <label className={s.fieldLabel}>
            Tracking
            <NumberInput
              className={s.numInput}
              title="Letter spacing (em)"
              aria-label="Tracking"
              value={st.letterSpacing}
              min={-0.5}
              max={2}
              decimals={3}
              onCommit={(n) => n !== null && onStyle({ letterSpacing: n }, `ls:${layer.id}`)}
            />
          </label>
        </div>
      </div>

      {!hide?.list && (
      <div className={s.section}>
        <div className={s.secLabel}>{timer ? 'Box' : 'List'}</div>
        {!timer && (
          <div className={s.group}>
            {([
              ['none', 'Off'],
              ['bullet', 'Bullets'],
              ['number', 'Numbers']
            ] as Array<[ListStyle, string]>).map(([value, label]) => (
              <ToggleBtn key={value} on={st.list === value} onClick={() => onStyle({ list: value })}>
                {label}
              </ToggleBtn>
            ))}
          </div>
        )}
        <label className={s.check}>
          <input
            type="checkbox"
            checked={st.boxBackground !== null}
            onChange={(e) => onStyle({ boxBackground: e.target.checked ? BOX_BG : null })}
          />
          Text box background
        </label>
        {st.boxBackground !== null && (
          <div className={s.fieldLabel}>
            <div className={s.rowBetween}>
              Box opacity
              <span className={s.mono}>{st.boxOpacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={st.boxOpacity}
              aria-label="Text box background opacity"
              onChange={(e) => onStyle({ boxOpacity: Number(e.target.value) }, `boxop:${layer.id}`)}
              style={{ width: '100%' }}
            />
          </div>
        )}
      </div>
      )}

      {onScroll && layer.kind === 'text' && <InspectorScroll layer={layer} onScroll={onScroll} />}

      {!hide?.actions && (
      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={`Duplicate layer (${keyLabel('Mod+D')})`} onClick={onDuplicate}>
          Duplicate
        </button>
        <button
          type="button"
          className={cx(s.actionBtn, s.actionDanger)}
          title="Delete layer (Del)"
          onClick={onDelete}
        >
          Delete
        </button>
      </div>
      )}
    </>
  )
}
