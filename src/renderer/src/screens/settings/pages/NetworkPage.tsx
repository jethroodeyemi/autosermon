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
import { newId } from '@/lib/id'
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
const DOC_URL = 'https://autosermon.app/docs'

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
      if (run) await window.autosermon['server:start']()
      else await window.autosermon['server:stop']()
      await refreshServer()
      setPortDirty(false)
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
      await window.autosermon['server:start']()
      await refreshServer()
      setPortDirty(false)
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
                <Button size="sm" onClick={() => void copy(ip, 'IP address')} title="Copy the local IP address">
                  Copy
                </Button>
              ) : undefined
            }
          />
          <StatusRow
            label="Server status"
            desc={server.running ? server.url ?? `Listening on port ${server.port}` : 'Stopped'}
            status={server.running ? 'Running' : 'Stopped'}
            tone={server.running ? 'ok' : 'idle'}
            busy={busy}
            button={server.running ? 'Stop server' : 'Start server'}
            onClick={() => void setRunning(!server.running)}
            title={server.running ? 'Stop the local server' : 'Start the local server'}
          />
          <NumberRow
            label="Server port"
            desc="Between 1024 and 65535; handles HTTP and WebSocket"
            value={net.port}
            min={1024}
            max={65535}
            onCommit={(port) => {
              void patchSettings({ network: { port }, display: { web: { port } } })
              if (server.running) setPortDirty(true)
            }}
          />
          {portDirty ? (
            <NoteRow
              tone="warn"
              right={
                <Button size="sm" disabled={busy} onClick={() => void restart()} title="Restart the local server">
                  Restart server
                </Button>
              }
            >
              The server is still listening on port {server.port}. Restart it to use the new port.
            </NoteRow>
          ) : null}
          <SwitchRow
            label="Auto-start server when app opens"
            checked={net.autoStart}
            onChange={(autoStart) => void patchSettings({ network: { autoStart } })}
          />
        </Card>

        <Card
          title="Remote media library (LAN)"
          desc="Team devices on your network can open a browser page to upload images and videos into your media library."
        >
          <SwitchRow
            label="Enable remote media manager page"
            checked={net.remoteMedia.enabled}
            onChange={(enabled) => void patchSettings({ network: { remoteMedia: { enabled } } })}
          />
          <TextRow
            label="Optional PIN"
            desc={net.remoteMedia.pin ? 'Visitors must enter this PIN before uploading.' : 'No PIN'}
            value={net.remoteMedia.pin}
            placeholder="No PIN"
            disabled={!net.remoteMedia.enabled}
            width={140}
            onCommit={(pin) => void patchSettings({ network: { remoteMedia: { pin: pin.replace(/\D/g, '').slice(0, 8) } } })}
          />
          {net.remoteMedia.enabled && server.mediaUrl ? (
            <InfoRow
              label="Upload page"
              value={server.mediaUrl}
              right={
                <Button size="sm" onClick={() => void copy(server.mediaUrl as string, 'URL')} title="Copy the upload URL">
                  Copy
                </Button>
              }
            />
          ) : null}
          {net.remoteMedia.enabled && !server.running ? (
            <NoteRow tone="warn">The local server is stopped, so the upload page is not reachable.</NoteRow>
          ) : null}
          <ActionRow
            label="Available computers"
            desc={
              found === null
                ? 'Look for other AutoSermon servers on this network.'
                : found.length === 0
                  ? 'No web servers found. Check the other computer has its server running.'
                  : `${found.length} computer${found.length === 1 ? '' : 's'} found`
            }
            button={found ? 'Scan again' : 'Scan'}
            busy={scanning}
            title="Scan the local network"
            onClick={() => void scan()}
          />
          {found && found.length > 0
            ? found.map((f) => (
                <div key={f.url} className={c.listRow}>
                  <span className={c.listMain}>
                    {f.name}
                    <span className={c.listSub}>{f.url}</span>
                  </span>
                  <Button size="sm" onClick={() => void copy(f.url, 'URL')} title="Copy this address">
                    Copy
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void window.autosermon['app:openExternal'](f.url)}
                    title="Open in browser"
                  >
                    Open
                  </Button>
                </div>
              ))
            : null}
        </Card>

        <Card
          title="Network sync"
          desc="Share data between AutoSermon instances. Master broadcasts, Slave receives, Peer syncs both ways."
        >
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
            <NoteRow tone="warn">
              Sync runs through the local server, which is stopped. Start it above, or nothing is shared.
            </NoteRow>
          )}
          {net.syncMode !== 'off' ? (
            <>
              {net.syncPeers.length === 0 ? (
                <NoteRow>No peers yet. Add the address of another AutoSermon computer.</NoteRow>
              ) : (
                net.syncPeers.map((peer) => (
                  <div key={peer} className={c.listRow}>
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
                        void patchSettings({ network: { syncPeers: net.syncPeers.filter((p) => p !== peer) } })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))
              )}
              <ActionRow
                label="Peers"
                desc="Addresses this computer syncs with."
                button="Add peer"
                title="Add a peer address"
                onClick={() => setAddPeer(true)}
              />
            </>
          ) : null}
        </Card>

        <Card title="HTTP API">
          <SwitchRow
            label="Enable API"
            desc="Allows external systems to control AutoSermon via HTTP endpoints"
            checked={net.api.enabled}
            onChange={(enabled) => void patchSettings({ network: { api: { enabled } } })}
          />
          <InfoRow
            label="Base URL"
            value={baseUrl}
            right={
              <Button size="sm" onClick={() => void copy(baseUrl, 'Base URL')} title="Copy the base URL">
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
                  title="Copy the API token"
                >
                  Copy
                </Button>
                <Button size="sm" onClick={() => setRegenOpen(true)} title="Generate a new token">
                  {net.api.token ? 'Regenerate' : 'Generate'}
                </Button>
              </>
            }
          />
          {net.api.enabled && !net.api.token ? (
            <NoteRow tone="warn">The API is enabled without a token. Generate one so requests can be authorised.</NoteRow>
          ) : null}
          <ActionRow
            label="Documentation"
            desc="Endpoint reference and examples."
            button="Open"
            title="Open the HTTP API reference"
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
        onSubmit={(value) => void patchSettings({ network: { syncPeers: [...net.syncPeers, value] } })}
        onClose={() => setAddPeer(false)}
      />

      <ConfirmDialog
        open={regenOpen}
        title={net.api.token ? 'Regenerate API token' : 'Generate API token'}
        confirmLabel={net.api.token ? 'Regenerate' : 'Generate'}
        danger={Boolean(net.api.token)}
        message={
          net.api.token
            ? 'Anything using the old token stops working immediately.'
            : 'A new token is created and stored with your settings.'
        }
        onConfirm={() => {
          const token = `${newId()}${newId()}`
          void patchSettings({ network: { api: { token } } })
          push('success', 'API token generated.')
        }}
        onClose={() => setRegenOpen(false)}
      />
    </>
  )
}
