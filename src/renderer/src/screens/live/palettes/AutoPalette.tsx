/** Automatic switching: its mode, what it would put on air and why, and what it sees on each source. */
import { appLocale, tr, trn } from '@shared/i18n'
import React from 'react'
import { Button, Segmented } from '@/components/ui'
import { nameOf, useLive } from '../live'
import css from '../live.module.css'

const HELD: Record<string, string> = {
  get manual() { return tr('Paused after a manual cut') },
  get shot() { return tr('Holding the shot') },
  get graphics() { return tr('A full-screen look is on air') }
}

const time = (at: number): string => new Date(at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const AutoPalette: React.FC = () => {
  const { state, view, stream, run } = useLive()
  const auto = state.auto
  const mode = stream.auto.mode
  const problems = [auto.vision.state === 'failed' ? auto.vision.error : null, stream.auto.vision === 'offline' ? state.engine.error : null].filter(Boolean)
  const seen = view.sources.filter((s) => auto.signals[s.key])
  return (
    <>
      <Segmented
        fill
        size="sm"
        value={mode}
        onChange={(next) => void run(() => window.autosermon['stream:setAutoMode'](next))}
        options={[
          { value: 'off', label: tr('Off') },
          { value: 'assist', label: tr('Assist'), title: tr('Suggests shots on Preview') },
          { value: 'auto', label: tr('Auto'), title: tr('Switches by itself') }
        ]}
      />
      {mode !== 'off' && (
        <>
          {problems.length > 0 && <span className={css.warn}>{problems.join(' · ')}</span>}
          {auto.suggestion ? (
            <div className={css.suggestion} data-suggestion={auto.suggestion.source}>
              <span className={css.suggestionText}>
                <b>{nameOf(view, auto.suggestion.source)}</b>
                <span className={css.muted}>{auto.suggestion.reason}</span>
              </span>
              {mode === 'assist' && (
                <Button variant="primary" onClick={() => void run(() => window.autosermon['stream:take']())}>
                  {tr('Take')}
                </Button>
              )}
            </div>
          ) : (
            <span className={css.muted}>{auto.held ? HELD[auto.held] : tr('No change')}</span>
          )}
          {seen.length > 0 && (
            <div className={css.seen} aria-label={tr('What each source shows')}>
              {seen.map((s) => {
                const { people, motion } = auto.signals[s.key]
                return (
                  <React.Fragment key={s.key}>
                    <span data-signal={s.key}>{s.long}</span>
                    <span className={css.muted}>{people === null ? '–' : trn(people, '{n} person', '{n} people')}</span>
                    <span className={css.bar} title={tr('Movement {percent}%', { percent: Math.round(motion * 100) })}>
                      <i style={{ width: `${Math.min(100, motion * 500)}%` }} />
                    </span>
                  </React.Fragment>
                )
              })}
            </div>
          )}
          {auto.log.length > 0 && (
            <ul className={css.log} aria-label={tr('Recent')}>
              {auto.log.map((l) => (
                <li key={`${l.at}-${l.source}`}>
                  <time>{time(l.at)}</time>
                  <span>
                    {l.taken
                      ? `${nameOf(view, l.source)} · ${l.reason}`
                      : tr('{source} · {reason} (offered)', { source: nameOf(view, l.source), reason: l.reason })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  )
}
