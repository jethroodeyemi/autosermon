/**
 * Network.
 *
 * The local server, LAN discovery, sync mode and the HTTP API. Start/Stop drive
 * the real server; the scan is a real scan; the token is generated here and
 * stored in settings.
 */
import React, { useEffect, useState } from 'react'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, PromptDialog, useToast } from '@/components/ui'
import { checkPeer } from '@shared/sync-peers'
import { newApiToken } from './apiToken'
import {
  ActionRow,
  InfoRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  SegRow,
  Stack,
  StatusRow,
  SwitchRow,
  TextRow,
  useSettings
} from '../SettingsScreen'
import c from '../settings.module.css'

/*
 * The docs live on the site, not in the install.
 *
 * This used to try a repo-relative `docs/http-api.md` first, which resolves
 * only when the app is run from a checkout — electron-builder excludes docs
 * from the package — and then fall back to a /docs/http-api URL the site does
 * not serve. Both roads led nowhere in a shipped build.
 */
const DOC_URL = 'https://autosermon.app/docs?p=integrations#http-api'

/** A PIN as the settings keep it: its digits, up to 8. */
const pinOf = (typed: string): string => typed.replace(/\D/g, '').slice(0, 8)

/** The phone page for messages, beside the remote on the same server. */
const messagesUrl = (remoteUrl: string): string => remoteUrl.replace(/\/remote\/?$/, '') + '/messages'

export const NetworkPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const server = useStore((s) => s.server)
  const refreshServer = useStore((s) => s.refreshServer)
  const { push } = useToast()

  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [found, setFound] = useState<Array<{ name: string; url: string }> | null>(null)
  const [addPeer, setAddPeer] = useState(false)
  const [regenOpen, setRegenOpen] = useState(false)
  const [portDirty, setPortDirty] = useState(false)

  useEffect(() => {
    void refreshServer()
  }, [refreshServer])

  /*
   * Peer links come and go on their own — the other machine is switched on,
   * or its cable is pulled — so a status read once on mount would be a
   * snapshot of a moment. This is the screen an operator stands on while
   * setting a second machine up, so it has to be live while they watch.
   */
  const syncing = settings ? settings.network.syncMode !== 'off' : false
  useEffect(() => {
    if (!syncing || !server.running) return
    const id = window.setInterval(() => void refreshServer(), 2000)
    return () => window.clearInterval(id)
  }, [syncing, server.running, refreshServer])

  if (!settings) return <PageBusy />
  const net = settings.network

  /** What this desk's outbound link to `peer` is doing, in plain words. */
  const peerState = (peer: string): string => {
    if (!server.running) return 'server stopped'
    if (net.syncMode === 'off') return 'sync off'
    if (net.syncMode === 'master') return 'waiting to be followed'
    const link = server.sync.peers.find((p) => p.entry === peer)
    if (!link) return 'connecting'
    return link.connected ? 'connected' : 'not reachable'
  }
  const ip = server.addresses[0] ?? null
  const baseUrl = server.apiUrl ?? (ip ? `http://${ip}:${net.port}` : `http://localhost:${net.port}`)

  const copy = async (text: string, what: string): Promise<void> => {
    try {
      await window.autosermon['system:clipboardWrite'](text)
      push('success', `${what} copied.`)
    } catch {
      push('error', `Could not copy the ${what.toLowerCase()}.`)
    }
  }

  const setRunning = async (run: boolean): Promise<void> => {
    setBusy(true)
    try {
      const now = run ? await window.autosermon['server:start']() : await window.autosermon['server:stop']()
      await refreshServer()
      setPortDirty(false)
      // A start that failed has already said why, and the reason stays under the status.
      if (run && !now.running) return
      push('success', run ? 'Local server started.' : 'Local server stopped.')
    } catch (err) {
      push('error', `Could not ${run ? 'start' : 'stop'} the server. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const restart = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['server:stop']()
      const now = await window.autosermon['server:start']()
      await refreshServer()
      setPortDirty(false)
      if (!now.running) return
      push('success', 'Local server restarted.')
    } catch (err) {
      push('error', `Restart failed. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const scan = async (): Promise<void> => {
    setScanning(true)
    try {
      setFound(await window.autosermon['server:scan']())
    } catch (err) {
      push('error', `Scan failed. ${err instanceof Error ? err.message : String(err)}`)
      setFound([])
    } finally {
      setScanning(false)
    }
  }

  const openDocs = (): void => {
    void window.autosermon['app:openExternal'](DOC_URL)
  }

  return (
    <>
      <PageHead id="network" />
      <Stack>
        <Card title="Local server">
          <InfoRow
            label="Local IP address"
            value={ip ?? 'Not available'}
            right={
              ip ? (
                <Button size="sm" onClick={() => void copy(ip, 'IP address')}>
                  Copy
                </Button>
              ) : undefined
            }
          />
          <StatusRow
            label="Server status"
            desc={server.running ? server.url ?? `Port ${server.port}` : server.startError}
            status={server.running ? 'Running' : server.startError ? 'Could not start' : 'Stopped'}
            tone={server.running ? 'ok' : server.startError ? 'bad' : 'idle'}
            busy={busy}
            button={server.running ? 'Stop server' : 'Start server'}
            onClick={() => void setRunning(!server.running)}
          />
          <NumberRow
            label="Server port"
            desc="1024–65535"
            value={net.port}
            min={1024}
            max={65535}
            onCommit={(port) => {
              void patchSettings({ network: { port } })
              if (server.running) setPortDirty(true)
            }}
          />
          {portDirty ? (
            <NoteRow
              tone="warn"
              right={
                <Button size="sm" disabled={busy} onClick={() => void restart()}>
                  Restart server
                </Button>
              }
            >
              Still on port {server.port} until the server restarts
            </NoteRow>
          ) : null}
          <SwitchRow
            label="Start with AutoSermon"
            checked={net.autoStart}
            onChange={(autoStart) => void patchSettings({ network: { autoStart } })}
          />
        </Card>

        {/*
          The phone remote clears and blacks out the screens, so it opens only
          with a PIN; with none set it stays locked. It used to be open to
          anyone on the network who typed the address.
        */}
        <Card title="Remote control">
          <TextRow
            label="PIN"
            desc="4 to 8 digits"
            value={net.remote.pin}
            placeholder="Not set"
            width={140}
            // Only its digits are kept; one too short to use, or letters alone, is said here and not saved.
            validate={(raw) => (raw.trim() && pinOf(raw).length < 4 ? 'Use 4 to 8 digits' : null)}
            onCommit={(raw) => patchSettings({ network: { remote: { pin: pinOf(raw) } } })}
          />
          {!net.remote.pin ? (
            <NoteRow tone="warn">Locked until a PIN is set</NoteRow>
          ) : server.running && server.remoteUrl ? (
            <>
              <InfoRow
                label="Remote page"
                value={server.remoteUrl}
                right={
                  <Button size="sm" onClick={() => void copy(server.remoteUrl as string, 'URL')}>
                    Copy
                  </Button>
                }
              />
              {/* The phone page for messages opens with the same PIN. */}
              <InfoRow
                label="Messages page"
                value={messagesUrl(server.remoteUrl)}
                right={
                  <Button size="sm" onClick={() => void copy(messagesUrl(server.remoteUrl as string), 'URL')}>
                    Copy
                  </Button>
                }
              />
            </>
          ) : (
            <NoteRow tone="warn">Start the local server to reach this page</NoteRow>
          )}
        </Card>

        <Card title="Remote media">
          <SwitchRow
            label="Upload page"
            desc="Devices on your network can upload images and videos"
            checked={net.remoteMedia.enabled}
            onChange={(enabled) => void patchSettings({ network: { remoteMedia: { enabled } } })}
          />
          <TextRow
            label="PIN"
            desc="Optional, up to 8 digits"
            value={net.remoteMedia.pin}
            placeholder="None"
            disabled={!net.remoteMedia.enabled}
            width={140}
            validate={(raw) => (raw.trim() && !pinOf(raw) ? 'Use digits only' : null)}
            onCommit={(raw) => patchSettings({ network: { remoteMedia: { pin: pinOf(raw) } } })}
          />
          {net.remoteMedia.enabled && server.mediaUrl ? (
            <InfoRow
              label="Upload page"
              value={server.mediaUrl}
              right={
                <Button size="sm" onClick={() => void copy(server.mediaUrl as string, 'URL')}>
                  Copy
                </Button>
              }
            />
          ) : null}
          {net.remoteMedia.enabled && !server.running ? (
            <NoteRow tone="warn">Start the local server to reach this page</NoteRow>
          ) : null}
          <ActionRow
            label="Available computers"
            desc={
              found === null
                ? undefined
                : found.length === 0
                  ? 'No servers found'
                  : `${found.length} computer${found.length === 1 ? '' : 's'} found`
            }
            button={found ? 'Scan again' : 'Scan'}
            busy={scanning}
            onClick={() => void scan()}
          />
          {found && found.length > 0
            ? found.map((f) => {
                const asPeer = checkPeer(f.url, net.syncPeers, net.port)
                return (
                  <div key={f.url} className={c.listRow}>
                    <span className={c.listMain}>
                      {f.name}
                      <span className={c.listSub}>{f.url}</span>
                    </span>
                    <Button size="sm" onClick={() => void copy(f.url, 'URL')}>
                      Copy
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void window.autosermon['app:openExternal'](f.url)}
                      title="Open in browser"
                    >
                      Open
                    </Button>
                    <Button
                      size="sm"
                      disabled={!asPeer.ok}
                      title={asPeer.ok ? 'Add as a sync peer' : asPeer.reason}
                      onClick={() => {
                        if (asPeer.ok) void patchSettings({ network: { syncPeers: [...net.syncPeers, asPeer.entry] } })
                      }}
                    >
                      Add peer
                    </Button>
                  </div>
                )
              })
            : null}
        </Card>

        <Card title="Network sync">
          <SegRow
            label="Sync mode"
            value={net.syncMode}
            options={[
              { value: 'off' as const, label: 'Off' },
              { value: 'master' as const, label: 'Master', title: 'This computer broadcasts changes' },
              { value: 'slave' as const, label: 'Slave', title: 'This computer follows another' },
              { value: 'peer' as const, label: 'Peer', title: 'Two-way sync' }
            ]}
            onChange={(syncMode) => void patchSettings({ network: { syncMode } })}
          />
          {/*
            Sync lives inside the local server, so with the server stopped
            none of this does anything at all — and the card said nothing.
          */}
          {net.syncMode !== 'off' && !server.running && (
            <NoteRow tone="warn">Start the local server to sync</NoteRow>
          )}
          {/*
            Peers show whatever the mode. The list is also who may load this
            computer's schedule ("Load schedule → From network" on theirs),
            which the server honours with sync off, and hiding it then left
            no way to add the other computer.
          */}
          {
            <>
              {net.syncPeers.length === 0 ? (
                <NoteRow>No peers yet</NoteRow>
              ) : (
                net.syncPeers.map((peer, index) => (
                  <div key={`${index}:${peer}`} className={c.listRow}>
                    <span className={c.listMain}>{peer}</span>
                    {/*
                      Whether the link is actually up. An address that was
                      mistyped, or a machine that is not running yet, looked
                      exactly like a working peer before this.
                    */}
                    <span className={c.listMeta}>{peerState(peer)}</span>
                    <Button
                      size="sm"
                      variant="danger"
                      title={`Remove ${peer}`}
                      onClick={() =>
                        void patchSettings({ network: { syncPeers: net.syncPeers.filter((_, at) => at !== index) } })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))
              )}
              <ActionRow
                label="Peers"
                desc="Can also load this computer’s schedule"
                button="Add peer"
                onClick={() => setAddPeer(true)}
              />
            </>
          }
        </Card>

        <Card title="HTTP API">
          <SwitchRow
            label="Enable API"
            desc="Let other apps control AutoSermon over HTTP"
            checked={net.api.enabled}
            onChange={(enabled) => void patchSettings({ network: { api: { enabled } } })}
          />
          <InfoRow
            label="Base URL"
            value={baseUrl}
            right={
              <Button size="sm" onClick={() => void copy(baseUrl, 'Base URL')}>
                Copy
              </Button>
            }
          />
          <InfoRow
            label="Token"
            value={net.api.token ? `${net.api.token.slice(0, 8)}…` : 'Not generated'}
            right={
              <>
                <Button
                  size="sm"
                  disabled={!net.api.token}
                  onClick={() => void copy(net.api.token, 'Token')}
                >
                  Copy
                </Button>
                <Button size="sm" onClick={() => setRegenOpen(true)}>
                  {net.api.token ? 'Regenerate' : 'Generate'}
                </Button>
              </>
            }
          />
          {net.api.enabled && !net.api.token ? (
            <NoteRow tone="warn">Generate a token to authorise requests</NoteRow>
          ) : null}
          <ActionRow
            label="Documentation"
            button="Open"
            onClick={() => void openDocs()}
          />
        </Card>
      </Stack>

      <PromptDialog
        open={addPeer}
        title="Add sync peer"
        label="Address"
        placeholder="http://10.0.0.42:9876"
        confirmLabel="Add"
        onSubmit={(value) => {
          const check = checkPeer(value, net.syncPeers, net.port)
          if (!check.ok) {
            push('error', check.reason)
            return
          }
          void patchSettings({ network: { syncPeers: [...net.syncPeers, check.entry] } })
        }}
        onClose={() => setAddPeer(false)}
      />

      <ConfirmDialog
        open={regenOpen}
        title={net.api.token ? 'Regenerate API token' : 'Generate API token'}
        confirmLabel={net.api.token ? 'Regenerate' : 'Generate'}
        danger={Boolean(net.api.token)}
        message={
          net.api.token ? 'Apps using the old token will stop working.' : 'Create a token for the HTTP API?'
        }
        onConfirm={() => {
          void patchSettings({ network: { api: { token: newApiToken() } } }).then(
            () => push('success', 'API token generated.'),
            () => push('error', 'The token could not be saved. Try again.')
          )
        }}
        onClose={() => setRegenOpen(false)}
      />
    </>
  )
}
