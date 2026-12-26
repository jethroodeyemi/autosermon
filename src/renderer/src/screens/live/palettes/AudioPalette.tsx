/** The audio mixer: a fader and a meter for each sound, the master, and the headphones. */
import { tr } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import { DELAY_MS_MAX, GAIN_DB, type AudioChannel, type AudioMix } from '@shared/switcher'
import { listDevices, type DeviceChoice } from '@/stream/devices'
import { Segmented, Select } from '@/components/ui'
import { NumberInput } from '@/overlays/editor/NumberInput'
import { Line, Slider, Switch, decibels } from '../controls'
import { Meter } from '../levels'
import { useLive } from '../live'
import css from '../live.module.css'

/** The speakers and headphones plugged in now. */
const useOutputs = (wanted: boolean): DeviceChoice[] => {
  const [list, setList] = useState<DeviceChoice[]>([])
  useEffect(() => {
    if (!wanted) return
    let gone = false
    const look = (): void => {
      void listDevices('audiooutput').then(
        (found) => !gone && setList(found),
        () => undefined
      )
    }
    look()
    navigator.mediaDevices.addEventListener('devicechange', look)
    return () => {
      gone = true
      navigator.mediaDevices.removeEventListener('devicechange', look)
    }
  }, [wanted])
  return list
}

const MIXES: Array<{ value: AudioMix; label: string; title: string }> = [
  { value: 'on', get label() { return tr('On') }, get title() { return tr('On') } },
  { value: 'afv', label: 'AFV', get title() { return tr('Audio follows video') } },
  { value: 'off', get label() { return tr('Off') }, get title() { return tr('Off') } }
]

const Channel: React.FC<{ channel: AudioChannel }> = ({ channel: c }) => {
  const { act } = useLive()
  return (
    <div className={css.channel} data-audio={c.id}>
      <div className={css.channelHead}>
        <span className={css.channelName} title={c.name}>
          {c.name}
        </span>
        <Segmented size="xs" value={c.mix} options={c.source ? MIXES : MIXES.filter((m) => m.value !== 'afv')} onChange={(mix) => act({ kind: 'audio', channel: c.id, mix })} />
      </div>
      <Meter channel={c.id} />
      <Slider label={tr('Level')} name={tr('{name} level', { name: c.name })} value={c.gainDb} {...GAIN_DB} step={0.5} reset={0} show={decibels} onChange={(gainDb) => act({ kind: 'audio', channel: c.id, gainDb })} />
      {c.delayMs !== null && (
        <Line label={tr('Delay')}>
          <NumberInput
            className={css.number}
            value={c.delayMs}
            min={0}
            max={DELAY_MS_MAX}
            decimals={0}
            inputMode="numeric"
            aria-label={tr('{name} delay', { name: c.name })}
            onCommit={(n) => n !== null && act({ kind: 'audio', channel: c.id, delayMs: Math.round(n) })}
          />
          <span className={css.unit}>{tr('ms')}</span>
        </Line>
      )}
    </div>
  )
}

export const AudioPalette: React.FC = () => {
  const { view, act, stream } = useLive()
  const audio = view.audio
  const own = view.kind === 'app'
  const outputs = useOutputs(own)
  if (!audio) return <span className={css.muted}>{tr('No audio mixer')}</span>
  const phones = audio.headphones
  const device = stream.panel.audio.headphones.device
  return (
    <div>
      {audio.channels.map((c) => (
        <Channel key={c.id} channel={c} />
      ))}
      <div className={css.channel} data-audio="master">
        <div className={css.channelHead}>
          <span className={css.channelName}>{tr('Master')}</span>
        </div>
        <Meter channel={null} />
        <Slider label={tr('Level')} name={tr('Master level')} value={audio.masterDb} {...GAIN_DB} step={0.5} reset={0} show={decibels} onChange={(gainDb) => act({ kind: 'master', gainDb })} />
      </div>
      {phones && (
        <div className={css.channel} data-audio="headphones">
          <Switch label={tr('Headphones')} on={phones.on} onChange={(on) => act({ kind: 'headphones', on })} />
          <Slider label={tr('Level')} name={tr('Headphones level')} value={phones.gainDb} {...GAIN_DB} step={0.5} reset={0} show={decibels} onChange={(gainDb) => act({ kind: 'headphones', gainDb })} />
          {own && (
            <Line label={tr('Output')}>
              <Select
                aria-label={tr('Headphones output')}
                value={device}
                options={[
                  { value: '', label: tr('System default') },
                  ...outputs.map((o) => ({ value: o.label, label: o.label })),
                  ...(device && !outputs.some((o) => o.label === device) ? [{ value: device, label: tr('{device} (not connected)', { device }) }] : [])
                ]}
                onChange={(e) => act({ kind: 'headphones', device: e.target.value })}
                style={{ flex: 1, minWidth: 0 }}
              />
            </Line>
          )}
        </div>
      )}
    </div>
  )
}
