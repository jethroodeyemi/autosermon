/**
 * Permissions.
 *
 * Reads the real operating-system permission state and the real device counts;
 * nothing here is simulated. Requesting is only meaningful for the microphone
 * and camera, so the network row offers a re-check instead.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { PermissionState } from '@shared/ipc'
import { Button, Card } from '@/components/ui'
import { NoteRow, PageHead, Stack, StatusRow, type StatusTone } from '../SettingsScreen'

type Kind = 'microphone' | 'camera' | 'network'

const TONE: Record<string, StatusTone> = {
  granted: 'ok',
  denied: 'bad',
  restricted: 'warn',
  unknown: 'idle'
}

const LABEL: Record<string, string> = {
  granted: 'Granted',
  denied: 'Denied',
  restricted: 'Restricted',
  unknown: 'Unknown'
}

interface Counts {
  audio: number
  video: number
}

export const PermissionsPage: React.FC = () => {
  const [perms, setPerms] = useState<PermissionState | null>(null)
  const [counts, setCounts] = useState<Counts>({ audio: 0, video: 0 })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Kind | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const state = await window.autosermon['system:permissions']()
      setPerms(state)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      setCounts({
        audio: devices.filter((d) => d.kind === 'audioinput').length,
        video: devices.filter((d) => d.kind === 'videoinput').length
      })
    } catch {
      setCounts({ audio: 0, video: 0 })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const request = async (what: 'microphone' | 'camera'): Promise<void> => {
    setBusy(what)
    try {
      // The OS prompt only appears once a capture is actually attempted, so ask
      // the main process first and then open a short-lived stream.
      const next = await window.autosermon['system:requestPermission'](what)
      setPerms(next)
      if (next[what] !== 'granted') {
        const stream = await navigator.mediaDevices.getUserMedia(
          what === 'microphone' ? { audio: true } : { video: true }
        )
        stream.getTracks().forEach((t) => t.stop())
      }
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      await refresh()
    } finally {
      setBusy(null)
    }
  }

  const state = (k: Kind): string => perms?.[k] ?? 'unknown'

  const deviceDesc = (n: number, singular: string): string =>
    n === 0 ? `No ${singular} visible yet` : `${n} ${singular}${n === 1 ? '' : 's'} visible`

  return (
    <>
      <PageHead
        id="permissions"
        actions={
          <Button onClick={() => void refresh()} disabled={loading} title="Read the permission state again">
            Re-check
          </Button>
        }
      />
      <Stack>
        <Card title="App permissions">
          {error ? (
            <NoteRow tone="warn" right={<Button size="sm" onClick={() => void refresh()}>Retry</Button>}>
              Could not read the permission state. {error}
            </NoteRow>
          ) : null}
          <StatusRow
            label="Microphone"
            desc={
              state('microphone') === 'denied'
                ? 'Denied. Grant microphone access in your operating system privacy settings, then re-check.'
                : deviceDesc(counts.audio, 'input device')
            }
            status={LABEL[state('microphone')] ?? 'Unknown'}
            tone={TONE[state('microphone')] ?? 'idle'}
            button="Request"
            busy={busy === 'microphone' || loading}
            onClick={() => void request('microphone')}
            title="Ask for microphone access"
          />
          <StatusRow
            label="Camera"
            desc={
              state('camera') === 'denied'
                ? 'Denied. Grant camera access in your operating system privacy settings, then re-check.'
                : deviceDesc(counts.video, 'camera')
            }
            status={LABEL[state('camera')] ?? 'Unknown'}
            tone={TONE[state('camera')] ?? 'idle'}
            button="Request"
            busy={busy === 'camera' || loading}
            onClick={() => void request('camera')}
            title="Ask for camera access"
          />
          <StatusRow
            label="Network"
            desc="The app can use network connections"
            status={LABEL[state('network')] ?? 'Unknown'}
            tone={TONE[state('network')] ?? 'idle'}
            button="Check"
            busy={loading}
            onClick={() => void refresh()}
            title="Check network access again"
          />
          <NoteRow>
            AutoSermon only uses the microphone while transcription is running and the camera while the recorder is
            armed. Nothing is captured in the background.
          </NoteRow>
        </Card>
      </Stack>
    </>
  )
}
