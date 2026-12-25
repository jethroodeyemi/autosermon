/**
 * General: which pages the app shows, setup and the tour, storage and updates.
 *
 * Turning a page off hides its tab in the header; a page that is off still
 * says so and leads back here, so nothing gets stranded.
 *
 * The version and paths come from the main process, and the update line is
 * the store's `update` — the same `update:status` the header's button reads —
 * so the two never disagree and the page shows an update found before it was
 * opened. Its id stays `version`: Help → About and the update notice open it.
 *
 * Every platform gets the same actions here: Download when an update is on
 * offer (a Mac that cannot install its own gets the disk image in the
 * browser), Install and restart once it is down, and What's new throughout.
 * Windows and Linux used to get no button at all, which left the header as
 * the only way in.
 *
 * Changing the channel takes effect at once: the main process points the
 * updater at the new channel and checks it.
 */
import { APP_LANGUAGES, appLanguage, appLocale, languageFor, tr, trn, trx } from '@shared/i18n'
import React, { useEffect, useMemo, useState } from 'react'
import type { ApiSchema } from '@shared/ipc'
import type { Settings, UpdateStatus } from '@shared/types'
import { APP_STORE } from '@/lib/appStore'
import { useStore } from '@/store'
import { CleanUpMediaDialog } from '@/components/media/CleanUpMedia'
import { bytes } from '@/components/media/shared'
import { Button, Card, Spinner, useToast } from '@/components/ui'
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
  installing: 'ok',
  error: 'bad'
}

const STATE_LABEL: Record<UpdateStatus['state'], string> = {
  idle: tr('Up to date'),
  checking: tr('Checking'),
  available: tr('Update available'),
  downloading: tr('Downloading'),
  ready: tr('Ready to install'),
  installing: tr('Restarting…'),
  error: tr('Check failed')
}

const PLATFORM_NAME: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

/** The pages that can be turned off, by the name on their tab. */
const PAGES: Array<{ id: keyof Settings['features']; label: string }> = [
  { id: 'slides', label: tr('Presentation') },
  { id: 'bible', label: tr('Bible') },
  { id: 'timer', label: tr('Schedule') },
  { id: 'live', label: trx('page', 'Live') }
]

/** The one action an update status offers, the same on every platform. */
const updateAction = (status: UpdateStatus): 'download' | 'install' | 'retry' | null =>
  status.state === 'available' ? 'download' : status.state === 'ready' ? 'install' : status.state === 'error' ? 'retry' : null

export const GeneralPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const status = useStore((s) => s.update)
  const { push } = useToast()

  const [info, setInfo] = useState<AppInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const media = useStore((s) => s.media)
  const mediaSize = useMemo(() => media.reduce((sum, a) => sum + a.size, 0), [media])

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

  if (!settings) return <PageBusy />

  const check = async (): Promise<void> => {
    setChecked(true)
    useStore.setState({ update: { state: 'checking' } })
    try {
      await window.autosermon['app:checkUpdates']()
    } catch (err) {
      useStore.setState({ update: { state: 'error', message: err instanceof Error ? err.message : String(err) } })
    }
  }

  /** Downloads in the background; a Mac that cannot install its own opens the download instead. */
  const download = async (): Promise<void> => {
    try {
      await window.autosermon['app:downloadUpdate']()
    } catch (err) {
      push('error', tr('Could not download the update. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  const install = async (): Promise<void> => {
    try {
      await window.autosermon['app:installUpdate']()
    } catch (err) {
      push('error', tr('Could not install the update. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  const language = settings.appLanguage === 'system' ? languageFor(navigator.languages) : settings.appLanguage

  const userData = info?.paths.userData ?? info?.paths.logs ?? null
  const state = status.state
  const action = updateAction(status)
  // Only worth a row once there is something to report.
  const showStatus = checked || state !== 'idle' || Boolean(status.message)
  const hasRelease = state === 'available' || state === 'downloading' || state === 'ready' || state === 'installing'

  return (
    <>
      <PageHead id="version" />
      <Stack>
        <Card title={tr('Language')}>
          <SelectRow
            label={tr('Language')}
            value={settings.appLanguage}
            options={[{ value: 'system', label: tr('System default') }, ...APP_LANGUAGES]}
            onChange={(code) => void patchSettings({ appLanguage: code })}
          />
          {language !== appLanguage() ? (
            <ActionRow label={tr('Restart to change the language')} button={trx('app', 'Restart')} onClick={() => void window.autosermon['app:relaunch']()} />
          ) : null}
        </Card>

        <Card title={tr('Pages')}>
          {PAGES.map(({ id, label }) => (
            <SwitchRow
              key={id}
              label={label}
              checked={settings.features[id]}
              onChange={(on) => void patchSettings({ features: { [id]: on } })}
            />
          ))}
        </Card>

        {/*
          There is no Diagnostics card because there is no diagnostics.
          This offered "Send crash and error analytics" and "Send anonymous
          usage analytics" as switches. Both wrote a setting that nothing in
          the main process has ever read: no crash report and no usage ping is
          sent, on or off. A switch that claims to govern what leaves a
          church's computer, and governs nothing, is worse than no switch —
          it tells the operator data is going out when none is. The one
          thing that does go out, the daily anonymous check-in, has a real
          switch beside the id it sends, in Settings › Account.
        */}

        <Card title={tr('Getting started')}>
          <ActionRow label={tr('Setup')} button={trx('verb', 'Open')} onClick={() => setOverlay({ onboardingOpen: true })} />
          <ActionRow label={tr('Tour')} button={tr('Start')} onClick={() => setOverlay({ tourOpen: true })} />
        </Card>

        <Card title={tr('Storage')}>
          <ActionRow
            label={tr('Clean up media')}
            desc={trn(media.length, '{n} file, {size}', '{n} files, {size}', { n: media.length.toLocaleString(appLocale()), size: bytes(mediaSize) })}
            button={tr('Find unused media')}
            onClick={() => setCleaning(true)}
          />
          {userData ? (
            <ActionRow
              label={tr('App data folder')}
              desc={userData}
              button={tr('Open folder')}
              onClick={() => {
                void window.autosermon['app:openPath'](userData).catch(() =>
                  push('error', tr('Could not open the folder.'))
                )
              }}
            />
          ) : null}
        </Card>

        <Card title={tr('Version')}>
          <InfoRow
            label={`AutoSermon ${info?.version ?? __APP_VERSION__}`}
            value={
              info
                ? `${PLATFORM_NAME[info.platform] ?? info.platform} · ${info.arch}${info.store ? ` · ${APP_STORE ? 'App Store' : 'Microsoft Store'}` : ''}`
                : infoError
                  ? tr('Unavailable')
                  : tr('Reading…')
            }
            right={
              <Button disabled={state === 'checking'} onClick={() => void check()}>
                {state === 'checking' ? <Spinner /> : null}
                {tr('Check for updates')}
              </Button>
            }
          />
          {infoError ? <NoteRow tone="warn">{tr('Could not read the app information. {reason}', { reason: infoError })}</NoteRow> : null}
          {showStatus ? (
            <StatusRow
              label={tr('Update status')}
              desc={
                status.message ??
                (state === 'downloading' && typeof status.percent === 'number'
                  ? tr('{percent}% downloaded', { percent: Math.round(status.percent) })
                  : status.version
                    ? tr('Version {version}', { version: status.version })
                    : tr('You have the latest version'))
              }
              status={STATE_LABEL[state]}
              tone={TONE[state]}
              busy={state === 'checking' || state === 'downloading' || state === 'installing'}
              button={
                action === 'download'
                  ? tr('Download')
                  : action === 'install'
                    ? tr('Install and restart')
                    : action === 'retry'
                      ? tr('Try again')
                      : undefined
              }
              onClick={() =>
                void (action === 'download' ? download() : action === 'install' ? install() : check())
              }
            />
          ) : null}
          {hasRelease ? (
            <ActionRow
              label={tr("What's new")}
              desc={status.version ? `AutoSermon ${status.version}` : undefined}
              button={tr('Release notes')}
              onClick={() => setOverlay({ updateOpen: true })}
            />
          ) : null}
          {state === 'ready' ? (
            <NoteRow tone="warn">{tr('Installing restarts AutoSermon')}</NoteRow>
          ) : null}
        </Card>
      </Stack>
      <CleanUpMediaDialog open={cleaning} onClose={() => setCleaning(false)} />
    </>
  )
}
