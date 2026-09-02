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
import {
  ActionRow,
  NoteRow,
  PageBusy,
  PageHead,
  SelectRow,
  Stack,
  SwitchRow,
  TextRow,
  useSettings
} from '../SettingsScreen'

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
      const res = await window.autosermon['doc:openDialog']([], false)
      if (!res.canceled && res.paths[0]) await patchSettings({ recorder: { outputFolder: res.paths[0] } })
    } catch (err) {
      push('error', `Could not open the folder picker. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return <PageBusy />
  const r = settings.recorder

  const options = (kind: MediaDeviceKind, fallback: string): Array<{ value: string; label: string }> => [
    { value: 'default', label: fallback },
    ...devices
      .filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || `${kind} ${d.deviceId.slice(0, 6)}` }))
  ]

  const pick = (list: Array<{ value: string }>, id: string): string =>
    list.some((o) => o.value === id) ? id : 'default'

  const cameras = options('videoinput', 'Default camera')
  const mics = options('audioinput', 'Default system microphone')

  return (
    <>
      <PageHead
        id="recorder"
        actions={
          <Button onClick={() => void enumerate()} title="Read the device list again">
            Refresh devices
          </Button>
        }
      />
      <Stack>
        {needsPermission ? (
          <Card title="Devices">
            <NoteRow tone="warn">
              Device names are hidden until camera and microphone access is granted.
            </NoteRow>
            <ActionRow
              label="Allow capture devices"
              desc="Opens the camera and microphone once so their names can be listed."
              button="Allow access"
              title="Request camera and microphone access"
              onClick={() => void grant()}
            />
          </Card>
        ) : null}

        <Card title="Video">
          <SelectRow
            label="Camera"
            desc={`${cameras.length - 1} camera${cameras.length === 2 ? '' : 's'} found`}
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
            desc="Higher bitrates look better and use more disk."
            value={String(r.videoBitrate)}
            options={BITRATES}
            onChange={(v) => void patchSettings({ recorder: { videoBitrate: Number(v) } })}
          />
        </Card>

        <Card title="Audio">
          <SelectRow
            label="Microphone"
            desc="Microphone used for standalone audio recording"
            value={pick(mics, r.audioId)}
            options={mics}
            onChange={(audioId) => void patchSettings({ recorder: { audioId } })}
          />
          <SwitchRow
            label="Audio-only recording"
            desc="Shows the separate audio recorder on the Recorder screen."
            checked={r.audioOnlyEnabled}
            onChange={(audioOnlyEnabled) => void patchSettings({ recorder: { audioOnlyEnabled } })}
          />
        </Card>

        <Card title="Output">
          <TextRow
            label="Output folder"
            desc="Subfolders “video” and “audio” are created automatically"
            value={r.outputFolder}
            placeholder="Choose a folder"
            onCommit={(outputFolder) => void patchSettings({ recorder: { outputFolder } })}
            right={
              <Button disabled={busy} onClick={() => void chooseFolder()} title="Choose the recordings folder">
                Browse
              </Button>
            }
          />
          <SelectRow
            label="Naming pattern"
            value={r.naming}
            options={[
              { value: 'session-timestamp', label: 'Session + timestamp (worship_2026-01-17_10-30-00)' },
              { value: 'timestamp', label: 'Timestamp only (2026-01-17_10-30-00)' }
            ]}
            onChange={(naming) =>
              void patchSettings({ recorder: { naming: naming as 'session-timestamp' | 'timestamp' } })
            }
          />
          <SwitchRow
            label="Include current schedule session name in filename"
            desc="Uses the running schedule item, so files sort by what was happening."
            checked={r.includeSessionName}
            disabled={r.naming === 'timestamp'}
            onChange={(includeSessionName) => void patchSettings({ recorder: { includeSessionName } })}
          />
          <ActionRow
            label="Recordings folder"
            desc={
              recorder.diskTotal > 0
                ? `${bytes(recorder.diskFree)} free of ${bytes(recorder.diskTotal)}`
                : 'Opens the folder recordings are written to.'
            }
            button="Open folder"
            title="Open the recordings folder"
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
