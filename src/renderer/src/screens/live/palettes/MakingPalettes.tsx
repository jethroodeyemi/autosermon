/** Recording and streaming, by this computer or by the ATEM. */
import { tr, trx } from '@shared/i18n'
import { inFps, inMbps } from '@shared/units'
import React from 'react'
import { useStore } from '@/store'
import { Button, Input, cx } from '@/components/ui'
import { bytes } from '@/lib/format'
import { Line, Switch } from '../controls'
import { useLive } from '../live'
import { timeLeft, useAtemRecords, useMinutesLeft, useRecording, useStreaming } from '../output'
import type { DiskSpace } from '../disk'
import css from '../live.module.css'

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

export const RecordingPalette: React.FC<{ disk: DiskSpace | null; onRecord: (on: boolean) => void }> = ({ disk, onRecord }) => {
  const { view, act, run, settings } = useLive()
  const own = useStore((s) => s.recorder)
  const onAtem = useAtemRecords()
  const rec = useRecording()
  const left = timeLeft(useMinutesLeft(disk))
  const atem = view.recording
  const file = own.video.file ?? own.audio.file
  return (
    <>
      <div className={css.buttons}>
        <Button size="sm" className={cx(rec.on && css.lit)} disabled={rec.busy || (onAtem && !atem)} onClick={() => onRecord(!rec.on)}>
          {rec.on ? tr('Stop') : tr('Record')}
        </Button>
        {rec.on && !onAtem && (
          <Button size="sm" onClick={() => void run(() => window.autosermon['recorder:pause']())}>
            {rec.paused ? tr('Resume') : tr('Pause')}
          </Button>
        )}
      </div>
      {onAtem ? (
        atem ? (
          <>
            {atem.error && <span className={css.warn}>{atem.error}</span>}
            <Line label={tr('Disk')}>
              <span>{left || tr('No disk')}</span>
              {atem.disks > 1 && (
                <Button size="xs" onClick={() => act({ kind: 'recordingSettings', switchDisk: true })}>
                  {tr('Switch disk')}
                </Button>
              )}
            </Line>
            <Line label={tr('File name')}>
              <Input
                key={atem.name}
                defaultValue={atem.name}
                aria-label={tr('File name')}
                disabled={rec.on}
                onBlur={(e) => e.target.value.trim() && e.target.value !== atem.name && act({ kind: 'recordingSettings', name: e.target.value.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                style={{ flex: 1, minWidth: 0 }}
              />
            </Line>
            {atem.iso !== null && <Switch label={tr('All inputs')} name={tr('Record all inputs')} on={atem.iso} disabled={rec.on} onChange={(iso) => act({ kind: 'recordingSettings', iso })} />}
          </>
        ) : (
          <span className={css.muted}>{tr('This ATEM cannot record')}</span>
        )
      ) : (
        <>
          {rec.on && file && (
            <Line label={tr('File')}>
              <span className={css.channelName} title={file}>
                {fileName(file)}
              </span>
            </Line>
          )}
          {disk && (
            <Line label={tr('Disk')}>
              <span>{[bytes(disk.free), left].filter(Boolean).join(' · ')}</span>
            </Line>
          )}
        </>
      )}
      <div className={css.buttons}>
        {!onAtem && (
          <Button size="sm" onClick={() => void run(() => window.autosermon['recorder:openFolder']())}>
            {tr('Open folder')}
          </Button>
        )}
        <Button size="sm" onClick={() => settings('Recording')}>
          {tr('Settings…')}
        </Button>
      </div>
    </>
  )
}

export const StreamingPalette: React.FC<{ onStream: (on: boolean) => void }> = ({ onStream }) => {
  const { state, view, stream, settings } = useLive()
  const out = useStreaming()
  const atem = view.streaming
  const sent = out.atem ? atem && out.on && { kbps: atem.kbps, more: tr('Cache {percent}%', { percent: atem.cache }) } : state.health && { kbps: state.health.kbps, more: inFps(Math.round(state.health.fps)) }
  return (
    <>
      <div className={css.buttons}>
        <Button size="sm" className={cx(out.on && css.lit)} disabled={out.busy || (out.atem && !atem)} onClick={() => onStream(!out.on)}>
          {out.on ? tr('End stream') : tr('Go live')}
        </Button>
      </div>
      {out.atem && !atem ? (
        <span className={css.muted}>{tr('This ATEM cannot stream')}</span>
      ) : (
        <Line label={trx('streaming', 'Service')}>
          <span className={css.channelName}>{out.atem && out.on && atem?.service ? atem.service : stream.service === 'youtube' ? 'YouTube' : stream.serverUrl || tr('Custom server')}</span>
        </Line>
      )}
      <Line label={tr('Stream key')}>
        <span className={stream.hasKey ? undefined : css.warn}>{stream.hasKey ? tr('Added') : tr('Missing')}</span>
      </Line>
      {sent && (
        <Line label={tr('Sending')}>
          <span>
            {inMbps(sent.kbps)} · {sent.more}
          </span>
        </Line>
      )}
      {state.error && <span className={css.warn}>{state.error}</span>}
      <div className={css.buttons}>
        <Button size="sm" onClick={() => settings('Streaming')}>
          {tr('Settings…')}
        </Button>
      </div>
    </>
  )
}
