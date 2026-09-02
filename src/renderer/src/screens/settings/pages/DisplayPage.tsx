/**
 * Audience display.
 *
 * Monitors are the real Electron display list, the web display really starts and
 * stops the local server, and NDI is honest about not existing yet.
 */
import React, { useState } from 'react'
import type { DisplayInfo } from '@shared/types'
import { useEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Badge, Button, Card, Empty, useToast } from '@/components/ui'
import {
  ActionRow,
  InfoRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  PageTabs,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'
import c from '../settings.module.css'

const TABS = ['Main screen', 'Web display', 'NDI stream', 'Timer', 'Layout']

export const DisplayPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="display" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Web display' ? (
        <WebTab />
      ) : tab === 'NDI stream' ? (
        <NdiTab />
      ) : tab === 'Timer' ? (
        <TimerTab />
      ) : tab === 'Layout' ? (
        <LayoutTab />
      ) : (
        <MainScreenTab />
      )}
    </>
  )
}

/* ---------------------------------------------------------- main screen */

const MainScreenTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const storeDisplays = useStore((s) => s.displays)
  const setDisplay = useStore((s) => s.setDisplay)
  const program = useStore((s) => s.program)
  const { push } = useToast()
  const [detected, setDetected] = useState<DisplayInfo[] | null>(null)
  const [busy, setBusy] = useState(false)

  if (!settings) return <PageBusy />
  const monitors = detected ?? storeDisplays
  const d = settings.display
  const chosen = monitors.find((m) => m.id === d.displayId) ?? null

  const detect = async (): Promise<void> => {
    setBusy(true)
    try {
      const list = await window.autosermon['program:displays']()
      setDetected(list)
      push(list.length ? 'success' : 'warn', `${list.length} monitor${list.length === 1 ? '' : 's'} detected.`)
    } catch (err) {
      push('error', `Could not read the monitor list. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const choose = async (m: DisplayInfo): Promise<void> => {
    await patchSettings({ display: { displayId: m.id } })
    if (settings.display.secondDisplay) await setDisplay(m.id)
  }

  return (
    <Stack>
      <Card title="Main screen">
        <SwitchRow
          label="Second display"
          desc={chosen ? `Audience output goes to ${chosen.label}.` : 'Choose a monitor before turning this on'}
          checked={d.secondDisplay}
          disabled={!chosen && !d.secondDisplay}
          onChange={(secondDisplay) => {
            void patchSettings({ display: { secondDisplay } })
            void setDisplay(secondDisplay ? d.displayId : null)
          }}
        />
        {monitors.length === 0 ? (
          <div style={{ padding: '14px 20px' }}>
            <Empty dashed>
              No monitors were reported by the system.
              <Button size="sm" onClick={() => void detect()} disabled={busy}>
                Detect again
              </Button>
            </Empty>
          </div>
        ) : (
          <div className={c.monitors}>
            {monitors.map((m) => (
              <button
                key={m.id}
                type="button"
                title={`Use ${m.label} for the audience output`}
                aria-pressed={m.id === d.displayId}
                className={c.monitor + (m.id === d.displayId ? ` ${c.monitorOn}` : '')}
                onClick={() => void choose(m)}
              >
                <span className={c.monitorTop}>
                  {m.primary ? <Badge>Primary</Badge> : <span />}
                  {m.id === d.displayId ? <Badge title="Audience output target">Selected</Badge> : null}
                </span>
                <span className={c.monitorScreen}>{m.id === d.displayId && program.live ? 'LIVE' : ''}</span>
                <span className={c.monitorName}>{m.label}</span>
                <span className={c.monitorRes}>
                  {m.bounds.width}×{m.bounds.height} · {Math.round(m.scaleFactor * 100)}%
                </span>
              </button>
            ))}
          </div>
        )}
        <ActionRow
          label={program.displayId !== null ? 'Audience window open' : 'Audience window closed'}
          desc="Detect monitors again if one was just plugged in."
          button="Detect again"
          busy={busy}
          title="Read the monitor list again"
          onClick={() => void detect()}
        />
      </Card>
    </Stack>
  )
}

/* ---------------------------------------------------------- web display */

const WebTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const server = useStore((s) => s.server)
  const refreshServer = useStore((s) => s.refreshServer)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { push } = useToast()
  const [busy, setBusy] = useState(false)

  const webGate = useEntitlement('webOutput')
  if (!settings) return <PageBusy />
  const web = settings.display.web
  const url = server.displayUrl ?? (server.addresses[0] ? `http://${server.addresses[0]}:${server.port}/display` : null)

  const toggle = async (enabled: boolean): Promise<void> => {
    if (enabled && !webGate.allowed) {
      push('info', webGate.message)
      return
    }
    setBusy(true)
    try {
      await patchSettings({ display: { web: { enabled } } })
      if (enabled) await window.autosermon['server:start']()
      else await window.autosermon['server:stop']()
      await refreshServer()
      push(enabled ? 'success' : 'info', enabled ? 'Web display is serving.' : 'Local server stopped.')
    } catch (err) {
      push('error', `Could not ${enabled ? 'start' : 'stop'} the server. ${err instanceof Error ? err.message : String(err)}`)
      await patchSettings({ display: { web: { enabled: !enabled } } })
    } finally {
      setBusy(false)
    }
  }

  const copy = async (): Promise<void> => {
    if (!url) return
    await window.autosermon['system:clipboardWrite'](url)
    push('success', 'URL copied.')
  }

  return (
    <Stack>
      <Card title="Web display">
        {!webGate.allowed && <LockNote gate={webGate} />}
        <SwitchRow
          label="Web display"
          desc="Anyone on your network can open this URL to see the audience screen"
          checked={web.enabled}
          disabled={busy || !webGate.allowed}
          onChange={(next) => void toggle(next)}
          title={webGate.allowed ? undefined : webGate.message}
        />
        <StatusRow
          label="Local server"
          desc={server.running ? `Listening on port ${server.port}` : 'The web display needs the local server running.'}
          status={server.running ? 'Running' : 'Stopped'}
          tone={server.running ? 'ok' : 'idle'}
          busy={busy}
          button={server.running ? 'Stop' : 'Start'}
          onClick={() => void toggle(!server.running)}
          title={server.running ? 'Stop the local server' : 'Start the local server'}
        />
        {url ? (
          <InfoRow
            label="URL"
            value={url}
            right={
              <>
                <Button size="sm" onClick={() => void copy()} title="Copy the display URL">
                  Copy
                </Button>
                <Button
                  size="sm"
                  onClick={() => void window.autosermon['app:openExternal'](url)}
                  title="Open the display in your browser"
                >
                  Open
                </Button>
              </>
            }
          />
        ) : (
          <NoteRow>Start the server to get a URL for this computer.</NoteRow>
        )}
        <NumberRow
          label="Port"
          desc="Shared with the local server and the HTTP API."
          value={settings.network.port}
          min={1024}
          max={65535}
          onCommit={(port) => void patchSettings({ network: { port }, display: { web: { port } } })}
          right={
            <Button size="sm" onClick={() => setSettingsPage('network')} title="Open network settings">
              Network settings
            </Button>
          }
        />
      </Card>
    </Stack>
  )
}

/* ------------------------------------------------------------- NDI tab */

const NdiTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const ndi = settings.display.ndi

  return (
    <Stack>
      <Card title="NDI stream">
        <NoteRow tone="warn">
          NDI output is not available in this build — no NDI runtime ships with AutoSermon yet, so the switch stays off.
          Use the web display or a capture card for now.
        </NoteRow>
        <SwitchRow
          label="NDI stream"
          desc="Broadcast the audience output to vMix, OBS, or any NDI receiver"
          checked={ndi.enabled}
          disabled
          onChange={() => undefined}
          title="NDI output is unavailable in this build"
        />
        <SelectRow
          label="Resolution"
          desc="Saved now and used the moment NDI ships."
          value={ndi.resolution}
          options={[
            { value: '720p', label: '720p (1280×720)' },
            { value: '1080p', label: '1080p (1920×1080)' },
            { value: '4k', label: '4K (3840×2160)' }
          ]}
          onChange={(resolution) =>
            void patchSettings({ display: { ndi: { resolution: resolution as '720p' | '1080p' | '4k' } } })
          }
        />
        <SelectRow
          label="Frame rate"
          value={String(ndi.fps)}
          options={[
            { value: '24', label: '24 fps' },
            { value: '30', label: '30 fps' },
            { value: '60', label: '60 fps' }
          ]}
          onChange={(fps) => void patchSettings({ display: { ndi: { fps: Number(fps) as 24 | 30 | 60 } } })}
        />
      </Card>
    </Stack>
  )
}

/* ----------------------------------------------------------- timer tab */

const TimerTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const timer = settings.display.timer

  return (
    <Stack>
      <Card
        title="Timer on display"
        desc="Shows the countdown timer on the audience screen whenever it is triggered from the Timer tab."
      >
        <SwitchRow
          label="Show timer"
          checked={timer.show}
          onChange={(show) => void patchSettings({ display: { timer: { show } } })}
        />
        <NumberRow
          label="Timer font size"
          desc="Height of the countdown digits on a 1920×1080 canvas."
          value={timer.fontSize}
          min={24}
          max={600}
          onCommit={(fontSize) => void patchSettings({ display: { timer: { fontSize } } })}
          right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>px</span>}
        />
      </Card>
    </Stack>
  )
}

/* ---------------------------------------------------------- layout tab */

const LayoutTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const layouts = useStore((s) => s.layouts)
  if (!settings) return <PageBusy />
  const d = settings.display
  const scriptureLayouts = layouts.filter((l) => l.target === 'scripture')
  const notesLayouts = layouts.filter((l) => l.target === 'notes')

  return (
    <Stack>
      <Card title="Layout & preview">
        <ActionRow
          label="Scripture layout"
          desc="Position and style scripture and reference boxes."
          button="Edit layout"
          title="Open the display layout editor"
          onClick={() => setOverlay({ layoutOpen: true })}
        />
        {scriptureLayouts.length > 0 ? (
          <SelectRow
            label="Scripture layout in use"
            value={d.scriptureLayoutId ?? scriptureLayouts[0].id}
            options={scriptureLayouts.map((l) => ({ value: l.id, label: l.name }))}
            onChange={(scriptureLayoutId) => void patchSettings({ display: { scriptureLayoutId } })}
          />
        ) : (
          <NoteRow>No scripture layout is saved yet. Open the layout editor to create one.</NoteRow>
        )}
        {notesLayouts.length > 0 ? (
          <SelectRow
            label="AI notes layout in use"
            value={d.notesLayoutId ?? notesLayouts[0].id}
            options={notesLayouts.map((l) => ({ value: l.id, label: l.name }))}
            onChange={(notesLayoutId) => void patchSettings({ display: { notesLayoutId } })}
          />
        ) : null}
        <SwitchRow
          label="Fade scripture transition"
          desc="Smoothly fades scripture between verses and when cleared"
          checked={d.fadeScripture}
          onChange={(fadeScripture) => void patchSettings({ display: { fadeScripture } })}
        />
      </Card>
    </Stack>
  )
}
