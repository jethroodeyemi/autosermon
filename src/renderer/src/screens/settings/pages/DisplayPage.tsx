/**
 * Outputs.
 *
 * Monitors are the real Electron display list, and the web display really starts
 * and stops the local server.
 */
import React, { useState } from 'react'
import type { DisplayInfo } from '@shared/types'
import { serverNeededBesidesDisplay } from '@shared/web-display'
import { useEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Badge, Button, Card, Empty, useToast } from '@/components/ui'
import { OutputsCard } from './OutputsCard'
import { LooksCard } from './LooksCard'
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
      <Card title="Output">
        <SwitchRow
          label="Screens on at launch"
          desc="When a screen is on another monitor or is a placeholder"
          checked={settings.display.outputOnLaunch !== false}
          onChange={(outputOnLaunch) => void patchSettings({ display: { outputOnLaunch } })}
        />
      </Card>
      <Card title="Automatic slides">
        <NumberRow
          label="Clear after"
          desc="Clears auto-shown slides left unchanged; 0 turns it off"
          value={seconds}
          min={0}
          max={3600}
          right={<span style={{ color: 'var(--fg-muted)', fontSize: 12 }}>{seconds > 0 ? 'seconds' : 'off'}</span>}
          onCommit={(autoClearSeconds) => void patchSettings({ display: { autoClearSeconds } })}
        />
      </Card>
      {/*
        Larger videos play from a lighter copy (main/services/media-playback.ts):
        a 4K file on two screens stalls the graphics card. 720p is for a
        computer that struggles with 1080p. Huge pictures show from a lighter
        copy too, and Original turns both off.
      */}
      <Card title="Video">
        <SelectRow
          label="Playback size"
          desc="Large videos and pictures show from a lighter copy"
          value={settings.display.videoPlayback ?? 'auto'}
          options={[
            { value: 'auto', label: '1080p' },
            { value: '720', label: '720p (slower computers)' },
            { value: 'original', label: 'Original' }
          ]}
          onChange={(v) => void patchSettings({ display: { videoPlayback: v as 'auto' | '720' | 'original' } })}
        />
      </Card>
      <DefaultThemeCard />
      {/* Above the screens, for the reason Automatic slides is: after four of them it would be out of sight. */}
      <LooksCard />
      <OutputsCard />
    </Stack>
  )
}

/**
 * The output themes every screen uses unless it has its own.
 *
 * These sat on the Web display tab as "Browser display theme", but the browser
 * takes its look from the screen it mirrors, and these two ids are the
 * fallback for every screen in the room without a theme attached. Here, above
 * the screens, is where they apply. The "Fade scripture transition" switch that
 * sat with them is gone: each theme's own "Fade when content changes" decides
 * that, per screen.
 */
const DefaultThemeCard: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const layouts = useStore((s) => s.layouts)
  if (!settings) return null
  const d = settings.display
  const scripture = layouts.filter((l) => l.target === 'scripture')
  const notes = layouts.filter((l) => l.target === 'notes')

  return (
    <Card title="Default themes" desc="For screens without their own">
      {scripture.length > 0 ? (
        <SelectRow
          label="Scripture"
          value={d.scriptureLayoutId ?? scripture[0].id}
          options={scripture.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(scriptureLayoutId) => void patchSettings({ display: { scriptureLayoutId } })}
        />
      ) : (
        <NoteRow>No scripture themes yet</NoteRow>
      )}
      {notes.length > 0 && (
        <SelectRow
          label="AI notes"
          value={d.notesLayoutId ?? notes[0].id}
          options={notes.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(notesLayoutId) => void patchSettings({ display: { notesLayoutId } })}
        />
      )}
      {/*
        Always the default theme, never whatever screen's theme a right-click
        left behind: layoutOutputId is cleared here, not only set elsewhere.
      */}
      <ActionRow
        label="Theme editor"
        button="Open"
        onClick={() => setOverlay({ layoutOpen: true, layoutOutputId: null })}
      />
    </Card>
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
  const [portDirty, setPortDirty] = useState(false)

  const outputs = useStore((s) => s.program.outputs)
  const webGate = useEntitlement('webOutput')
  if (!settings) return <PageBusy />
  const web = settings.display.web
  const net = settings.network
  /*
   * Remote, Messages, the upload page, the API and sync all run on the same
   * server. Turning the Web display off must not take them down with it —
   * the switch says only "Show the audience screen in a browser".
   */
  const serverStillNeeded = serverNeededBesidesDisplay(net)
  // A URL built while stopped would be copied and opened, and never answer.
  const url = server.running
    ? server.displayUrl ?? (server.addresses[0] ? `http://${server.addresses[0]}:${server.port}/display` : null)
    : null

  const toggle = async (enabled: boolean): Promise<void> => {
    if (enabled && !webGate.allowed) {
      push('info', webGate.message)
      return
    }
    setBusy(true)
    try {
      await patchSettings({ display: { web: { enabled } } })
      if (enabled) {
        const now = await window.autosermon['server:start']()
        await refreshServer()
        // A refused port comes back as running:false rather than as a throw.
        if (!now.running) {
          push('error', 'The local server could not start; check the port in Settings → Network.')
          await patchSettings({ display: { web: { enabled: false } } })
          return
        }
        push('success', 'Web display started.')
      } else if (serverStillNeeded) {
        await refreshServer()
        push('info', 'Web display stopped.')
      } else {
        await window.autosermon['server:stop']()
        await refreshServer()
        push('info', 'Local server stopped.')
      }
    } catch (err) {
      push('error', `Could not ${enabled ? 'start' : 'stop'} the server. ${err instanceof Error ? err.message : String(err)}`)
      await patchSettings({ display: { web: { enabled: !enabled } } })
    } finally {
      setBusy(false)
    }
  }

  /*
   * The server row starts and stops the server, which is not a paid feature: the
   * remote, the messages page, uploads, the API and sync run on it. It went
   * through the Web display switch, so Free was told to upgrade to start a
   * server, and Standard had the display switched on as a side effect. Stopping
   * it does leave the display off, since there is then nothing to show.
   */
  const setServer = async (run: boolean): Promise<void> => {
    setBusy(true)
    try {
      if (!run && web.enabled) await patchSettings({ display: { web: { enabled: false } } })
      const now = run ? await window.autosermon['server:start']() : await window.autosermon['server:stop']()
      await refreshServer()
      if (run && !now.running) {
        push('error', 'The local server could not start; check the port in Settings → Network.')
        return
      }
      push(run ? 'success' : 'info', run ? 'Local server started.' : 'Local server stopped.')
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
          desc="Show the audience screen in a browser on your network"
          checked={web.enabled}
          disabled={busy || !webGate.allowed}
          onChange={(next) => void toggle(next)}
          title={webGate.allowed ? undefined : webGate.message}
        />
        <StatusRow
          label="Local server"
          desc={server.running ? `Port ${server.port}` : undefined}
          status={server.running ? 'Running' : 'Stopped'}
          tone={server.running ? 'ok' : 'idle'}
          busy={busy}
          button={server.running ? 'Stop' : 'Start'}
          onClick={() => void setServer(!server.running)}
          title={server.running ? 'Stop the local server' : 'Start the local server'}
        />
        {url ? (
          <InfoRow
            label="URL"
            value={url}
            right={
              <>
                <Button size="sm" onClick={() => void copy()}>
                  Copy
                </Button>
                <Button
                  size="sm"
                  onClick={() => void window.autosermon['app:openExternal'](url)}
                  title="Open in browser"
                >
                  Open
                </Button>
              </>
            }
          />
        ) : (
          <NoteRow>Start the server to get a URL</NoteRow>
        )}
        <SelectRow
          label="Mirrors"
          desc="Screen whose theme it follows"
          value={web.outputId ?? ''}
          options={[
            { value: '', label: 'First active screen' },
            // Audience screens: the browser paints the program, not a stage layout.
            ...outputs.filter((o) => o.role !== 'stage' || o.id === web.outputId).map((o) => ({ value: o.id, label: o.name }))
          ]}
          onChange={(outputId) => void patchSettings({ display: { web: { outputId: outputId || null } } })}
        />
        <NumberRow
          label="Port"
          desc="Shared with the local server and HTTP API"
          value={settings.network.port}
          min={1024}
          max={65535}
          onCommit={(port) => {
            void patchSettings({ network: { port } })
            if (server.running) setPortDirty(true)
          }}
          right={
            <Button size="sm" onClick={() => setSettingsPage('network')}>
              Network settings
            </Button>
          }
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
      <Card title="Timer">
        <SwitchRow
          label="Show timer"
          desc="Sets every screen at once; a screen's own switch can then differ"
          checked={timer.show}
          onChange={(show) => void patchSettings({ display: { timer: { show } } })}
        />
        <NumberRow
          label="Font size"
          desc="Digit height at 1920×1080"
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
