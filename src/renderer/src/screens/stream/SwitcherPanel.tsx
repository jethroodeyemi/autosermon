/**
 * The switcher's panel, as the hardware has it: the Program and Preview
 * buses, Cut and Auto with the transition, and — on an ATEM — Fade to Black,
 * the fader bar, the upstream keys and what the next transition takes, and
 * the downstream keys. On this computer the overlay screen's layers are its
 * downstream key.
 *
 * Every button is built from what the switcher reports: a Mini has one
 * upstream key, a Mini Extreme four and two downstream keys.
 */
import React, { useState } from 'react'
import type { AtemCommand, AtemView, StreamSettings, StreamSourceKey, StreamState } from '@shared/types'
import { cx } from '@/components/ui'
import css from './stream.module.css'

const STYLES: Array<[NonNullable<AtemView['me']>['style'], string]> = [
  ['mix', 'MIX'],
  ['dip', 'DIP'],
  ['wipe', 'WIPE'],
  ['dve', 'DVE'],
  ['sting', 'STING']
]

const seconds = (frames: number, fps: number): string => `${(frames / (fps || 30)).toFixed(2)}s`

export interface SwitcherActions {
  preview: (s: StreamSourceKey) => void
  program: (s: StreamSourceKey) => void
  cut: () => void
  transition: () => void
  overlay: (on: boolean) => void
  atem: (cmd: AtemCommand) => void
  setTransition: (patch: Partial<StreamSettings['transition']>) => void
}

/**
 * The fader bar: dragged, it runs the transition by hand; let go at the end, it is done.
 *
 * It follows the switcher again as soon as the hand is off it, whether that
 * was the mouse, a key or leaving the control: a bar left at the end of a
 * key press would sit there while the switcher went back to the start.
 */
const TBar: React.FC<{ position: number; onMove: (p: number) => void }> = ({ position, onMove }) => {
  const [held, setHeld] = useState<number | null>(null)
  const release = (): void => setHeld(null)
  return (
    <input
      type="range"
      className={css.tbar}
      min={0}
      max={1000}
      value={Math.round((held ?? position) * 1000)}
      aria-label="Fader bar"
      title="Fader bar"
      onChange={(e) => {
        const p = Number(e.target.value) / 1000
        setHeld(p)
        onMove(p)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyUp={release}
      onBlur={release}
    />
  )
}

/**
 * The transition rate in frames. Typed, it is sent when the field is left or
 * Enter is pressed, not at every digit: a switcher on air would take each
 * half-typed number. The field's arrows send at once, as a step is whole. A
 * number past the switcher's 1 to 250 is brought to the nearest end, as the
 * app's other number fields do, rather than dropped without a word.
 */
const RateField: React.FC<{ frames: number; title: string; onChange: (frames: number) => void }> = ({ frames, title, onChange }) => {
  const [draft, setDraft] = useState<string | null>(null)
  const send = (text: string): void => {
    if (text.trim() === '' || !Number.isFinite(Number(text))) return
    const n = Math.min(250, Math.max(1, Math.round(Number(text))))
    if (n !== frames) onChange(n)
  }
  const commit = (): void => {
    if (draft === null) return
    setDraft(null)
    send(draft)
  }
  return (
    <input
      type="number"
      min={1}
      max={250}
      value={draft ?? frames}
      aria-label="Rate in frames"
      title={title}
      style={{ width: 56 }}
      onChange={(e) => {
        // Typing names an input type; the arrows of a number field do not.
        if ((e.nativeEvent as InputEvent).inputType) setDraft(e.target.value)
        else send(e.target.value)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

export const SwitcherPanel: React.FC<{
  state: StreamState
  settings: StreamSettings
  act: SwitcherActions
}> = ({ state, settings, act }) => {
  const atem = settings.switcher === 'atem' ? state.atem : null
  const me = atem?.me ?? null
  const disabled = settings.switcher === 'atem' && atem?.status !== 'connected'
  const suggestion = state.auto.suggestion?.source
  const keyName = (key: StreamSourceKey): string => {
    const m = /^atem:(\d+)$/.exec(key)
    if (m && atem) return atem.inputs.find((i) => i.id === Number(m[1]))?.short ?? key
    return state.sources.find((s) => s.key === key)?.name ?? key
  }

  return (
    <div className={css.panel} data-switcher={settings.switcher}>
      <div className={css.buses}>
        <div className={css.busRow} role="group" aria-label="Program">
          <span className={css.busLabel}>Program</span>
          {state.sources.map((s) => (
            <button
              key={s.key}
              type="button"
              className={cx(css.key, s.key === state.program && css.keyProgram)}
              data-bus="program"
              data-source={s.key}
              aria-pressed={s.key === state.program}
              title={s.name}
              disabled={disabled}
              onClick={() => act.program(s.key)}
            >
              {keyName(s.key)}
            </button>
          ))}
        </div>
        <div className={css.busRow} role="group" aria-label="Preview">
          <span className={css.busLabel}>Preview</span>
          {state.sources.map((s) => (
            <button
              key={s.key}
              type="button"
              className={cx(css.key, s.key === state.preview && css.keyPreview, s.key === suggestion && css.keySuggest)}
              data-bus="preview"
              data-source={s.key}
              aria-pressed={s.key === state.preview}
              title={s.key === suggestion ? `${s.name}: ${state.auto.suggestion?.reason ?? ''}` : s.name}
              disabled={disabled}
              onClick={() => act.preview(s.key)}
            >
              {keyName(s.key)}
            </button>
          ))}
        </div>
      </div>

      <div className={css.groups}>
      <div className={css.group}>
        <span className={css.groupTitle}>Transition</span>
        <div className={css.groupRow}>
          <button type="button" data-action="cut" className={cx(css.key, css.big)} disabled={disabled || !state.preview} onClick={act.cut}>
            CUT
          </button>
          <button
            type="button"
            data-action="auto"
            className={cx(css.key, css.big, (state.mix || me?.inTransition) && css.keyProgram)}
            disabled={disabled || !state.preview}
            onClick={act.transition}
          >
            AUTO
          </button>
          {me && <TBar position={me.position} onMove={(p) => act.atem({ kind: 'position', position: p })} />}
        </div>
        {me ? (
          <>
            <div className={css.groupRow} role="group" aria-label="Transition style">
              {STYLES.map(([style, label]) => (
                <button
                  key={style}
                  type="button"
                  className={cx(css.key, me.style === style && css.keyOn)}
                  aria-pressed={me.style === style}
                  disabled={disabled}
                  onClick={() => act.atem({ kind: 'style', style })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={css.groupRow}>
              <span className={css.rate}>Rate</span>
              <RateField frames={me.rate} title={seconds(me.rate, atem?.frameRate ?? 30)} onChange={(frames) => act.atem({ kind: 'rate', frames })} />
              <span className={css.rate}>{seconds(me.rate, atem?.frameRate ?? 30)}</span>
            </div>
          </>
        ) : (
          <div className={css.groupRow} role="group" aria-label="Transition style">
            {(['cut', 'mix'] as const).map((style) => (
              <button
                key={style}
                type="button"
                className={cx(css.key, settings.transition.style === style && css.keyOn)}
                aria-pressed={settings.transition.style === style}
                onClick={() => act.setTransition({ style })}
              >
                {style.toUpperCase()}
              </button>
            ))}
            <select
              aria-label="Mix duration"
              value={settings.transition.durationMs}
              disabled={settings.transition.style !== 'mix'}
              onChange={(e) => act.setTransition({ durationMs: Number(e.target.value) })}
            >
              {[250, 500, 750, 1000, 1500, 2000].map((ms) => (
                <option key={ms} value={ms}>
                  {(ms / 1000).toFixed(2)}s
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {me && (
        <div className={css.group}>
          <span className={css.groupTitle}>Next transition</span>
          <div className={css.groupRow}>
            <button
              type="button"
              className={cx(css.key, me.next.background && css.keyOn)}
              aria-pressed={me.next.background}
              disabled={disabled}
              onClick={() => act.atem({ kind: 'next', part: 'background', on: !me.next.background })}
            >
              BKGD
            </button>
            {me.next.keys.map((on, k) => (
              <button
                key={k}
                type="button"
                className={cx(css.key, on && css.keyOn)}
                aria-pressed={on}
                disabled={disabled}
                onClick={() => act.atem({ kind: 'next', part: k, on: !on })}
              >
                KEY {k + 1}
              </button>
            ))}
          </div>
          <div className={css.groupRow}>
            {me.keys.map((k, i) => (
              <button
                key={i}
                type="button"
                className={cx(css.key, k.onAir && css.keyProgram)}
                aria-pressed={k.onAir}
                title={`Key ${i + 1} on air`}
                disabled={disabled}
                onClick={() => act.atem({ kind: 'keyOnAir', key: i, on: !k.onAir })}
              >
                ON AIR {i + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      {atem && atem.dsks.length > 0 && (
        <div className={css.group}>
          <span className={css.groupTitle}>Downstream keys</span>
          {atem.dsks.map((d, i) => (
            <div key={i} className={css.groupRow} role="group" aria-label={`DSK ${i + 1}`}>
              <span className={css.rate}>DSK {i + 1}</span>
              <button
                type="button"
                className={cx(css.key, d.tie && css.keyOn)}
                aria-pressed={d.tie}
                disabled={disabled}
                onClick={() => act.atem({ kind: 'dskTie', dsk: i, on: !d.tie })}
              >
                TIE
              </button>
              <button
                type="button"
                className={cx(css.key, d.onAir && css.keyProgram)}
                aria-pressed={d.onAir}
                disabled={disabled}
                onClick={() => act.atem({ kind: 'dskOnAir', dsk: i, on: !d.onAir })}
              >
                ON AIR
              </button>
              <button type="button" className={cx(css.key, d.inTransition && css.keyProgram)} disabled={disabled} onClick={() => act.atem({ kind: 'dskAuto', dsk: i })}>
                AUTO
              </button>
            </div>
          ))}
        </div>
      )}

      {me && (
        <div className={css.group}>
          <span className={css.groupTitle}>Fade to black</span>
          <button
            type="button"
            className={cx(css.key, css.big, (me.fadeToBlack.black || me.fadeToBlack.inTransition) && css.keyProgram)}
            aria-pressed={me.fadeToBlack.black}
            disabled={disabled}
            onClick={() => act.atem({ kind: 'fadeToBlack' })}
          >
            FTB
          </button>
        </div>
      )}

      {settings.switcher === 'app' && (
        <div className={css.group}>
          <span className={css.groupTitle}>Overlay</span>
          <button
            type="button"
            className={cx(css.key, css.big, state.overlay && !!settings.overlayOutputId && css.keyProgram)}
            aria-pressed={state.overlay && !!settings.overlayOutputId}
            title={settings.overlayOutputId ? 'The overlay screen’s layers over the cameras' : 'Choose an overlay screen in Settings → Stream'}
            disabled={!settings.overlayOutputId}
            onClick={() => act.overlay(!state.overlay)}
          >
            ON AIR
          </button>
        </div>
      )}
      </div>
    </div>
  )
}
