/**
 * Version.
 *
 * The version and paths come from the main process, and the update line is
 * driven by the real `update:status` pushes rather than a timer.
 */
import React, { useEffect, useState } from 'react'
import type { ApiSchema } from '@shared/ipc'
import type { UpdateStatus } from '@shared/types'
import { useStore } from '@/store'
import { Card, useToast } from '@/components/ui'
import {
  ActionRow,
  InfoRow,
  NoteRow,
  PageBusy,
  PageHead,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  useSettings,
  type StatusTone
} from '../SettingsScreen'

type AppInfo = Awaited<ReturnType<ApiSchema['app:info']>>

const TONE: Record<UpdateStatus['state'], StatusTone> = {
  idle: 'idle',
  checking: 'idle',
  available: 'warn',
  downloading: 'warn',
  ready: 'ok',
  error: 'bad'
}

const STATE_LABEL: Record<UpdateStatus['state'], string> = {
  idle: 'Up to date',
  checking: 'Checking',
  available: 'Update available',
  downloading: 'Downloading',
  ready: 'Ready to install',
  error: 'Check failed'
}

export const VersionPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const { push } = useToast()

  const [info, setInfo] = useState<AppInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let alive = true
    void window.autosermon['app:info']()
      .then((res) => {
        if (alive) setInfo(res)
      })
      .catch((err: unknown) => {
        if (alive) setInfoError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      alive = false
    }
  }, [])

  // The store ignores update pushes, so this page listens for them itself.
  useEffect(
    () =>
      window.autosermon.on((event) => {
        if (event.type === 'update:status') {
          setStatus(event.status)
          if (event.status.state !== 'checking') setChecking(false)
        }
      }),
    []
  )

  if (!settings) return <PageBusy />

  const check = async (): Promise<void> => {
    setChecking(true)
    setStatus({ state: 'checking' })
    try {
      await window.autosermon['app:checkUpdates']()
    } catch (err) {
      setStatus({ state: 'error', message: err instanceof Error ? err.message : String(err) })
      setChecking(false)
    }
  }

  const install = async (): Promise<void> => {
    try {
      await window.autosermon['app:installUpdate']()
    } catch (err) {
      push('error', `Could not install the update. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const userData = info?.paths.userData ?? info?.paths.logs ?? null
  const state = status?.state ?? 'idle'

  return (
    <>
      <PageHead id="version" />
      <Stack>
        <Card title="Version">
          <InfoRow label="Current version" value={info?.version ?? __APP_VERSION__} />
          <InfoRow
            label="Platform"
            value={
              info
                ? `${info.platform} · ${info.arch}${info.store ? ' · Microsoft Store' : ''}`
                : infoError
                  ? 'Unavailable'
                  : 'Reading…'
            }
          />
          <SelectRow
            label="Public update channel"
            desc="Beta and Nightly get fixes earlier and break more often."
            value={settings.version_channel}
            options={[
              { value: 'main', label: 'Main' },
              { value: 'beta', label: 'Beta' },
              { value: 'nightly', label: 'Nightly' }
            ]}
            onChange={(channel) =>
              void patchSettings({ version_channel: channel as 'main' | 'beta' | 'nightly' })
            }
          />
          {infoError ? <NoteRow tone="warn">Could not read the app information. {infoError}</NoteRow> : null}
          {userData ? (
            <ActionRow
              label="App data folder"
              desc={userData}
              button="Open folder"
              title="Open the folder holding your library and settings"
              onClick={() => {
                void window.autosermon['app:openPath'](userData).catch(() =>
                  push('error', 'Could not open the folder.')
                )
              }}
            />
          ) : null}
        </Card>

        {/*
          There is no Diagnostics card because there is no diagnostics.
          This offered "Send crash and error analytics" and "Send anonymous
          usage analytics" as switches. Both wrote a setting that nothing in
          the main process has ever read: no crash report and no usage ping is
          sent, on or off. A switch that claims to govern what leaves a
          church's computer, and governs nothing, is worse than no switch —
          it tells the operator data is going out when none is. If telemetry
          is ever added, the switches come back with it, defaulting to off.
        */}

        <Card title="Welcome tutorial">
          <ActionRow
            label="Run setup again"
            desc="Account, translation, audience display, permissions and theme."
            button="Open setup"
            title="Reopen first-run setup"
            onClick={() => setOverlay({ onboardingOpen: true })}
          />
          <ActionRow
            label="Interactive tour"
            desc="Points at each part of the interface in turn."
            button="Start tour"
            title="Replay the interactive tour"
            onClick={() => setOverlay({ tourOpen: true })}
          />
        </Card>

        <Card title="Updates">
          <ActionRow
            label="Check for updates"
            desc={`Installing an update may restart the app. Effective channel: ${settings.version_channel}`}
            button="Check now"
            busy={checking}
            title="Check for a newer build"
            onClick={() => void check()}
          />
          {status ? (
            <StatusRow
              label="Update status"
              desc={
                status.message ??
                (status.state === 'downloading' && typeof status.percent === 'number'
                  ? `${Math.round(status.percent)}% downloaded`
                  : status.version
                    ? `Version ${status.version}`
                    : 'No newer build was offered.')
              }
              status={STATE_LABEL[state]}
              tone={TONE[state]}
              busy={status.state === 'checking' || status.state === 'downloading'}
              button={
                status.download && status.state === 'available'
                  ? 'Download'
                  : status.state === 'ready'
                    ? 'Install and restart'
                    : undefined
              }
              onClick={() => void install()}
              title={status.download ? 'Download the new version from autosermon.app' : 'Install the downloaded update'}
            />
          ) : (
            <NoteRow>Updates are checked when you ask, and on the channel selected above.</NoteRow>
          )}
          {state === 'ready' ? (
            <NoteRow tone="warn">
              The update is downloaded. Installing restarts AutoSermon, so finish the service first.
            </NoteRow>
          ) : null}
        </Card>
      </Stack>
    </>
  )
}
