/**
 * Settings → Inputs: the cameras and capture cards the screens can show live
 * (the Video input layer, and a slide's Video input layer), and the sound
 * inputs that go with them (12 Oct).
 *
 * Each video input has its device, the size and frame rate asked of it, the
 * sound that plays with it (none, or one of the audio inputs below) and a
 * mirror switch, with a live preview of what it gives.
 */
import React, { useMemo } from 'react'
import type { AudioInput, VideoInput, VideoInputResolution } from '@shared/types'
import { makeId } from '@shared/defaults'
import { useStore } from '@/store'
import { Button, Card, Input, Select, Toggle } from '@/components/ui'
import { deviceOptions, useDevices } from '@/hooks/useDevices'
import { LiveInput, VideoInputs } from '@/components/slide/LiveInput'
import { NoteRow, PageBusy, PageHead, PageTabs, Stack, useSettings, useSettingsTab } from '../SettingsScreen'

const TABS = ['Video', 'Audio']

const RESOLUTIONS: Array<{ value: VideoInputResolution; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: '720', label: '720p' },
  { value: '1080', label: '1080p' },
  { value: '2160', label: '4K' }
]

const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', borderTop: '1px solid var(--border)' }

export const InputsPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const [tab, setTab] = useSettingsTab(TABS)
  const { cameras, sound } = useDevices()
  if (!settings) return <PageBusy />
  const inputs = settings.inputs ?? { video: [], audio: [] }
  const save = (next: Partial<typeof inputs>): void => void patchSettings({ inputs: { ...inputs, ...next } })

  return (
    <>
      <PageHead id="inputs" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      <Stack>
        {tab === 'Audio' ? (
          <AudioCard audio={inputs.audio} sound={sound} onChange={(audio) => save({ audio, video: inputs.video.map((v) => (v.audioInputId && !audio.some((a) => a.id === v.audioInputId) ? { ...v, audioInputId: null } : v)) })} />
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
  cameras: Array<{ label: string }>
  onChange: (video: VideoInput[]) => void
}> = ({ video, audio, cameras, onChange }) => {
  const set = (id: string, change: Partial<VideoInput>): void => onChange(video.map((v) => (v.id === id ? { ...v, ...change } : v)))
  const free = cameras.find((d) => !video.some((v) => v.device === d.label))
  // The previews here are live, like the screens.
  const live = useMemo(() => ({ inputs: video, live: true, showMissing: true }), [video])
  return (
    <Card
      title="Video inputs"
      actions={
        <Button
          size="sm"
          disabled={cameras.length === 0}
          title={cameras.length === 0 ? 'No camera or capture card is plugged in' : undefined}
          onClick={() =>
            onChange([
              ...video,
              {
                id: makeId(),
                name: `Video input ${video.length + 1}`,
                device: (free ?? cameras[0])?.label ?? '',
                resolution: 'auto',
                frameRate: 30,
                audioInputId: null,
                mirror: false
              }
            ])
          }
        >
          Add video input
        </Button>
      }
    >
      {video.length === 0 && <NoteRow>No video inputs yet</NoteRow>}
      <VideoInputs.Provider value={live}>
        {video.map((v) => (
          <div key={v.id} data-video-input-row={v.id} style={row}>
            <div style={{ position: 'relative', width: 160, aspectRatio: '16 / 9', borderRadius: 6, overflow: 'hidden', flex: 'none', containerType: 'size' } as React.CSSProperties}>
              <LiveInput inputId={v.id} fit="cover" />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 260 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <Input
                  defaultValue={v.name}
                  aria-label="Video input name"
                  onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== v.name && set(v.id, { name: e.target.value.trim() })}
                  style={{ width: 170, height: 26 }}
                />
                <Select
                  value={v.device}
                  aria-label={`${v.name} device`}
                  options={deviceOptions(cameras as Array<{ id: string; label: string }>, v.device, 'Choose…').filter((o) => o.value !== '')}
                  onChange={(e) => set(v.id, { device: e.target.value })}
                  style={{ flex: 1, minWidth: 0 }}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Select
                  value={v.resolution}
                  aria-label={`${v.name} resolution`}
                  title="Resolution"
                  options={RESOLUTIONS}
                  onChange={(e) => set(v.id, { resolution: e.target.value as VideoInputResolution })}
                />
                <Select
                  value={String(v.frameRate)}
                  aria-label={`${v.name} frame rate`}
                  title="Frame rate"
                  options={[
                    { value: '30', label: '30 fps' },
                    { value: '60', label: '60 fps' }
                  ]}
                  onChange={(e) => set(v.id, { frameRate: e.target.value === '60' ? 60 : 30 })}
                />
                <Select
                  value={v.audioInputId ?? ''}
                  aria-label={`${v.name} sound`}
                  title="Sound, played on this computer while it is up"
                  options={[{ value: '', label: 'No sound' }, ...audio.map((a) => ({ value: a.id, label: `Sound: ${a.name}` }))]}
                  onChange={(e) => set(v.id, { audioInputId: e.target.value || null })}
                />
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <Toggle checked={v.mirror} onChange={(mirror) => set(v.id, { mirror })} aria-label={`${v.name} mirror`} />
                  Mirror
                </label>
              </div>
            </div>
            <Button size="sm" onClick={() => onChange(video.filter((x) => x.id !== v.id))}>
              Remove
            </Button>
          </div>
        ))}
      </VideoInputs.Provider>
    </Card>
  )
}

const AudioCard: React.FC<{
  audio: AudioInput[]
  sound: Array<{ id: string; label: string }>
  onChange: (audio: AudioInput[]) => void
}> = ({ audio, sound, onChange }) => {
  const set = (id: string, change: Partial<AudioInput>): void => onChange(audio.map((a) => (a.id === id ? { ...a, ...change } : a)))
  const free = sound.find((d) => !audio.some((a) => a.device === d.label))
  return (
    <Card
      title="Audio inputs"
      actions={
        <Button
          size="sm"
          disabled={sound.length === 0}
          title={sound.length === 0 ? 'No sound input is plugged in' : undefined}
          onClick={() => onChange([...audio, { id: makeId(), name: `Audio input ${audio.length + 1}`, device: (free ?? sound[0])?.label ?? '' }])}
        >
          Add audio input
        </Button>
      }
    >
      {audio.length === 0 && <NoteRow>No audio inputs yet. A video input takes its sound from one</NoteRow>}
      {audio.map((a) => (
        <div key={a.id} data-audio-input-row={a.id} style={row}>
          <Input
            defaultValue={a.name}
            aria-label="Audio input name"
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== a.name && set(a.id, { name: e.target.value.trim() })}
            style={{ width: 170, height: 26 }}
          />
          <Select
            value={a.device}
            aria-label={`${a.name} device`}
            options={deviceOptions(sound, a.device, 'Choose…').filter((o) => o.value !== '')}
            onChange={(e) => set(a.id, { device: e.target.value })}
            style={{ flex: 1, maxWidth: 360 }}
          />
          <Button size="sm" onClick={() => onChange(audio.filter((x) => x.id !== a.id))}>
            Remove
          </Button>
        </div>
      ))}
    </Card>
  )
}
