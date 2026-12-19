/**
 * The Stream page's inspector: automatic switching — its mode, what it
 * would put on air and why, and what it sees on each source — and, with an
 * ATEM, the rest of its panel: recording, macros and the audio mixer.
 */
import React, { useState } from 'react'
import type { AtemCommand, StreamSettings, StreamState } from '@shared/types'
import { Button, Segmented, cx } from '@/components/ui'
import { hms } from '@/lib/format'
import css from './stream.module.css'

const time = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/**
 * A channel's level. Each step is sent as it is dragged, and the fader stays
 * under the hand meanwhile: bound to the level the switcher last reported, it
 * jumped back between its answers. Let go, it follows the switcher again, as
 * the fader bar does.
 */
const LevelFader: React.FC<{ name: string; gainDb: number; onMove: (gainDb: number) => void }> = ({ name, gainDb, onMove }) => {
  const [held, setHeld] = useState<number | null>(null)
  const release = (): void => setHeld(null)
  return (
    <input
      type="range"
      min={-60}
      max={10}
      step={0.5}
      value={held ?? Math.max(-60, gainDb)}
      aria-label={`${name} level`}
      onChange={(e) => {
        const db = Number(e.target.value)
        setHeld(db)
        onMove(db)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyUp={release}
      onBlur={release}
    />
  )
}

export const AutoSection: React.FC<{
  state: StreamState
  settings: StreamSettings
  onMode: (mode: StreamSettings['auto']['mode']) => void
  onTake: () => void
  onRules: () => void
}> = ({ state, settings, onMode, onTake, onRules }) => {
  const auto = state.auto
  const name = (key: string): string => state.sources.find((s) => s.key === key)?.name ?? key
  const vision = settings.auto.vision
  const problems = [
    auto.vision.state === 'failed' ? auto.vision.error : null,
    vision === 'offline' ? state.engine.error : null
  ].filter(Boolean)
  return (
    <section className={css.section} aria-label="Automatic switching">
      <div className={css.sectionTitle}>
        Automatic switching
        <span className={css.spacer} />
        <Button size="sm" onClick={onRules}>
          Rules…
        </Button>
      </div>
      <Segmented
        fill
        value={settings.auto.mode}
        onChange={onMode}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'assist', label: 'Assist' },
          { value: 'auto', label: 'Auto' }
        ]}
      />
      {settings.auto.mode !== 'off' && (
        <>
          {problems.length > 0 && <span className={css.muted}>{problems.join(' · ')}</span>}
          {auto.suggestion ? (
            <div className={css.suggestion} data-suggestion={auto.suggestion.source}>
              <div className={css.suggestionText}>
                <span className={css.suggestionSource}>{name(auto.suggestion.source)}</span>
                <span className={css.muted}>{auto.suggestion.reason}</span>
              </div>
              {settings.auto.mode === 'assist' && (
                <Button variant="primary" onClick={onTake}>
                  Take
                </Button>
              )}
            </div>
          ) : (
            <span className={css.muted}>{auto.held === 'manual'
                ? 'Paused after a manual cut'
                : auto.held === 'shot'
                  ? 'Holding the shot'
                  : auto.held === 'graphics'
                    ? 'A full-screen look is on air'
                    : 'No change'}</span>
          )}
          {Object.keys(auto.signals).length > 0 && (
            <div className={css.signals} aria-label="What each source shows">
              {state.sources
                .filter((s) => auto.signals[s.key])
                .map((s) => {
                  const sig = auto.signals[s.key]
                  return (
                    <div key={s.key} className={css.signalRow} data-signal={s.key}>
                      <span>{s.name}</span>
                      <span className={css.muted}>{sig.people === null ? '–' : `${sig.people} ${sig.people === 1 ? 'person' : 'people'}`}</span>
                      <div className={css.bar} title={`Movement ${Math.round(sig.motion * 100)}%`}>
                        <div className={css.barFill} style={{ width: `${Math.min(100, sig.motion * 500)}%` }} />
                      </div>
                    </div>
                  )
                })}
            </div>
          )}
          {auto.log.length > 0 && (
            <ul className={css.logList} aria-label="Recent">
              {auto.log.map((l) => (
                <li key={`${l.at}-${l.source}`}>
                  <span className={css.logTime}>{time(l.at)}</span>
                  <span>
                    {name(l.source)} · {l.reason}
                    {l.taken ? '' : ' (offered)'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

export const AtemSections: React.FC<{ state: StreamState; act: (cmd: AtemCommand) => void }> = ({ state, act }) => {
  const atem = state.atem
  if (atem.status !== 'connected') return null
  return (
    <>
      {atem.recording && (
        <section className={css.section} aria-label="Recording">
          <div className={css.sectionTitle}>Recording on the switcher</div>
          <div className={css.groupRow}>
            <Button
              variant={atem.recording.state === 'recording' ? 'danger' : undefined}
              onClick={() => act({ kind: 'recording', on: atem.recording?.state !== 'recording' })}
            >
              {atem.recording.state === 'recording' ? 'Stop recording' : 'Record'}
            </Button>
            {atem.recording.state === 'recording' && <span className={css.health}>{hms(atem.recording.seconds)}</span>}
          </div>
          {atem.recording.error && <span className={cx(css.muted, css.healthWarn)}>{atem.recording.error}</span>}
        </section>
      )}
      {atem.macros.length > 0 && (
        <section className={css.section} aria-label="Macros">
          <div className={css.sectionTitle}>
            Macros
            <span className={css.spacer} />
            {atem.macroRunning !== null && (
              <Button size="sm" onClick={() => act({ kind: 'macroStop' })}>
                Stop
              </Button>
            )}
          </div>
          <div className={css.macros}>
            {atem.macros.map((m) => (
              <button
                key={m.index}
                type="button"
                className={cx(css.key, atem.macroRunning === m.index && css.keyOn)}
                title={m.name}
                onClick={() => act({ kind: 'macro', index: m.index })}
              >
                {m.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {atem.audio && atem.audio.channels.length > 0 && (
        <section className={css.section} aria-label="Audio">
          <div className={css.sectionTitle}>Audio</div>
          {atem.audio.channels.map((c) => (
            <div key={c.input} className={css.channel} data-audio={c.input}>
              <div className={css.channelRow}>
                <span title={c.name}>{c.name}</span>
                <span className={css.spacer} />
                <span className={css.rate}>{c.gainDb <= -60 ? '-∞' : `${c.gainDb.toFixed(1)} dB`}</span>
              </div>
              <div className={css.channelRow}>
              <Segmented
                size="sm"
                value={c.mix}
                onChange={(mix) => act({ kind: 'audio', input: c.input, mix })}
                options={[
                  { value: 'on', label: 'On' },
                  { value: 'afv', label: 'AFV' },
                  { value: 'off', label: 'Off' }
                ]}
              />
              <LevelFader name={c.name} gainDb={c.gainDb} onMove={(gainDb) => act({ kind: 'audio', input: c.input, gainDb })} />
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
