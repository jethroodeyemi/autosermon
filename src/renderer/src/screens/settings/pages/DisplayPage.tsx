/**
 * Outputs.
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
import { OutputsCard } from './OutputsCard'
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

const TABS = ['Screens', 'Web display', 'Timer']

export const DisplayPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="display" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Web display' ? (
        <WebTab />
      ) : tab === 'Timer' ? (
        <TimerTab />
      ) : (
        <ScreensTab />
      )}
    </>
  )
}

/* ---------------------------------------------------------- main screen */

/**
 * The screens tab.
 *
 * The list of screens, and the one rule that applies to all of them at once.
 * There used to be a "Main screen" card here with a Second display switch —
 * from when there was a single audience output — and then a separate Monitors
 * card beside the outputs, which said the same thing twice.
 */
const ScreensTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const seconds = settings.display.autoClearSeconds
  return (
    <Stack>
      {/*
        Above the screens, not below them.
        Every output on this page carries four or five rows of its own, so with
        the four screens a church actually runs, anything after the list is a
        long scroll past things that look like the end of the page — which is
        where this was, and it may as well not have existed.
      */}
      <Card title="Automatic slides">
        <NumberRow
          label="Clear after"
          desc={
            seconds > 0
              ? 'Seconds an unchanged slide the app put up by itself stays on the screens. Starts again with each new slide. Anything you put up by hand stays until you change it.'
              : 'Never cleared. Whatever the app last put up stays on the screens until something replaces it.'
          }
          value={seconds}
          min={0}
          max={3600}
          right={<span style={{ color: 'var(--fg-muted)', fontSize: 12 }}>{seconds > 0 ? 'seconds' : 'off'}</span>}
          onCommit={(autoClearSeconds) => void patchSettings({ display: { autoClearSeconds } })}
        />
      </Card>
      <OutputsCard />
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

  const outputs = useStore((s) => s.program.outputs)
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
      const now = enabled
        ? await window.autosermon['server:start']()
        : await window.autosermon['server:stop']()
      await refreshServer()
      // A refused port comes back as running:false rather than as a throw.
      if (enabled && !now.running) {
        push('error', 'The local server could not start. Check the port in Settings → Network.')
        return
      }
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
        <SelectRow
          label="Mirrors"
          desc="Which screen the browser shows, and whose theme it borrows."
          value={web.outputId ?? ''}
          options={[
            { value: '', label: 'The first screen that is on' },
            ...outputs.map((o) => ({ value: o.id, label: o.name }))
          ]}
          onChange={(outputId) => void patchSettings({ display: { web: { outputId: outputId || null } } })}
        />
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

      <WebThemeCard />
    </Stack>
  )
}

/**
 * The theme the browser display paints with.
 *
 * Every screen in the room has its own theme, chosen by right-clicking it in
 * Screens. The browser display is not one of those screens — it has no monitor
 * and no row there — so it needs its own, and these two ids are what it has
 * always read. They used to sit on a "Layout" tab as "Scripture layout in
 * use", framed as if they governed the whole program; once every output
 * carried its own theme that framing was simply untrue, and an operator
 * changing it saw nothing happen on any screen they were looking at.
 */
const WebThemeCard: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const layouts = useStore((s) => s.layouts)
  if (!settings) return null
  const d = settings.display
  const scripture = layouts.filter((l) => l.target === 'scripture')
  const notes = layouts.filter((l) => l.target === 'notes')

  return (
    <Card title="Browser display theme">
      {scripture.length > 0 ? (
        <SelectRow
          label="Scripture"
          desc="What a browser opening the URL above shows for scripture."
          value={d.scriptureLayoutId ?? scripture[0].id}
          options={scripture.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(scriptureLayoutId) => void patchSettings({ display: { scriptureLayoutId } })}
        />
      ) : (
        <NoteRow>No scripture theme is saved yet. Open the theme editor to make one.</NoteRow>
      )}
      {notes.length > 0 && (
        <SelectRow
          label="AI notes"
          desc="What a browser shows for sermon notes."
          value={d.notesLayoutId ?? notes[0].id}
          options={notes.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(notesLayoutId) => void patchSettings({ display: { notesLayoutId } })}
        />
      )}
      <SwitchRow
        label="Fade scripture transition"
        desc="Fades scripture between verses and when cleared, on every screen"
        checked={d.fadeScripture}
        onChange={(fadeScripture) => void patchSettings({ display: { fadeScripture } })}
      />
      <ActionRow
        label="Themes"
        desc="Make and edit themes, and choose which screens use each one."
        button="Open theme editor"
        title="Open the output theme editor"
        onClick={() => setOverlay({ layoutOpen: true })}
      />
    </Card>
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
