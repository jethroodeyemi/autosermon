/**
 * Integrations.
 *
 * Two directions, one per tab. Services is what AutoSermon sends out — each
 * switch is real and persisted, and the status line under it says exactly what
 * the integration is doing right now rather than implying a connection that is
 * not there. ProPresenter import is a whole workspace coming the other way.
 */
import React, { useEffect, useState } from 'react'
import type { ProPresenterScan, ProPresenterSelection } from '@shared/ipc'
import { useEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Button, Card, Empty, Row, Spinner, Toggle, useToast } from '@/components/ui'
import {
  InfoRow,
  NoteRow,
  PageBusy,
  PageHead,
  PageTabs,
  Stack,
  StatusRow,
  SwitchRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'
import {
  mediaLine,
  nothingChosen,
  outcomeHeadline,
  outcomeLines,
  outcomeWarnings,
  progressCount,
  progressLabel,
  progressPercent,
  selectionSummary,
  selectionTotals,
  workspaceGuess
} from '@/lib/propresenter'
import c from '../settings.module.css'

const TABS = ['Services', 'ProPresenter import']

export const IntegrationsPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="integrations" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'ProPresenter import' ? <ImportTab /> : <ServicesTab />}
    </>
  )
}

/* --------------------------------------------------------- services */

const ServicesTab: React.FC = () => {
  const proGate = useEntitlement('proPresenter')
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const server = useStore((s) => s.server)
  const refreshServer = useStore((s) => s.refreshServer)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { push } = useToast()
  const [busy, setBusy] = useState(false)

  if (!settings) return <PageBusy />
  const integrations = settings.integrations
  /*
   * In settings, not in this computer's local storage.
   *
   * The main process is what writes the files ProPresenter watches, and it
   * cannot read the renderer's storage — so the folder was chosen, shown back,
   * and never reached the code that needed it. Nothing was ever written.
   */
  const folder = integrations.proPresenterFolder

  const chooseFolder = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:openDialog']([], false)
      if (!res.canceled && res.paths[0]) {
        await patchSettings({ integrations: { proPresenterFolder: res.paths[0] } })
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
      const started = await window.autosermon['server:start']()
      await refreshServer()
      // The main handler returns the real state rather than throwing, so a
      // refused port arrives here as `running: false`.
      if (!started.running) {
        push('error', 'The local server could not start. Check the port in Settings → Network.')
        return
      }
      push('success', 'Local server started.')
    } catch (err) {
      push('error', `Could not start the server. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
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
                  ? 'ProPresenter watches this folder for the text files AutoSermon writes.'
                  : 'Choose the folder ProPresenter watches.'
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
  )
}

/* ------------------------------------------------ ProPresenter import */

/*
 * The workspace folder, remembered on this computer.
 *
 * Local storage rather than settings — unlike the output folder above, the
 * path is an argument to `propresenter:scan` and `propresenter:sync`, so the
 * main process is handed it on every call and never has to look it up.
 */
const WORKSPACE_KEY = 'autosermon.propresenter.workspace'

const toggled = (list: string[], name: string): string[] =>
  list.includes(name) ? list.filter((n) => n !== name) : [...list, name]

/** Card header control: how many of a group are ticked, and the two shortcuts. */
const AllNone: React.FC<{ chosen: number; total: number; onAll: () => void; onNone: () => void }> = ({
  chosen,
  total,
  onAll,
  onNone
}) => (
  <span className={c.controls}>
    <span className={c.pillCount}>
      {chosen} of {total}
    </span>
    <Button size="sm" variant="subtle" disabled={chosen === total} onClick={onAll} title="Choose every one">
      All
    </Button>
    <Button size="sm" variant="subtle" disabled={chosen === 0} onClick={onNone} title="Choose none">
      None
    </Button>
  </span>
)

const ImportTab: React.FC = () => {
  const run = useStore((s) => s.proPresenter)
  const runSync = useStore((s) => s.runProPresenterSync)
  const cancelSync = useStore((s) => s.cancelProPresenterSync)
  const { push } = useToast()

  const [scan, setScan] = useState<ProPresenterScan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [libraries, setLibraries] = useState<string[]>([])
  const [mediaFolders, setMediaFolders] = useState<string[]>([])
  const [playlists, setPlaylists] = useState(true)

  const adopt = (next: ProPresenterScan): void => {
    setScan(next)
    if (!next.ok) return
    window.localStorage.setItem(WORKSPACE_KEY, next.path)
    setLibraries(next.libraries.filter((l) => l.presentations > 0).map((l) => l.name))
    /*
     * Media starts unticked. The church's is 3,488 importable files and
     * 19,286,315,543 bytes, and a default that copies 18 GiB because nobody
     * read the header is not a default.
     */
    setMediaFolders([])
    setPlaylists(next.playlists.length > 0)
  }

  const rescan = async (path: string, guessed = false): Promise<void> => {
    setScanning(true)
    try {
      const next = await window.autosermon['propresenter:scan'](path)
      // A guess that misses says nothing. Documents/ProPresenter not being
      // there is the ordinary case on a computer that has no ProPresenter.
      if (guessed && !next.ok) return
      adopt(next)
    } catch (err) {
      if (!guessed) push('error', `Could not read ${path}. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setScanning(false)
    }
  }

  const browse = async (): Promise<void> => {
    setScanning(true)
    try {
      const next = await window.autosermon['propresenter:pickWorkspace']()
      if (next) adopt(next)
    } catch (err) {
      push('error', `Could not open the folder picker. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setScanning(false)
    }
  }

  /*
   * Scanned on opening the tab rather than behind a button.
   *
   * The scan opens no presentation — it walks the folder and stats what is in
   * it — and over the church's workspace, 9 libraries and 3,534 media files,
   * it runs in about 315 ms. Showing a path with nothing under it would cost a
   * click to learn the same thing.
   */
  useEffect(() => {
    void (async () => {
      const remembered = window.localStorage.getItem(WORKSPACE_KEY)
      if (remembered) {
        await rescan(remembered)
        return
      }
      try {
        const info = await window.autosermon['app:info']()
        const guess = workspaceGuess(info.paths.documents ?? '')
        if (guess) await rescan(guess, true)
      } catch {
        // No Documents folder to guess from; the picker is still there.
      }
    })()
  }, [])

  const selection: ProPresenterSelection = { libraries, mediaFolders, playlists }
  const totals = scan?.ok ? selectionTotals(scan, selection) : null
  const progress = run.progress
  // Only beside the workspace it came out of, so pointing the page at another
  // folder does not leave the first one's counts sitting under it.
  const result = run.result && run.path === scan?.path ? run.result : null
  const importable = scan?.mediaFolders.filter((m) => m.media > 0) ?? []

  return (
    <Stack>
      <Card
        title="ProPresenter workspace"
        desc="The folder holding Libraries, Media and Playlists. AutoSermon only reads it."
      >
        <Row label="Folder">
          <span className={c.controls}>
            <span className={c.value} title={scan?.path || 'No folder chosen'}>
              {scan ? scan.path.replace(/^.*[\\/]/, '') || scan.path : 'Not set'}
            </span>
            <Button disabled={scanning} onClick={() => void browse()} title="Choose the ProPresenter folder">
              {scanning ? <Spinner /> : null}
              Browse
            </Button>
            {scan?.ok ? (
              <Button
                variant="subtle"
                disabled={scanning}
                onClick={() => void rescan(scan.path)}
                title="Read the folder again"
              >
                Rescan
              </Button>
            ) : null}
          </span>
        </Row>
        {scan && !scan.ok ? <NoteRow tone="warn">{scan.reason}</NoteRow> : null}
        {!scan && !scanning ? (
          <div style={{ padding: '0 20px 16px' }}>
            {/* Reached only when nothing was remembered and Documents/ProPresenter did not scan. */}
            <Empty dashed>ProPresenter keeps its workspace in Documents/ProPresenter. It is not there on this computer.</Empty>
          </div>
        ) : null}
      </Card>

      {scan?.ok ? (
        <>
          <Card
            title="Libraries"
            desc="Songs comes in as songs; every other library comes in as presentations."
            actions={
              <AllNone
                chosen={libraries.length}
                total={scan.libraries.length}
                onAll={() => setLibraries(scan.libraries.map((l) => l.name))}
                onNone={() => setLibraries([])}
              />
            }
          >
            {scan.libraries.map((library) => (
              <div key={library.name} className={c.listRow}>
                <Toggle
                  checked={libraries.includes(library.name)}
                  disabled={library.presentations === 0}
                  onChange={() => setLibraries(toggled(libraries, library.name))}
                  title={`Bring in ${library.name}`}
                />
                <span className={c.listMain}>
                  {library.name}
                  <span className={c.listSub}>
                    {library.presentations === 0
                      ? 'Empty'
                      : `${library.presentations.toLocaleString()} presentation${library.presentations === 1 ? '' : 's'}`}
                  </span>
                </span>
              </div>
            ))}
          </Card>

          <Card
            title="Media"
            actions={
              <AllNone
                chosen={mediaFolders.length}
                total={importable.length}
                onAll={() => setMediaFolders(importable.map((m) => m.name))}
                onNone={() => setMediaFolders([])}
              />
            }
          >
            {scan.mediaFolders.map((folder) => (
              <div key={folder.name} className={c.listRow}>
                <Toggle
                  checked={mediaFolders.includes(folder.name)}
                  disabled={folder.media === 0}
                  onChange={() => setMediaFolders(toggled(mediaFolders, folder.name))}
                  title={`Copy ${folder.name} into AutoSermon`}
                />
                <span className={c.listMain}>
                  {folder.name}
                  <span className={c.listSub}>{mediaLine(folder)}</span>
                </span>
              </div>
            ))}
            {scan.mediaFolders.length === 0 ? <NoteRow>No media folders in this workspace.</NoteRow> : null}
          </Card>

          <Card
            title="Playlists"
            actions={
              <AllNone
                chosen={playlists ? scan.playlists.length : 0}
                total={scan.playlists.length}
                onAll={() => setPlaylists(true)}
                onNone={() => setPlaylists(false)}
              />
            }
          >
            {scan.playlists.length === 0 ? (
              <NoteRow>No playlists in this workspace.</NoteRow>
            ) : (
              scan.playlists.map((playlist) => (
                <div key={playlist.name} className={c.listRow}>
                  <span className={c.listMain} style={playlists ? undefined : { opacity: 0.45 }}>
                    {playlist.name}
                  </span>
                  <span className={c.listMeta}>
                    {playlist.items.toLocaleString()} item{playlist.items === 1 ? '' : 's'}
                  </span>
                </div>
              ))
            )}
          </Card>
        </>
      ) : null}

      {/*
        Outside the scan, because the tab is unmounted and rescanned every time
        the operator clicks away and back — and an import runs for seconds. On
        the scan alone, coming back mid-import showed no bar and no Stop.
      */}
      {scan?.ok || run.running ? (
        <Card title="Import">
          {run.running ? (
            <Row
              label={progress ? progressLabel(progress) : 'Starting'}
              /*
               * A name every time, even when there is none. The sync sends
               * an empty name at the open and close of every phase, so a
               * conditional description drops a line out of the row and the
               * bar jumps four times during an import.
               */
              desc={<span className={c.listSub}>{progress?.name || ' '}</span>}
            >
              <span className={c.controls}>
                <span className={c.value}>{progress ? progressCount(progress) : ''}</span>
                <span className={c.meter} aria-hidden>
                  <span className={c.meterFill} style={{ width: `${progress ? progressPercent(progress) : 0}%` }} />
                </span>
                <Button variant="danger" onClick={() => void cancelSync()} title="Stop the import">
                  Stop
                </Button>
              </span>
            </Row>
          ) : (
            <Row label={totals ? selectionSummary(totals) : 'Nothing chosen'}>
              <Button
                variant="primary"
                disabled={!scan || !totals || nothingChosen(totals)}
                onClick={() => {
                  if (scan) void runSync(scan.path, selection)
                }}
                title="Bring the ticked libraries, media and playlists into the library"
              >
                Import
              </Button>
            </Row>
          )}
          {playlists && libraries.length === 0 && (scan?.playlists.length ?? 0) > 0 ? (
            <NoteRow tone="warn">
              Playlists point at presentations. With no library chosen there is nothing for them to point at, so they
              are left alone.
            </NoteRow>
          ) : null}
          {result ? (
            <>
              <NoteRow tone={result.ok && !result.cancelled ? 'plain' : 'warn'}>{outcomeHeadline(result)}</NoteRow>
              {outcomeLines(result).map((line) => (
                <InfoRow key={line.label} label={line.label} value={line.value} />
              ))}
              {outcomeWarnings(result).map((warning) => (
                <NoteRow key={warning} tone="warn">
                  {warning}
                </NoteRow>
              ))}
            </>
          ) : null}
        </Card>
      ) : null}
    </Stack>
  )
}
