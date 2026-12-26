/**
 * Outputs.
 *
 * Monitors are the real Electron display list, and the web display really starts
 * and stops the local server.
 */
import { tr, trx } from '@shared/i18n'
import React, { useState } from 'react'
import type { DisplayInfo } from '@shared/types'
import { serverNeededBesidesDisplay } from '@shared/web-display'
import { useEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Badge, Button, Card, Empty, Row, useToast } from '@/components/ui'
import { ThemeSelect } from '@/components/ThemePicker'
import { notesThemeOf, scriptureThemeOf } from '@shared/scripture-themes'
import { isAudienceOutput } from '@shared/stage'
import { OutputsCard } from './OutputsCard'
import { LooksCard } from './LooksCard'
import {
  InfoRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  PageTabs,
  SelectRow,
  Stack,
  SwitchRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'
import c from '../settings.module.css'

const TABS = ['Screens', 'Web display']

export const DisplayPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="display" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Web display' ? <WebTab /> : <ScreensTab />}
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
      <Card title={tr('Output')}>
        <SwitchRow
          label={tr('Screens on at launch')}
          checked={settings.display.outputOnLaunch !== false}
          onChange={(outputOnLaunch) => void patchSettings({ display: { outputOnLaunch } })}
        />
      </Card>
      <Card title={tr('Automatic slides')}>
        <NumberRow
          label={tr('Clear after')}
          desc={tr('0 is off')}
          value={seconds}
          min={0}
          max={3600}
          right={<span style={{ color: 'var(--fg-muted)', fontSize: 12 }}>{seconds > 0 ? tr('seconds') : tr('off')}</span>}
          onCommit={(autoClearSeconds) => void patchSettings({ display: { autoClearSeconds } })}
        />
      </Card>
      {/*
        Larger videos play from a lighter copy (main/services/media-playback.ts):
        a 4K file on two screens stalls the graphics card. 720p is for a
        computer that struggles with 1080p. Huge pictures show from a lighter
        copy too, and Original turns both off.
      */}
      <Card title={tr('Video')}>
        <SelectRow
          label={tr('Playback size')}
          value={settings.display.videoPlayback ?? 'auto'}
          options={[
            { value: 'auto', label: '1080p' },
            { value: '720', label: tr('720p (slower computers)') },
            { value: 'original', label: tr('Original') }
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
 * The themes every screen sets verses and AI notes in unless its look names
 * its own (Looks, below).
 *
 * These sat on the Web display tab as "Browser display theme", but the browser
 * takes its look from the screen it mirrors, and these two ids are the
 * fallback for every screen in the room without a theme attached. Here, above
 * the screens, is where they apply. Any theme can be one, chosen from its
 * category; it is edited in the theme editor like any other.
 */
const DefaultThemeCard: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const themes = useStore((s) => s.themes)
  if (!settings) return null
  const d = settings.display

  return (
    <Card title={tr('Default themes')} desc={tr('For screens without their own')}>
      <Row label={tr('Scripture')}>
        <ThemeSelect
          value={scriptureThemeOf(themes, d.scriptureLayoutId).id}
          all
          aria-label={tr('Default scripture theme')}
          data-default-theme="scripture"
          style={{ width: 220 }}
          onChange={(scriptureLayoutId) => void patchSettings({ display: { scriptureLayoutId } })}
        />
      </Row>
      <Row label={tr('AI notes')}>
        <ThemeSelect
          value={notesThemeOf(themes, d.notesLayoutId).id}
          all
          aria-label={tr('Default AI notes theme')}
          data-default-theme="notes"
          style={{ width: 220 }}
          onChange={(notesLayoutId) => void patchSettings({ display: { notesLayoutId } })}
        />
      </Row>
    </Card>
  )
}

/* ---------------------------------------------------------- web display */

const WebTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const server = useStore((s) => s.server)
  const refreshServer = useStore((s) => s.refreshServer)
  const { push } = useToast()
  const [busy, setBusy] = useState(false)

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
          push('error', tr('The local server could not start; check the port in Settings → Network.'))
          await patchSettings({ display: { web: { enabled: false } } })
          return
        }
        push('success', tr('Web display started.'))
      } else if (serverStillNeeded) {
        await refreshServer()
        push('info', tr('Web display stopped.'))
      } else {
        await window.autosermon['server:stop']()
        await refreshServer()
        push('info', tr('Local server stopped.'))
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      push('error', enabled ? tr('Could not start the server. {reason}', { reason }) : tr('Could not stop the server. {reason}', { reason }))
      await patchSettings({ display: { web: { enabled: !enabled } } })
    } finally {
      setBusy(false)
    }
  }

  const copy = async (): Promise<void> => {
    if (!url) return
    await window.autosermon['system:clipboardWrite'](url)
    push('success', tr('URL copied.'))
  }

  return (
    <Stack>
      <Card title={tr('Web display')}>
        {!webGate.allowed && <LockNote gate={webGate} />}
        <SwitchRow
          label={tr('Web display')}
          desc={tr('Shows the audience screen in a browser')}
          checked={web.enabled}
          disabled={busy || !webGate.allowed}
          onChange={(next) => void toggle(next)}
          title={webGate.allowed ? undefined : webGate.message}
        />
        {web.enabled && url ? (
          <InfoRow
            label="URL"
            value={url}
            right={
              <>
                <Button size="sm" onClick={() => void copy()}>
                  {tr('Copy')}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void window.autosermon['app:openExternal'](url)}
                  title={tr('Open in browser')}
                >
                  {trx('verb', 'Open')}
                </Button>
              </>
            }
          />
        ) : web.enabled ? (
          // On, with the server stopped from Settings → Network.
          <NoteRow
            tone="warn"
            right={
              <Button size="sm" disabled={busy} onClick={() => void toggle(true)}>
                {tr('Start server')}
              </Button>
            }
          >
            {tr('Local server is stopped')}
          </NoteRow>
        ) : null}
        <SelectRow
          label={tr('Screen')}
          value={web.outputId ?? ''}
          options={[
            { value: '', label: tr('First active screen') },
            // Audience screens: the browser paints the program, not a stage layout.
            ...outputs.filter((o) => isAudienceOutput(o) || o.id === web.outputId).map((o) => ({ value: o.id, label: o.name }))
          ]}
          onChange={(outputId) => void patchSettings({ display: { web: { outputId: outputId || null } } })}
        />
      </Card>
    </Stack>
  )
}
