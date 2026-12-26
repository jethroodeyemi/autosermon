/**
 * Integrations.
 *
 * Two directions, one per tab. Services is what AutoSermon sends out — each
 * switch is real and persisted, and the status line under it says exactly what
 * the integration is doing right now rather than implying a connection that is
 * not there. ProPresenter import is a whole workspace coming the other way.
 */
import { appLocale, tr, trn, trx } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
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
      const res = await window.autosermon['doc:openDialog']([], { directory: true })
      if (!res.canceled && res.paths[0]) {
        await patchSettings({ integrations: { proPresenterFolder: res.paths[0] } })
      }
    } catch (err) {
      push('error', tr('Could not open the folder picker. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }


  return (
    <Stack>
      <Card title={tr('Services')}>
        {!proGate.allowed && <LockNote gate={proGate} />}
        <SwitchRow
          label="ProPresenter"
          desc={tr('Writes live text to files')}
          checked={integrations.proPresenter}
          disabled={!proGate.allowed}
          title={proGate.allowed ? undefined : proGate.message}
          onChange={(proPresenter) => void patchSettings({ integrations: { proPresenter } })}
        />
        {integrations.proPresenter ? (
          <>
            <Row label={tr('Output folder')} desc={tr('The folder ProPresenter watches')}>
              <span className={c.controls}>
                <span className={c.value} title={folder || tr('No folder chosen')}>
                  {folder ? folder.replace(/^.*[\\/]/, '') || folder : tr('Not set')}
                </span>
                <Button disabled={busy} onClick={() => void chooseFolder()}>
                  {tr('Browse')}
                </Button>
                {folder ? (
                  <Button variant="subtle" onClick={() => void window.autosermon['app:openPath'](folder)}>
                    {trx('verb', 'Open')}
                  </Button>
                ) : null}
              </span>
            </Row>
            {!folder ? <NoteRow tone="warn">{tr('Choose an output folder')}</NoteRow> : null}
          </>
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
      {tr('{chosen} of {total}', { chosen, total })}
    </span>
    <Button size="sm" variant="subtle" disabled={chosen === total} onClick={onAll}>
      {tr('All')}
    </Button>
    <Button size="sm" variant="subtle" disabled={chosen === 0} onClick={onNone}>
      {tr('None')}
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

  /*
   * The newest scan or pick wins. The guess made on opening the tab can take
   * longer over a big workspace than a folder picked with Browse meanwhile,
   * and it used to land last and replace the one the operator chose.
   */
  const asked = useRef(0)

  const rescan = async (path: string, guessed = false): Promise<void> => {
    const mine = ++asked.current
    setScanning(true)
    try {
      const next = await window.autosermon['propresenter:scan'](path)
      if (mine !== asked.current) return
      // A guess that misses says nothing. Documents/ProPresenter not being
      // there is the ordinary case on a computer that has no ProPresenter.
      if (guessed && !next.ok) return
      adopt(next)
    } catch (err) {
      if (!guessed && mine === asked.current) push('error', tr('Could not read {path}. {reason}', { path, reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      if (mine === asked.current) setScanning(false)
    }
  }

  const browse = async (): Promise<void> => {
    setScanning(true)
    try {
      const next = await window.autosermon['propresenter:pickWorkspace']()
      // A folder picked wins over a scan still running; the picker closed with none leaves that scan to land.
      if (next) {
        asked.current++
        adopt(next)
      }
    } catch (err) {
      push('error', tr('Could not open the folder picker. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
      const opened = asked.current
      const remembered = window.localStorage.getItem(WORKSPACE_KEY)
      if (remembered) {
        await rescan(remembered)
        return
      }
      try {
        const info = await window.autosermon['app:info']()
        // A folder picked while this asked where Documents is: that one stands, and there is nothing to guess.
        if (asked.current !== opened) return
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
      <Card title={tr('ProPresenter workspace')} desc={tr('Folder with Libraries, Media and Playlists')}>
        <Row label={tr('Folder')}>
          <span className={c.controls}>
            <span className={c.value} title={scan?.path || tr('No folder chosen')}>
              {scan ? scan.path.replace(/^.*[\\/]/, '') || scan.path : tr('Not set')}
            </span>
            <Button disabled={scanning} onClick={() => void browse()}>
              {scanning ? <Spinner /> : null}
              {tr('Browse')}
            </Button>
            {scan?.ok ? (
              <Button variant="subtle" disabled={scanning} onClick={() => void rescan(scan.path)}>
                {tr('Rescan')}
              </Button>
            ) : null}
          </span>
        </Row>
        {scan && !scan.ok ? <NoteRow tone="warn">{scan.reason}</NoteRow> : null}
        {!scan && !scanning ? (
          <div style={{ padding: '0 20px 16px' }}>
            {/* Reached only when nothing was remembered and Documents/ProPresenter did not scan. */}
            <Empty dashed>{tr('No ProPresenter workspace found')}</Empty>
          </div>
        ) : null}
      </Card>

      {scan?.ok ? (
        <>
          <Card
            title={tr('Libraries')}
            desc={tr('Songs import as text, others keep their design')}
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
                  title={tr('Import {name}', { name: library.name })}
                />
                <span className={c.listMain}>
                  {library.name}
                  <span className={c.listSub}>
                    {library.presentations === 0
                      ? tr('Empty')
                      : trn(library.presentations, '{n} presentation', '{n} presentations', { n: library.presentations.toLocaleString(appLocale()) })}
                  </span>
                </span>
              </div>
            ))}
          </Card>

          <Card
            title={tr('Media')}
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
                  title={tr('Copy {name}', { name: folder.name })}
                />
                <span className={c.listMain}>
                  {folder.name}
                  <span className={c.listSub}>{mediaLine(folder)}</span>
                </span>
              </div>
            ))}
            {scan.mediaFolders.length === 0 ? <NoteRow>{tr('No media folders')}</NoteRow> : null}
          </Card>

          <Card
            title={tr('Playlists')}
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
              <NoteRow>{tr('No playlists')}</NoteRow>
            ) : (
              scan.playlists.map((playlist) => (
                <div key={playlist.name} className={c.listRow}>
                  <span className={c.listMain} style={playlists ? undefined : { opacity: 0.45 }}>
                    {playlist.name}
                  </span>
                  <span className={c.listMeta}>
                    {trn(playlist.items, '{n} item', '{n} items', { n: playlist.items.toLocaleString(appLocale()) })}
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
        <Card title={tr('Import')}>
          {run.running ? (
            <Row
              label={progress ? progressLabel(progress) : tr('Starting')}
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
                <Button variant="danger" onClick={() => void cancelSync()}>
                  {tr('Stop')}
                </Button>
              </span>
            </Row>
          ) : (
            <Row label={totals ? selectionSummary(totals) : tr('Nothing chosen')}>
              <Button
                variant="primary"
                disabled={!scan || !totals || nothingChosen(totals)}
                onClick={() => {
                  if (scan) void runSync(scan.path, selection)
                }}
              >
                {tr('Import')}
              </Button>
            </Row>
          )}
          {playlists && libraries.length === 0 && (scan?.playlists.length ?? 0) > 0 ? (
            <NoteRow tone="warn">{tr('Choose a library to import playlists')}</NoteRow>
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
