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
import { recordingBaseName, type RecordingNaming } from '@shared/recording-name'
import {
  ActionRow,
  PageBusy,
  PageHead,
  SelectRow,
  Stack,
  SwitchRow,
  TextRow,
  useSettings
} from '../SettingsScreen'

/**
 * The file-name examples are the recorder's own naming function run on a
 * sample, so they cannot drift from the names it writes. They once read
 * "worship_2026-01-17_10-30-00" beside files called "Worship-2026-…".
 */
const EXAMPLE_SESSION = 'Worship'
const EXAMPLE_TIME = new Date(2026, 0, 17, 10, 30, 0)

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
  const [needsPermission, setNeedsPermission] = useState(false)
  const [busy, setBusy] = useState(false)

  const enumerate = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      setDevices(list)
      setNeedsPermission(list.length > 0 && list.every((d) => !d.label))
    } catch {
      setDevices([])
    }
  }, [])

  useEffect(() => {
    void enumerate()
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

  const grant = async (): Promise<void> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true })
      stream.getTracks().forEach((t) => t.stop())
      await enumerate()
    } catch (err) {
      push('error', `Access was not granted. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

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
      <PageHead
        id="recorder"
        actions={
          <Button onClick={() => void enumerate()}>
            Refresh devices
          </Button>
        }
      />
      <Stack>
        {needsPermission ? (
          <Card title="Devices">
            <ActionRow
              label="Allow capture devices"
              desc="Needed to show device names"
              button="Allow access"
              title="Request camera and microphone access"
              onClick={() => void grant()}
            />
          </Card>
        ) : null}

        <Card title="Video">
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
            value={r.outputFolder}
            placeholder="Choose a folder"
            onCommit={(outputFolder) => void patchSettings({ recorder: { outputFolder } })}
            right={
              <Button disabled={busy} onClick={() => void chooseFolder()}>
                Browse
              </Button>
            }
          />
          <SelectRow
            label="File name"
            desc="Session is the running schedule item"
            value={r.naming}
            options={[
              {
                value: 'session-timestamp',
                label: `Session and time (${recordingBaseName('session-timestamp', EXAMPLE_SESSION, EXAMPLE_TIME)})`
              },
              { value: 'timestamp', label: `Time only (${recordingBaseName('timestamp', '', EXAMPLE_TIME)})` }
            ]}
            onChange={(naming) => void patchSettings({ recorder: { naming: naming as RecordingNaming } })}
          />
          <ActionRow
            label="Recordings folder"
            desc={space ? `${bytes(space.free)} free of ${bytes(space.total)}` : undefined}
            button="Open folder"
            onClick={() => {
              void window.autosermon['recorder:openFolder']().catch(() =>
                push('error', 'The recordings folder is not available yet.')
              )
            }}
          />
        </Card>
      </Stack>
    </>
  )
}
