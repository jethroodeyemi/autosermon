/**
 * Integrations.
 *
 * Each switch is real and persisted; the status line under it says exactly what
 * the integration is doing right now rather than implying a connection that is
 * not there.
 */
import React, { useEffect, useState } from 'react'
import { useEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Button, Card, Row, useToast } from '@/components/ui'
import { NoteRow, PageBusy, PageHead, Stack, StatusRow, SwitchRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

/**
 * ProPresenter's watch folder is a per-machine path and the settings contract
 * has no field for it, so it lives in this computer's local storage and the UI
 * says so.
 */
const FOLDER_KEY = 'autosermon.integrations.proPresenterFolder'

const readFolder = (): string => {
  try {
    return window.localStorage.getItem(FOLDER_KEY) ?? ''
  } catch {
    return ''
  }
}

export const IntegrationsPage: React.FC = () => {
  const proGate = useEntitlement('proPresenter')
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const server = useStore((s) => s.server)
  const refreshServer = useStore((s) => s.refreshServer)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { push } = useToast()
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => setFolder(readFolder()), [])

  if (!settings) return <PageBusy />
  const integrations = settings.integrations

  const chooseFolder = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:openDialog']([], false)
      if (!res.canceled && res.paths[0]) {
        setFolder(res.paths[0])
        try {
          window.localStorage.setItem(FOLDER_KEY, res.paths[0])
        } catch {
          push('warn', 'The folder could not be remembered on this computer.')
        }
      }
    } catch (err) {
      push('error', `Could not open the folder picker. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const startServer = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['server:start']()
      await refreshServer()
      push('success', 'Local server started.')
    } catch (err) {
      push('error', `Could not start the server. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead id="integrations" />
      <Stack>
        <Card title="Services">
          <SwitchRow
            label="Live Testimonies"
            desc="Display and manage live testimonies from the congregation"
            checked={integrations.testimonies}
            onChange={(testimonies) => void patchSettings({ integrations: { testimonies } })}
          />
          {integrations.testimonies ? (
            <StatusRow
              label="Testimony intake"
              desc={
                server.running
                  ? `Reachable through the local server on port ${server.port}.`
                  : 'The local server is stopped, so nobody can submit a testimony.'
              }
              status={server.running ? 'Ready' : 'Server stopped'}
              tone={server.running ? 'ok' : 'warn'}
              busy={busy}
              button={server.running ? 'Network settings' : 'Start server'}
              onClick={() => (server.running ? setSettingsPage('network') : void startServer())}
              title={server.running ? 'Open network settings' : 'Start the local server'}
            />
          ) : null}

          {!proGate.allowed && <LockNote gate={proGate} />}
          <SwitchRow
            label="ProPresenter"
            desc="Text file output and slide triggers for Live Slides and Live Testimonies"
            checked={integrations.proPresenter}
            disabled={!proGate.allowed}
            title={proGate.allowed ? undefined : proGate.message}
            onChange={(proPresenter) => void patchSettings({ integrations: { proPresenter } })}
          />
          {integrations.proPresenter ? (
            <>
              <Row
                label="Output folder"
                desc={
                  folder
                    ? 'ProPresenter watches this folder for the text files AutoSermon writes. Saved on this computer.'
                    : 'Choose the folder ProPresenter watches. Saved on this computer.'
                }
              >
                <span className={c.controls}>
                  <span className={c.value} title={folder || 'No folder chosen'}>
                    {folder ? folder.replace(/^.*[\\/]/, '') || folder : 'Not set'}
                  </span>
                  <Button disabled={busy} onClick={() => void chooseFolder()} title="Choose the output folder">
                    Browse
                  </Button>
                  {folder ? (
                    <Button
                      variant="subtle"
                      onClick={() => void window.autosermon['app:openPath'](folder)}
                      title="Open the folder"
                    >
                      Open
                    </Button>
                  ) : null}
                </span>
              </Row>
              {!folder ? (
                <NoteRow tone="warn">
                  Nothing is written until an output folder is set, because AutoSermon does not guess where your
                  ProPresenter watch folder lives.
                </NoteRow>
              ) : null}
            </>
          ) : null}

          <SwitchRow
            label="LiveVerses"
            desc="Push the verse currently on the program output to a LiveVerses receiver."
            checked={integrations.liveVerses}
            onChange={(liveVerses) => void patchSettings({ integrations: { liveVerses } })}
          />
          {integrations.liveVerses ? (
            <StatusRow
              label="LiveVerses feed"
              desc={
                server.running
                  ? 'Verses are published on the local server alongside the web display.'
                  : 'Start the local server for receivers to connect.'
              }
              status={server.running ? 'Publishing' : 'Server stopped'}
              tone={server.running ? 'ok' : 'warn'}
              busy={busy}
              button={server.running ? undefined : 'Start server'}
              onClick={() => void startServer()}
              title="Start the local server"
            />
          ) : null}

        </Card>
      </Stack>
    </>
  )
}
