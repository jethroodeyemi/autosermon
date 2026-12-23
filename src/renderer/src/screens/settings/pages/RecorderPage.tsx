/**
 * Recorder.
 *
 * Device pickers come from the browser device list (the renderer is what
 * actually opens the capture), the folder picker is the real file dialog, and
 * the bitrate is what MediaRecorder is handed.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useStore } from '@/store'
import { Button, Card, useToast } from '@/components/ui'
import { bytes } from '@/lib/format'
import { AccessRow } from '../AccessRow'
import { PageBusy, PageHead, SelectRow, Stack, SwitchRow, TextRow, useSettings } from '../SettingsScreen'

const BITRATES = [
  { value: '2000000', label: '2 Mbps — small files' },
  { value: '4000000', label: '4 Mbps' },
  { value: '6000000', label: '6 Mbps — recommended' },
  { value: '8000000', label: '8 Mbps' },
  { value: '12000000', label: '12 Mbps' },
  { value: '20000000', label: '20 Mbps — archival' }
]

export const RecorderPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const recorder = useStore((s) => s.recorder)
  const { push } = useToast()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [busy, setBusy] = useState(false)

  const enumerate = useCallback(async () => {
    try {
      setDevices(await navigator.mediaDevices.enumerateDevices())
    } catch {
      setDevices([])
    }
  }, [])

  // Read again as one is plugged in or taken out.
  useEffect(() => {
    void enumerate()
    const changed = (): void => void enumerate()
    navigator.mediaDevices.addEventListener('devicechange', changed)
    return () => navigator.mediaDevices.removeEventListener('devicechange', changed)
  }, [enumerate])

  /*
   * The disk the recordings go to. The store only hears the free space while a
   * take is running, so the page asks for it — and again when the folder
   * changes, because that is a different disk.
   */
  const folderNow = useStore((s) => s.settings?.recorder.outputFolder)
  const [disk, setDisk] = useState<{ free: number; total: number } | null>(null)
  useEffect(() => {
    let current = true
    window.autosermon['recorder:status']()
      .then((s) => {
        // Why a take ended is given once, to whoever asks first: said here rather than lost.
        if (s.notice) push('warn', s.notice)
        if (current) setDisk({ free: s.diskFree, total: s.diskTotal })
      })
      .catch(() => current && setDisk(null))
    return () => {
      current = false
    }
  }, [folderNow, push])

  const chooseFolder = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:openDialog']([], { directory: true })
      if (!res.canceled && res.paths[0]) await patchSettings({ recorder: { outputFolder: res.paths[0] } })
    } catch (err) {
      push('error', `Could not open the folder picker. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return <PageBusy />
  const r = settings.recorder
  // Live while a take runs; otherwise what the page last asked for.
  const taking = recorder.video.state !== 'idle' || recorder.audio.state !== 'idle'
  const live = taking && recorder.diskTotal > 0 ? { free: recorder.diskFree, total: recorder.diskTotal } : null
  const space = live ?? (disk && disk.total > 0 ? disk : null)

  const options = (kind: MediaDeviceKind, fallback: string): Array<{ value: string; label: string }> => [
    { value: 'default', label: fallback },
    ...devices
      .filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${d.deviceId.slice(0, 6)}` }))
  ]

  const pick = (list: Array<{ value: string }>, id: string): string =>
    list.some((o) => o.value === id) ? id : 'default'

  const cameras = options('videoinput', 'Default camera')
  const mics = options('audioinput', 'Default microphone')

  return (
    <>
      <PageHead id="recorder" />
      <Stack>
        <Card title="Video">
          <AccessRow kind="camera" onGranted={() => void enumerate()} />
          <SelectRow
            label="Camera"
            desc={cameras.length === 1 ? 'No cameras found' : undefined}
            value={pick(cameras, r.cameraId)}
            options={cameras}
            onChange={(cameraId) => void patchSettings({ recorder: { cameraId } })}
          />
          <SelectRow
            label="Video audio source"
            desc="Microphone mixed into the video file"
            value={pick(mics, r.videoAudioId)}
            options={mics}
            onChange={(videoAudioId) => void patchSettings({ recorder: { videoAudioId } })}
          />
          <SelectRow
            label="Video bitrate"
            value={String(r.videoBitrate)}
            options={BITRATES}
            onChange={(v) => void patchSettings({ recorder: { videoBitrate: Number(v) } })}
          />
        </Card>

        <Card title="Audio">
          <AccessRow kind="microphone" onGranted={() => void enumerate()} />
          <SelectRow
            label="Microphone"
            desc="Used for audio-only recordings"
            value={pick(mics, r.audioId)}
            options={mics}
            onChange={(audioId) => void patchSettings({ recorder: { audioId } })}
          />
          <SwitchRow
            label="Audio-only recording"
            desc="Adds an audio recorder to the Recorder screen"
            checked={r.audioOnlyEnabled}
            onChange={(audioOnlyEnabled) => void patchSettings({ recorder: { audioOnlyEnabled } })}
          />
        </Card>

        <Card title="Output">
          <TextRow
            label="Output folder"
            desc={space ? `${bytes(space.free)} free of ${bytes(space.total)}` : undefined}
            value={r.outputFolder}
            placeholder="Choose a folder"
            onCommit={(outputFolder) => void patchSettings({ recorder: { outputFolder } })}
            right={
              <>
                <Button disabled={busy} onClick={() => void chooseFolder()}>
                  Browse
                </Button>
                <Button
                  onClick={() => {
                    void window.autosermon['recorder:openFolder']().catch(() =>
                      push('error', 'The recordings folder is not available yet.')
                    )
                  }}
                >
                  Open folder
                </Button>
              </>
            }
          />
        </Card>
      </Stack>
    </>
  )
}
