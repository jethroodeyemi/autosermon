/**
 * A Live screen (Settings → Outputs → Type): the switcher's picture by itself,
 * on a monitor, a projector or a capture card.
 *
 * With this computer as the switcher it is drawn here from the same numbers
 * as what is recorded and streamed (live/Composite), so a cut reaches it as
 * soon. With an ATEM it is what a capture device brings back from it: its
 * program, or its multiview.
 */
import React, { useEffect, useMemo, useState } from 'react'
import type { Output, ProgramState, StreamSettings, StreamState, Theme } from '@shared/types'
import { RESOLUTIONS } from '@shared/stream'
import { SilentMedia } from '@/components/slide/MediaFrame'
import { cameraFeeds, type Feed, type WantedFeed } from '@/stream/feeds'
import { useFeeds } from '@/stream/useFeeds'
import { Composite, LivePicturesContext, Source, type LivePictures } from './Composite'
import { DeviceVideo, Windows } from './Windows'

/** The settings and the switcher as they are, and as they change. */
const useSwitcher = (): { settings: StreamSettings | null; state: StreamState | null } => {
  const [settings, setSettings] = useState<StreamSettings | null>(null)
  const [state, setState] = useState<StreamState | null>(null)
  useEffect(() => {
    // What is pushed while the first answers are on the way is newer than they are.
    let [settled, stated] = [false, false]
    const off = window.autosermon.on((e) => {
      if (e.type === 'settings:changed') {
        settled = true
        setSettings(e.settings.stream)
      } else if (e.type === 'stream:state') {
        stated = true
        setState(e.state)
      }
    })
    void window.autosermon['settings:get']().then((s) => settled || setSettings(s.stream))
    void window.autosermon['stream:state']().then((s) => stated || setState(s))
    return off
  }, [])
  return { settings, state }
}

/** The devices its picture needs: every camera for what can take any of them, the one it shows for a camera. */
const wantedFor = (source: string, s: StreamSettings, inputs: LivePictures['inputs'], fps: number): WantedFeed[] => {
  if (s.switcher === 'atem') {
    const { multiviewDevice, multiviewDeviceIndex = 0, programDevice, programDeviceIndex = 0 } = s.atem
    const size = { ...RESOLUTIONS['1080p'], fps }
    if (source === 'multiview' && multiviewDevice) return [{ key: 'atem', label: multiviewDevice, index: multiviewDeviceIndex, size }]
    return programDevice ? [{ key: 'atem', label: programDevice, index: programDeviceIndex, size }] : []
  }
  const cameras = cameraFeeds(inputs, fps)
  if (source.startsWith('cam:')) return cameras.filter((c) => c.key === source)
  return ['program', 'preview', 'multiview', 'clean', 'super'].includes(source) ? cameras : []
}

const NO_INPUTS: LivePictures['inputs'] = []

export const LiveOutput: React.FC<{
  output: Output
  program: ProgramState
  themes: Theme[]
  timer: LivePictures['timer']
  resolveAsset: LivePictures['resolveAsset']
  width: number
  height: number
}> = ({ output, program, themes, timer, resolveAsset, width, height }) => {
  const { settings, state } = useSwitcher()
  const source = output.liveSource ?? 'program'
  const inputs = program.videoInputs ?? NO_INPUTS
  const fps = state?.run?.fps ?? settings?.fps ?? 30
  const feeds: ReadonlyMap<string, Feed> = useFeeds(settings ? wantedFor(source, settings, inputs, fps) : null)
  const { seconds, active, label } = timer
  const pictures = useMemo(
    (): LivePictures => ({ feeds, inputs, program, themes, timer: { seconds, active, label }, resolveAsset }),
    [feeds, inputs, program, themes, seconds, active, label, resolveAsset]
  )
  if (!settings || !state) return null
  // The switcher's picture is 16:9: whole in the middle of a screen of another shape.
  const box = { width: Math.min(width, (height * 16) / 9), height: Math.min(height, (width * 9) / 16) }
  const view = state.switcher
  const device = feeds.get('atem')?.stream
  const picture = (): React.ReactNode => {
    if (view.kind === 'atem') return device ? <DeviceVideo stream={device} /> : null
    if (source === 'multiview') return <Windows view={view} />
    if (source === 'preview') return <Composite view={view} of="preview" keep="cameras" {...box} />
    if (source === 'program' || source === 'clean') return <Composite view={view} of={source} keep="all" {...box} />
    return (
      <SilentMedia.Provider value>
        <Source view={view} source={source} {...box} />
      </SilentMedia.Provider>
    )
  }
  return (
    <LivePicturesContext.Provider value={pictures}>
      <div data-live-output={source} style={{ position: 'relative', ...box, background: '#000', overflow: 'hidden', isolation: 'isolate' }}>
        {picture()}
      </div>
    </LivePicturesContext.Provider>
  )
}
