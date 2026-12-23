/**
 * Text inspector: timer options (for timer layers), typography, the named
 * looks, style, colour, list and the element actions.
 *
 * Every control writes straight into the selected layer's `TextStyle`, so the
 * canvas — which renders through the same SlideView the projector uses — shows
 * exactly what the audience will get.
 */
import React, { useRef } from 'react'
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
import { TEXT_LOOKS } from '@shared/text-looks'
import { ColorField, cx, Select } from '@/components/ui'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { useFontOptions } from '@/lib/fonts'
import { TimerSelect } from '@/components/TimerSelect'
import s from './editor.module.css'
import { keyLabel } from '@/lib/chord'
import { InspectorScroll } from './InspectorScroll'
import { NumberInput } from './NumberInput'


const sig = (st: Pick<TextStyle, 'color' | 'stroke' | 'shadow' | 'textTransform'>): string =>
  [
    st.color,
    st.stroke ? `${st.stroke.width}/${st.stroke.color}` : '-',
    st.shadow ? `${st.shadow.x}/${st.shadow.y}/${st.shadow.blur}/${st.shadow.color}` : '-',
    st.textTransform
  ].join('|')

const BOX_BG = 'rgba(0,0,0,.55)'

/** Every font a text box can be set in: AutoSermon's own and the ones installed on this computer. */
const FontSelect: React.FC<{ value: string; onChange: (family: string) => void }> = ({ value, onChange }) => (
  <SearchSelect aria-label="Font family" value={value} options={useFontOptions(value)} onChange={onChange} />
)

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
  // What the text colour was before Transparent fill was ticked, per layer, so
  // unticking it restores that rather than always landing back on white.
  const lastColor = useRef<Record<string, string>>({})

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

  if (st.color !== 'transparent') lastColor.current[layer.id] = st.color

  return (
    <>
      {timer && (
        <div className={cx(s.section, s.sectionGap10)}>
          <div className={s.secLabel}>Timer</div>
          <TimerSelect value={timer.timerId} onChange={(timerId) => onTimer({ timerId: timerId ?? undefined })} style={{ height: 32 }} />
          <Select
            title="Time format"
            value={timer.format}
            onChange={(e) => onTimer({ format: e.target.value as TimerLayer['format'] })}
            style={{ height: 32 }}
            options={[
              { value: 'ms', label: '0:00 (M:S)' },
              { value: 'hms', label: '00:00:00 (H:M:S)' },
              { value: 's', label: '0 (seconds)' }
            ]}
          />
          <label className={s.check}>
            <input
              type="checkbox"
              checked={timer.showSessionName}
              onChange={(e) => onTimer({ showSessionName: e.target.checked })}
            />
            Show name
          </label>
          <label className={s.check}>
            <input
              type="checkbox"
              checked={timer.hideWhenInactive}
              onChange={(e) => onTimer({ hideWhenInactive: e.target.checked })}
            />
            Hide when timer is inactive
          </label>
          <label className={s.check}>
            <input type="checkbox" checked={timer.pulse === true} onChange={(e) => onTimer({ pulse: e.target.checked || undefined })} />
            Pulse each second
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
        <FontSelect value={st.fontFamily} onChange={(fontFamily) => onStyle({ fontFamily })} />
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
            onChange={(e) =>
              onStyle({ color: e.target.checked ? 'transparent' : (lastColor.current[layer.id] ?? '#ffffff') })
            }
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
          <>
            <div className={s.inline}>
              <span className={s.secLabel} style={{ width: 48, flex: 'none' }}>
                Box
              </span>
              <ColorField
                value={st.boxBackground}
                title="Text box background color"
                width={130}
                onChange={(hex) => onStyle({ boxBackground: hex }, `boxbg:${layer.id}`)}
              />
            </div>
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
            <label className={s.fieldLabel}>
              Corner radius
              <NumberInput
                className={s.numInput}
                aria-label="Text box corner radius"
                value={st.boxRadius ?? 0}
                min={0}
                max={540}
                decimals={0}
                onCommit={(n) => n !== null && onStyle({ boxRadius: n }, `boxr:${layer.id}`)}
              />
            </label>
          </>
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
