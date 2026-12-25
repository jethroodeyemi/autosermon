/** Recording and streaming, by this computer or by the ATEM. */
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
          {rec.on ? 'Stop' : 'Record'}
        </Button>
        {rec.on && !onAtem && (
          <Button size="sm" onClick={() => void run(() => window.autosermon['recorder:pause']())}>
            {rec.paused ? 'Resume' : 'Pause'}
          </Button>
        )}
      </div>
      {onAtem ? (
        atem ? (
          <>
            {atem.error && <span className={css.warn}>{atem.error}</span>}
            <Line label="Disk">
              <span>{left || 'No disk'}</span>
              {atem.disks > 1 && (
                <Button size="xs" onClick={() => act({ kind: 'recordingSettings', switchDisk: true })}>
                  Switch disk
                </Button>
              )}
            </Line>
            <Line label="File name">
              <Input
                key={atem.name}
                defaultValue={atem.name}
                aria-label="File name"
                disabled={rec.on}
                onBlur={(e) => e.target.value.trim() && e.target.value !== atem.name && act({ kind: 'recordingSettings', name: e.target.value.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                style={{ flex: 1, minWidth: 0 }}
              />
            </Line>
            {atem.iso !== null && <Switch label="All inputs" name="Record all inputs" on={atem.iso} disabled={rec.on} onChange={(iso) => act({ kind: 'recordingSettings', iso })} />}
          </>
        ) : (
          <span className={css.muted}>This ATEM cannot record</span>
        )
      ) : (
        <>
          {rec.on && file && (
            <Line label="File">
              <span className={css.channelName} title={file}>
                {fileName(file)}
              </span>
            </Line>
          )}
          {disk && (
            <Line label="Disk">
              <span>{[bytes(disk.free), left].filter(Boolean).join(' · ')}</span>
            </Line>
          )}
        </>
      )}
      <div className={css.buttons}>
        {!onAtem && (
          <Button size="sm" onClick={() => void run(() => window.autosermon['recorder:openFolder']())}>
            Open folder
          </Button>
        )}
        <Button size="sm" onClick={() => settings('Recording')}>
          Settings…
        </Button>
      </div>
    </>
  )
}

export const StreamingPalette: React.FC<{ onStream: (on: boolean) => void }> = ({ onStream }) => {
  const { state, view, stream, settings } = useLive()
  const out = useStreaming()
  const atem = view.streaming
  const sent = out.atem ? atem && out.on && { kbps: atem.kbps, more: `Cache ${atem.cache}%` } : state.health && { kbps: state.health.kbps, more: `${Math.round(state.health.fps)} fps` }
  return (
    <>
      <div className={css.buttons}>
        <Button size="sm" className={cx(out.on && css.lit)} disabled={out.busy || (out.atem && !atem)} onClick={() => onStream(!out.on)}>
          {out.on ? 'End stream' : 'Go live'}
        </Button>
      </div>
      {out.atem && !atem ? (
        <span className={css.muted}>This ATEM cannot stream</span>
      ) : (
        <Line label="Service">
          <span className={css.channelName}>{out.atem && out.on && atem?.service ? atem.service : stream.service === 'youtube' ? 'YouTube' : stream.serverUrl || 'Custom server'}</span>
        </Line>
      )}
      <Line label="Stream key">
        <span className={stream.hasKey ? undefined : css.warn}>{stream.hasKey ? 'Added' : 'Missing'}</span>
      </Line>
      {sent && (
        <Line label="Sending">
          <span>
            {(sent.kbps / 1000).toFixed(1)} Mb/s · {sent.more}
          </span>
        </Line>
      )}
      {state.error && <span className={css.warn}>{state.error}</span>}
      <div className={css.buttons}>
        <Button size="sm" onClick={() => settings('Streaming')}>
          Settings…
        </Button>
      </div>
    </>
  )
}
