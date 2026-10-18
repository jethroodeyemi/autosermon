/**
 * The Stream screen: the switcher, its multiview, and the stream.
 *
 * Whichever switcher it is — this computer with its own cameras, or an ATEM
 * on the network — the page switches it the same way, through the stream
 * service, and so do the assistant and automatic switching. Go live sends
 * the stream from wherever the settings say: this computer, or the ATEM.
 */
import React, { useEffect, useMemo, useState } from 'react'
import type { AtemCommand, StreamSettings, StreamSourceKey } from '@shared/types'
import { useStore } from '@/store'
import { Button, ConfirmDialog, Dot, Spinner, cx, useToast } from '@/components/ui'
import { hms } from '@/lib/format'
import { feedKey } from '@/stream/feeds'
import { useFeeds, type FeedDevice } from './useFeeds'
import { AppMultiview, AtemMultiview } from './Multiview'
import { SwitcherPanel, type SwitcherActions } from './SwitcherPanel'
import { AtemSections, AutoSection } from './Inspector'
import css from './stream.module.css'

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const useTicking = (on: boolean): number => {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [on])
  return now
}

export const StreamScreen: React.FC = () => {
  const stream = useStore((s) => s.stream)
  // The stream's settings alone: a change anywhere else in the settings does not draw the page again.
  const s: StreamSettings | undefined = useStore((st) => st.settings?.stream)
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { push } = useToast()
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [busy, setBusy] = useState(false)

  // The stream window runs while this page is open: its cameras, and what automatic switching sees.
  useEffect(() => {
    void window.autosermon['stream:watch'](true)
    return () => void window.autosermon['stream:watch'](false)
  }, [])

  const devices = useMemo((): FeedDevice[] => {
    if (!s) return []
    if (s.switcher === 'app') return s.cameras.map((c) => ({ label: c.device, index: c.deviceIndex ?? 0 }))
    return s.atem.multiviewDevice ? [{ label: s.atem.multiviewDevice, index: s.atem.multiviewDeviceIndex ?? 0 }] : []
  }, [s])
  const feeds = useFeeds(devices)

  const status = stream?.status ?? 'idle'
  const live = status === 'live' || status === 'reconnecting'
  const now = useTicking(live)

  if (!stream || !s) {
    return (
      <div className={css.screen} style={{ display: 'grid', placeItems: 'center' }}>
        <Spinner />
      </div>
    )
  }

  const run = async (what: () => Promise<unknown>): Promise<void> => {
    try {
      await what()
    } catch (err) {
      push('error', errText(err))
    }
  }

  const act: SwitcherActions = {
    preview: (k: StreamSourceKey) => void run(() => window.autosermon['stream:preview'](k)),
    program: (k: StreamSourceKey) => void run(() => window.autosermon['stream:program'](k)),
    cut: () => void run(() => window.autosermon['stream:cut']()),
    transition: () => void run(() => window.autosermon['stream:transition']()),
    overlay: (on) => void run(() => window.autosermon['stream:setOverlay'](on)),
    atem: (cmd: AtemCommand) => void run(() => window.autosermon['atem:command'](cmd)),
    setTransition: (patch) => void run(() => patchSettings({ stream: { transition: patch } }))
  }

  const goLive = async (): Promise<void> => {
    if (!s.hasKey) {
      push('warn', 'Add the stream key first.')
      setSettingsPage('stream')
      return
    }
    setBusy(true)
    await run(() => window.autosermon['stream:start']())
    setBusy(false)
  }

  const atem = stream.atem
  const isAtem = s.switcher === 'atem'
  const sending = status !== 'idle'
  const health = stream.health
  const elapsed = stream.startedAt ? Math.max(0, Math.round((now - stream.startedAt) / 1000)) : 0
  const missing = Object.entries(stream.engine.devices).filter(([, v]) => v !== 'ok')

  return (
    <div className={css.screen} data-stream-status={status}>
      <div className={css.header}>
        <span className={css.title}>Stream</span>
        <span className={css.switcherName} data-switcher-status={isAtem ? atem.status : 'app'}>
          {isAtem ? (
            <>
              <Dot color={atem.status === 'connected' ? 'var(--success)' : atem.status === 'off' ? 'var(--fg-ghost)' : 'var(--warning)'} pulse={atem.status === 'connecting'} />
              {atem.status === 'connected' ? `${atem.model} · ${atem.firmware}` : atem.status === 'off' ? 'ATEM not connected' : atem.status === 'lost' ? 'Connection lost' : 'Connecting…'}
              {atem.status === 'off' ? (
                <Button size="sm" disabled={!s.atem.address} title={s.atem.address ? undefined : 'Enter its address in Settings → Stream'} onClick={() => void run(() => window.autosermon['atem:connect']())}>
                  Connect
                </Button>
              ) : (
                <Button size="sm" onClick={() => void run(() => window.autosermon['atem:disconnect']())}>
                  Disconnect
                </Button>
              )}
            </>
          ) : (
            'This computer'
          )}
        </span>
        <span className={css.spacer} />
        {sending && (
          <span className={cx(css.health, status === 'reconnecting' && css.healthWarn)} data-health="">
            {status === 'starting'
              ? stream.ffmpeg.state === 'installing'
                ? `Starting… ${stream.ffmpeg.percent}%`
                : 'Starting…'
              : status === 'reconnecting'
                ? `Reconnecting… · ${hms(elapsed)}`
                : status === 'stopping'
                  ? 'Ending…'
                  : `${hms(elapsed)} · ${((health?.kbps ?? 0) / 1000).toFixed(1)} Mb/s · ${Math.round(health?.fps ?? 0)} fps`}
          </span>
        )}
        {sending ? (
          <Button className={css.liveBtn} variant="danger" disabled={status === 'stopping'} onClick={() => setConfirmEnd(true)}>
            End stream
          </Button>
        ) : (
          <Button className={css.liveBtn} variant="primary" disabled={busy} onClick={() => void goLive()}>
            {busy ? 'Starting…' : 'Go live'}
          </Button>
        )}
        <Button size="sm" onClick={() => setSettingsPage('stream')}>
          Settings…
        </Button>
      </div>

      <div className={css.body}>
        <div className={css.main}>
          {stream.error && status !== 'live' && <div className={cx(css.notice, css.noticeBad)}>{stream.error}</div>}
          {isAtem && atem.error && <div className={cx(css.notice, css.noticeWarn)}>{atem.error}</div>}
          {missing.length > 0 && (
            <div className={cx(css.notice, css.noticeWarn)}>
              {missing.map(([label, v]) => `${label} is ${v === 'missing' ? 'not plugged in' : 'not answering'}`).join(' · ')}
            </div>
          )}
          {!isAtem && s.cameras.length === 0 && (
            <div className={css.notice}>
              No cameras
              <span className={css.spacer} />
              <Button size="sm" onClick={() => setSettingsPage('stream', 'Switcher')}>
                Add cameras…
              </Button>
            </div>
          )}
          {isAtem ? (
            <AtemMultiview
              state={stream}
              feed={s.atem.multiviewDevice ? feeds.get(feedKey(s.atem.multiviewDevice, s.atem.multiviewDeviceIndex ?? 0)) : undefined}
              hasDevice={!!s.atem.multiviewDevice}
              onPreview={act.preview}
              onProgram={act.program}
            />
          ) : (
            <AppMultiview state={stream} settings={s} feeds={feeds} onPreview={act.preview} onProgram={act.program} />
          )}
          <SwitcherPanel state={stream} settings={s} act={act} />
        </div>
        <aside className={css.inspector}>
          <div className={css.inspectorBody}>
            <AutoSection
              state={stream}
              settings={s}
              onMode={(mode) => void run(() => window.autosermon['stream:setAutoMode'](mode))}
              onTake={() => void run(() => window.autosermon['stream:take']())}
              onRules={() => setSettingsPage('stream', 'Automatic switching')}
            />
            {isAtem && <AtemSections state={stream} act={act.atem} />}
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmEnd}
        title="End the stream?"
        confirmLabel="End stream"
        danger
        onClose={() => setConfirmEnd(false)}
        onConfirm={() => void run(() => window.autosermon['stream:stop']())}
      />
    </div>
  )
}
