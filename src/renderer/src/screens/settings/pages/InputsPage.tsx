/**
 * Settings → Inputs: the cameras and capture cards the screens can show live
 * (the Video input layer, and a slide's Video input layer), and the sound
 * inputs that go with them (12 Oct).
 *
 * Each video input has its device, the size and frame rate asked of it, the
 * sound that plays with it (none, or one of the audio inputs below), a
 * mirror switch and its framing: zoom, pan and tilt, and Auto framing, which
 * keeps the person in the middle as they move (shared/framing.ts). The live
 * preview shows the shot as the screens will.
 */
import { tr } from '@shared/i18n'
import { fixed } from '@shared/units'
import React, { useMemo } from 'react'
import type { AudioInput, VideoInput, VideoInputFraming, VideoInputResolution } from '@shared/types'
import { makeId } from '@shared/defaults'
import { FRAMING_ZOOM_MAX, framingOf, isFramed } from '@shared/framing'
import { useStore } from '@/store'
import { Button, Card, Input, Select, Toggle } from '@/components/ui'
import { inputDeviceOf, inputDeviceOptions, inputDeviceValue, useDevices, type InputDevice } from '@/hooks/useDevices'
import type { DeviceChoice } from '@/stream/devices'
import { LiveInput, VideoInputs } from '@/components/slide/LiveInput'
import { useFollowStatus, type FollowStatus } from '@/framing/AutoFraming'
import { AccessRow } from '../AccessRow'
import { NoteRow, PageBusy, PageHead, PageTabs, Stack, useHeldSetting, useSettings, useSettingsTab } from '../SettingsScreen'

const TABS = ['Video', 'Audio']

const RESOLUTIONS: Array<{ value: VideoInputResolution; label: string }> = [
  { value: 'auto', get label() { return tr('Auto') } },
  { value: '720', label: '720p' },
  { value: '1080', label: '1080p' },
  { value: '2160', label: '4K' }
]

const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', borderTop: '1px solid var(--border)' }

/** The device a new input takes: the first plugged in that no input has yet, so the second of two identical cameras goes to the second input. */
const freeDevice = (list: DeviceChoice[], inputs: InputDevice[]): InputDevice => {
  const plugged = inputDeviceOptions(list, { device: '' })
  const free = plugged.find((o) => !inputs.some((i) => inputDeviceValue(i) === o.value)) ?? plugged[0]
  return free ? inputDeviceOf(free) : { device: '' }
}

/** A device for an input, each of two identical ones offered apart. */
const DeviceSelect: React.FC<{
  list: DeviceChoice[]
  value: InputDevice
  label: string
  onChange: (device: InputDevice) => void
  style?: React.CSSProperties
}> = ({ list, value, label, onChange, style }) => {
  const options = inputDeviceOptions(list, value)
  return (
    <Select
      value={inputDeviceValue(value)}
      aria-label={label}
      options={options}
      onChange={(e) => {
        const chosen = options.find((o) => o.value === e.target.value)
        if (chosen) onChange(inputDeviceOf(chosen))
      }}
      style={style}
    />
  )
}

export const InputsPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const [tab, setTab] = useSettingsTab(TABS)
  const { cameras, sound } = useDevices()
  if (!settings) return <PageBusy />
  const inputs = settings.inputs ?? { video: [], audio: [] }
  const save = (next: Partial<typeof inputs>): Promise<unknown> => patchSettings({ inputs: { ...inputs, ...next } })

  return (
    <>
      <PageHead id="inputs" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      <Stack>
        {tab === 'Audio' ? (
          <AudioCard audio={inputs.audio} sound={sound} onChange={(audio) => void save({ audio, video: inputs.video.map((v) => (v.audioInputId && !audio.some((a) => a.id === v.audioInputId) ? { ...v, audioInputId: null } : v)) })} />
        ) : (
          <VideoCard video={inputs.video} audio={inputs.audio} cameras={cameras} onChange={(video) => save({ video })} />
        )}
      </Stack>
    </>
  )
}

const VideoCard: React.FC<{
  video: VideoInput[]
  audio: AudioInput[]
  cameras: DeviceChoice[]
  onChange: (video: VideoInput[]) => Promise<unknown>
}> = ({ video, audio, cameras, onChange }) => {
  const set = (id: string, change: Partial<VideoInput>): Promise<unknown> => onChange(video.map((v) => (v.id === id ? { ...v, ...change } : v)))
  const free = freeDevice(cameras, video)
  return (
    <Card
      title={tr('Video inputs')}
      actions={
        <Button
          size="sm"
          disabled={cameras.length === 0}
          title={cameras.length === 0 ? tr('No camera or capture card found') : undefined}
          onClick={() =>
            void onChange([
              ...video,
              {
                id: makeId(),
                name: tr('Video input {number}', { number: video.length + 1 }),
                ...free,
                resolution: 'auto',
                frameRate: 30,
                audioInputId: null,
                mirror: false
              }
            ])
          }
        >
          {tr('Add video input')}
        </Button>
      }
    >
      <AccessRow kind="camera" />
      {video.length === 0 && <NoteRow>{tr('No video inputs yet')}</NoteRow>}
      {video.map((v) => (
        <VideoRow
          key={v.id}
          input={v}
          video={video}
          audio={audio}
          cameras={cameras}
          set={(change) => set(v.id, change)}
          onRemove={() => void onChange(video.filter((x) => x.id !== v.id))}
        />
      ))}
    </Card>
  )
}

const FOLLOW_TEXT: Record<FollowStatus['state'], string> = {
  get starting() { return tr('Starting') },
  get looking() { return tr('Looking for a person') },
  get following() { return tr('Following') },
  error: ''
}

const VideoRow: React.FC<{
  input: VideoInput
  video: VideoInput[]
  audio: AudioInput[]
  cameras: DeviceChoice[]
  set: (change: Partial<VideoInput>) => Promise<unknown>
  onRemove: () => void
}> = ({ input: v, video, audio, cameras, set, onRemove }) => {
  // Saved once a slider rests or is let go; the preview follows it as it moves.
  const framing = useHeldSetting(framingOf(v), (next: VideoInputFraming) => set({ framing: isFramed(next) ? next : undefined }))
  const shown = framing.shown
  const reframe = (change: Partial<VideoInputFraming>): void => framing.change({ ...shown, ...change })
  // A switch or a button: saved at once.
  const reframeNow = (change: Partial<VideoInputFraming>): void => {
    reframe(change)
    framing.flush()
  }
  // The preview here is live, like the screens, and shows the shot as they will.
  const live = useMemo(
    () => ({ inputs: video.map((x) => (x.id === v.id ? { ...x, framing: shown } : x)), live: true, showMissing: true }),
    [video, v.id, shown]
  )
  const status = useFollowStatus(v.id)
  const slider = (label: string, spoken: string, value: number, min: number, max: number, step: number, onChange: (n: number) => void, readout: string): React.ReactNode => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={spoken}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={framing.flush}
        onKeyUp={framing.flush}
        onBlur={framing.flush}
        style={{ width: 96 }}
      />
      <span className="mono" style={{ width: 34, color: 'var(--fg-muted)' }}>
        {readout}
      </span>
    </label>
  )
  const pan = Math.round((shown.x - 0.5) * 200)
  const tilt = Math.round((0.5 - shown.y) * 200)
  return (
    <div data-video-input-row={v.id} style={row}>
      <VideoInputs.Provider value={live}>
        <div style={{ position: 'relative', width: 160, aspectRatio: '16 / 9', borderRadius: 6, overflow: 'hidden', flex: 'none', containerType: 'size' } as React.CSSProperties}>
          <LiveInput inputId={v.id} fit="cover" />
        </div>
      </VideoInputs.Provider>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 260 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Input
            defaultValue={v.name}
            aria-label={tr('Video input name')}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== v.name && void set({ name: e.target.value.trim() })}
            style={{ width: 170, height: 26 }}
          />
          <DeviceSelect list={cameras} value={v} label={tr('{name} device', { name: v.name })} onChange={(device) => void set(device)} style={{ flex: 1, minWidth: 0 }} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Select
            value={v.resolution}
            aria-label={tr('{name} resolution', { name: v.name })}
            title={tr('Resolution')}
            options={RESOLUTIONS}
            onChange={(e) => void set({ resolution: e.target.value as VideoInputResolution })}
          />
          <Select
            value={String(v.frameRate)}
            aria-label={tr('{name} frame rate', { name: v.name })}
            title={tr('Frame rate')}
            options={[
              { value: '30', label: tr('30 fps') },
              { value: '60', label: tr('60 fps') }
            ]}
            onChange={(e) => void set({ frameRate: e.target.value === '60' ? 60 : 30 })}
          />
          <Select
            value={v.audioInputId ?? ''}
            aria-label={tr('{name} sound', { name: v.name })}
            title={tr('Sound')}
            options={[{ value: '', label: tr('No sound') }, ...audio.map((a) => ({ value: a.id, label: tr('Sound: {name}', { name: a.name }) }))]}
            onChange={(e) => void set({ audioInputId: e.target.value || null })}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <Toggle checked={v.mirror} onChange={(mirror) => void set({ mirror })} aria-label={tr('{name} mirror', { name: v.name })} />
            {tr('Mirror')}
          </label>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-video-input-framing={v.id}>
          {slider(tr('Zoom'), tr('{name} zoom', { name: v.name }), shown.zoom, 1, FRAMING_ZOOM_MAX, 0.1, (zoom) => reframe({ zoom }), `${fixed(shown.zoom, 1)}×`)}
          {slider(tr('Pan'), tr('{name} pan', { name: v.name }), pan, -100, 100, 1, (n) => reframe({ x: 0.5 + n / 200 }), String(pan))}
          {slider(tr('Tilt'), tr('{name} tilt', { name: v.name }), tilt, -100, 100, 1, (n) => reframe({ y: 0.5 - n / 200 }), String(tilt))}
          {(shown.zoom !== 1 || shown.x !== 0.5 || shown.y !== 0.5) && (
            <Button size="sm" onClick={() => reframeNow({ zoom: 1, x: 0.5, y: 0.5 })}>
              {tr('Reset')}
            </Button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }} title={tr('Keeps the person centered')}>
            <Toggle checked={shown.follow} onChange={(follow) => reframeNow({ follow })} aria-label={tr('{name} auto framing', { name: v.name })} />
            {tr('Auto framing')}
          </label>
          {shown.follow && (
            <span style={{ color: status?.state === 'error' ? 'var(--danger)' : 'var(--fg-muted)' }} data-auto-framing-status={status?.state ?? ''}>
              {status ? (status.state === 'error' ? status.message : FOLLOW_TEXT[status.state]) : ''}
              {shown.zoom === 1 && status?.state !== 'error' ? `${status ? ' · ' : ''}${tr('Zoom in to use it')}` : ''}
            </span>
          )}
        </div>
      </div>
      <Button size="sm" onClick={onRemove}>
        {tr('Remove')}
      </Button>
    </div>
  )
}

const AudioCard: React.FC<{
  audio: AudioInput[]
  sound: DeviceChoice[]
  onChange: (audio: AudioInput[]) => void
}> = ({ audio, sound, onChange }) => {
  const set = (id: string, change: Partial<AudioInput>): void => onChange(audio.map((a) => (a.id === id ? { ...a, ...change } : a)))
  return (
    <Card
      title={tr('Audio inputs')}
      actions={
        <Button
          size="sm"
          disabled={sound.length === 0}
          title={sound.length === 0 ? tr('No audio input found') : undefined}
          onClick={() => onChange([...audio, { id: makeId(), name: tr('Audio input {number}', { number: audio.length + 1 }), ...freeDevice(sound, audio) }])}
        >
          {tr('Add audio input')}
        </Button>
      }
    >
      <AccessRow kind="microphone" />
      {audio.length === 0 && <NoteRow>{tr('No audio inputs yet')}</NoteRow>}
      {audio.map((a) => (
        <div key={a.id} data-audio-input-row={a.id} style={row}>
          <Input
            defaultValue={a.name}
            aria-label={tr('Audio input name')}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== a.name && set(a.id, { name: e.target.value.trim() })}
            style={{ width: 170, height: 26 }}
          />
          <DeviceSelect list={sound} value={a} label={tr('{name} device', { name: a.name })} onChange={(device) => set(a.id, device)} style={{ flex: 1, maxWidth: 360 }} />
          <Button size="sm" onClick={() => onChange(audio.filter((x) => x.id !== a.id))}>
            {tr('Remove')}
          </Button>
        </div>
      ))}
    </Card>
  )
}
