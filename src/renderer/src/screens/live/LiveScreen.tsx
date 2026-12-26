/**
 * The Live page: a switcher, and the recording and the stream made from it.
 *
 * It is laid out as an ATEM is worked: the multiview, the panel under it, and
 * the palettes with everything else there is to set beside them. The switcher
 * is this computer, with the video inputs from Settings → Inputs, or an ATEM
 * on the network; either way the page is the same, and so are the assistant's
 * actions and automatic switching. Recording and streaming take the same
 * picture and sound: what is on Program.
 */
import { tr, trx } from '@shared/i18n'
import { inFps, inMbps } from '@shared/units'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SwitcherCommand } from '@shared/switcher'
import type { StreamSettings, StreamState, VideoInput } from '@shared/types'
import { RESOLUTIONS } from '@shared/stream'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import { Button, ConfirmDialog, Dot, Spinner, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useDevices } from '@/hooks/useDevices'
import { useAssetResolver } from '@/lib/assets'
import { dialogOpen, fieldKeepsKey } from '@/lib/typing'
import { LivePicturesContext, type LivePictures } from '@/live/Composite'
import { cameraFeeds, type Feed, type WantedFeed } from '@/stream/feeds'
import { useFeeds } from '@/stream/useFeeds'
import { diskShown, type DiskSpace } from './disk'
import { defaultMicrophone, firstInputs, freeCameras, withCamera } from './firstInputs'
import { LiveContext, useLive, type Live, type PaletteId } from './live'
import { Multiview } from './Multiview'
import { timeLeft, useMinutesLeft, useRecording, useStreaming } from './output'
import { Panel } from './Panel'
import { Palettes, useOpenPalettes } from './palettes/Palettes'
import css from './live.module.css'

const PANELS = ['palettes']
const NO_VIDEO: VideoInput[] = []

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/* ------------------------------------------------------------- pictures */

/** The devices the page shows, each asked for as the stream window asks: the system opens it once, for both. */
const wantedFeeds = (stream: StreamSettings, video: readonly VideoInput[], fps: number): WantedFeed[] => {
  if (stream.switcher === 'app') return cameraFeeds(video, fps)
  const { multiviewDevice, multiviewDeviceIndex = 0, programDevice, programDeviceIndex = 0 } = stream.atem
  const size = { ...RESOLUTIONS['1080p'], fps }
  // The program is in the multiview; it is shown by itself where only it comes in.
  if (multiviewDevice) return [{ key: 'multiview', label: multiviewDevice, index: multiviewDeviceIndex, size }]
  return programDevice ? [{ key: 'program', label: programDevice, index: programDeviceIndex, size }] : []
}

/** What this computer's pictures are drawn from, as every screen gets it. */
const Pictures: React.FC<React.PropsWithChildren<{ feeds: ReadonlyMap<string, Feed>; video: readonly VideoInput[] }>> = ({ feeds, video, children }) => {
  const program = useStore((s) => s.program)
  const themes = useStore((s) => s.themes)
  const seconds = useStore((s) => s.timer.remaining)
  const active = useStore((s) => s.timer.running)
  const label = useStore((s) => s.timer.label) ?? undefined
  const resolveAsset = useAssetResolver()
  const pictures = useMemo(
    (): LivePictures => ({ feeds, inputs: video, program, themes, timer: { seconds, active, label }, resolveAsset, tell: true }),
    [feeds, video, program, themes, seconds, active, label, resolveAsset]
  )
  return <LivePicturesContext.Provider value={pictures}>{children}</LivePicturesContext.Provider>
}

/* --------------------------------------------------------------- header */

const ATEM_DOT: Record<string, string> = { connected: 'var(--success)', off: 'var(--fg-ghost)' }

/** Which switcher it is, chosen in Settings → Live, and an ATEM's connection. */
const SwitcherStatus: React.FC<{ live: Live }> = ({ live }) => {
  const { view, stream, run, settings } = live
  if (stream.switcher === 'app')
    return (
      <span className={css.status} data-switcher-status="app">
        {tr('This computer')}
      </span>
    )
  const { status } = view
  return (
    <span className={css.status} data-switcher-status={status}>
      <Dot color={ATEM_DOT[status] ?? 'var(--warning)'} pulse={status === 'connecting'} />
      <span>
        {status === 'connected'
          ? [view.model, view.firmware].filter(Boolean).join(' · ')
          : status === 'off'
            ? tr('ATEM not connected')
            : status === 'lost'
              ? tr('Connection lost')
              : tr('Connecting…')}
      </span>
      {status === 'off' &&
        (stream.atem.address ? (
          <Button size="sm" onClick={() => void run(() => window.autosermon['atem:connect']())}>
            {tr('Connect')}
          </Button>
        ) : (
          <Button size="sm" onClick={() => settings('Switcher')}>
            {tr('Set up…')}
          </Button>
        ))}
    </span>
  )
}

const RecordingBadge: React.FC<{ disk: DiskSpace | null }> = ({ disk }) => {
  const recording = useRecording()
  const left = timeLeft(useMinutesLeft(disk))
  return (
    <span className={css.counter} data-recording={recording.on ? (recording.paused ? 'paused' : 'on') : 'off'}>
      <span className={cx(css.badge, !recording.on && css.badgeIdle, recording.paused && css.badgeWarn)}>{tr('REC')}</span>
      {recording.on && <span>{recording.time}</span>}
      {left && <span className={css.muted}>{left}</span>}
    </span>
  )
}

const StreamBadge: React.FC<{ state: StreamState }> = ({ state }) => {
  const streaming = useStreaming()
  const { view } = useLive()
  const { status, health, ffmpeg } = state
  const text = ((): string => {
    if (streaming.atem) {
      const s = view.streaming
      if (!s || !streaming.on) return ''
      if (s.state === 'connecting') return tr('Starting…')
      if (s.state === 'stopping') return tr('Ending…')
      return `${streaming.time} · ${inMbps(s.kbps)}`
    }
    if (status === 'starting') return ffmpeg.state === 'installing' ? tr('Starting… {percent}%', { percent: ffmpeg.percent }) : tr('Starting…')
    if (status === 'stopping') return tr('Ending…')
    if (status === 'reconnecting') return `${tr('Reconnecting…')} · ${streaming.time}`
    if (status === 'live') return `${streaming.time} · ${inMbps(health?.kbps ?? 0)} · ${inFps(Math.round(health?.fps ?? 0))}`
    return ''
  })()
  return (
    <span className={css.counter}>
      <span className={cx(css.badge, !streaming.on && css.badgeIdle, streaming.on && (status === 'starting' || status === 'reconnecting') && css.badgeWarn)}>{tr('ON AIR')}</span>
      {text && <span data-health="">{text}</span>}
    </span>
  )
}

/* -------------------------------------------------------------- notices */

/** Whether the system lets the app use cameras; read again whenever the window comes back to the front. */
const useCameraAllowed = (): { allowed: boolean; ask: () => Promise<void> } => {
  const [allowed, setAllowed] = useState(true)
  useEffect(() => {
    const read = (): void => {
      window.autosermon['system:permissions']().then(
        (p) => setAllowed(p.camera !== 'denied'),
        () => undefined
      )
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [])
  const ask = async (): Promise<void> => {
    const p = await window.autosermon['system:requestPermission']('camera')
    setAllowed(p.camera !== 'denied')
  }
  return { allowed, ask }
}

const Notice: React.FC<React.PropsWithChildren<{ tone?: 'warn' | 'bad'; button?: string; onClick?: () => void }>> = ({ tone, button, onClick, children }) => (
  <div className={cx(css.notice, tone === 'warn' && css.noticeWarn, tone === 'bad' && css.noticeBad)} role="status">
    {children}
    {button && (
      <>
        <span className={css.spacer} />
        <Button size="sm" onClick={onClick}>
          {button}
        </Button>
      </>
    )}
  </div>
)

const Notices: React.FC<{ live: Live; cameras: number }> = ({ live, cameras }) => {
  const { state, view, stream, run } = live
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { allowed, ask } = useCameraAllowed()
  const own = stream.switcher === 'app'
  const missing = Object.entries(state.engine.devices).filter(([, v]) => v !== 'ok')
  return (
    <>
      {state.error && state.status !== 'live' && <Notice tone="bad">{state.error}</Notice>}
      {!own && view.error && <Notice tone="warn">{view.error}</Notice>}
      {!allowed && (
        <Notice tone="warn" button={tr('Allow…')} onClick={() => void run(ask)}>
          {tr('Camera access is off')}
        </Notice>
      )}
      {allowed && missing.length > 0 && (
        <Notice tone="warn">{missing.map(([label, v]) => v === 'missing' ? tr('{name} is not connected', { name: label }) : tr('{name} is not answering', { name: label })).join(' · ')}</Notice>
      )}
      {allowed && own && cameras === 0 && (
        <Notice button={tr('Inputs…')} onClick={() => setSettingsPage('inputs', 'Video')}>
          {tr('No cameras')}
        </Notice>
      )}
    </>
  )
}

/* ------------------------------------------------------------- the keys */

/** 1 to 9, and 0 for the tenth, as an ATEM's software has them: the key's place on the keyboard, whatever the layout prints there. */
const inputOf = (e: KeyboardEvent): number | null => {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1]
  return digit === undefined ? null : digit === '0' ? 9 : Number(digit) - 1
}

/** A number for Preview, with Ctrl to cut it to air, Space for Cut and Enter for Auto. */
const useSwitcherKeys = (live: Live | null): void => {
  const now = useRef(live)
  now.current = live
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const l = now.current
      // A key the app has a use for already, one typed in a box, and one for a dialog or a focused button are not the switcher's.
      if (!l || l.off || e.defaultPrevented || e.repeat || e.altKey || e.shiftKey || fieldKeepsKey(e) || dialogOpen()) return
      const onButton = (e.target as Element | null)?.closest?.('button, a, [role="menu"]') != null
      const program = e.ctrlKey || e.metaKey
      const at = inputOf(e)
      const command = ((): SwitcherCommand | null => {
        if (at !== null) {
          const source = l.view.sources.filter((s) => s.kind === 'input')[at]
          return source ? { kind: program ? 'program' : 'preview', source: source.key } : null
        }
        if (program || onButton || !l.view.preview) return null
        return e.code === 'Space' ? { kind: 'cut' } : e.key === 'Enter' ? { kind: 'auto' } : null
      })()
      if (!command) return
      e.preventDefault()
      l.act(command)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * The mouse leaves no focus behind: Space and Enter stay Cut and Auto after a
 * palette's button or list has been used, rather than pressing it again. Tab
 * still goes on from there, and moved to with the keyboard, a control keeps
 * its keys.
 */
const useNoFocusFromMouse = (): Pick<React.HTMLAttributes<HTMLElement>, 'onPointerDownCapture' | 'onKeyDownCapture' | 'onClick' | 'onChange'> => {
  const mouse = useRef(false)
  const leave = (el: Element | null): void => {
    if (el instanceof HTMLElement && el === document.activeElement) el.blur()
  }
  return {
    onPointerDownCapture: () => void (mouse.current = true),
    onKeyDownCapture: () => void (mouse.current = false),
    onClick: (e) => {
      if (mouse.current) leave((e.target as Element).closest('button'))
    },
    onChange: (e) => {
      if (mouse.current && e.target instanceof HTMLSelectElement) leave(e.target)
    }
  }
}

/* ------------------------------------------------------------- the page */

export const LiveScreen: React.FC = () => {
  const state = useStore((s) => s.stream)
  // The page's own settings alone: a change anywhere else in them does not draw it again.
  const stream = useStore((s) => s.settings?.stream)
  const video = useStore((s) => s.settings?.inputs?.video) ?? NO_VIDEO
  if (!state || !stream) {
    return (
      <div className={css.screen} style={{ display: 'grid', placeItems: 'center' }}>
        <Spinner />
      </div>
    )
  }
  return <Page state={state} stream={stream} video={video} />
}

const Page: React.FC<{ state: StreamState; stream: StreamSettings; video: VideoInput[] }> = ({ state, stream, video }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const panels = useStore((s) => s.settings?.panels)
  const savePanelSizes = useStore((s) => s.savePanelSizes)
  const sizes = useLocalPanelSizes('live', panels, savePanelSizes, PANELS)
  const recorder = useStore((s) => s.recorder)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [camera, setCamera] = useState<string | null>(null)
  const [disk, setDisk] = useState<DiskSpace | null>(null)
  const palettes = useOpenPalettes()
  const view = state.switcher

  // The stream window runs while this page is open: its cameras, its sound, and what automatic switching sees.
  useEffect(() => {
    void window.autosermon['stream:watch'](true)
    return () => void window.autosermon['stream:watch'](false)
  }, [])

  const feeds = useFeeds(wantedFeeds(stream, video, state.run?.fps ?? stream.fps))

  // What the disk has left, for the folder as it is set now, and as other things fill it.
  const folder = useStore((s) => s.settings?.recorder.outputFolder)
  useEffect(() => {
    let gone = false
    const read = (): void => {
      window.autosermon['system:disk']().then(
        (d) => !gone && setDisk(d.total > 0 ? d : null),
        () => undefined
      )
    }
    read()
    const t = setInterval(read, 30_000)
    return () => {
      gone = true
      clearInterval(t)
    }
  }, [folder])

  /* The cameras and microphone there are, the first time. */
  const { cameras } = useDevices()
  useEffect(() => {
    if (stream.switcher !== 'app' || stream.inputsAdded || cameras.length === 0) return
    void (async () => {
      const microphone = await defaultMicrophone().catch(() => null)
      const now = useStore.getState().settings
      if (!now || now.stream.inputsAdded) return
      const inputs = firstInputs(now.inputs, cameras, microphone)
      await patchSettings({ ...(inputs ? { inputs } : {}), stream: { inputsAdded: true } })
    })().catch(() => undefined)
  }, [cameras, stream.switcher, stream.inputsAdded, patchSettings])

  const run = useCallback(
    async (what: () => Promise<unknown>): Promise<void> => {
      try {
        await what()
      } catch (err) {
        push('error', errText(err))
      }
    },
    [push]
  )
  const act = useCallback((command: SwitcherCommand) => void run(() => window.autosermon['stream:command'](command)), [run])
  const settings = useCallback((tab?: string) => setSettingsPage('live', tab), [setSettingsPage])
  const [shown, setShown] = useState<{ id: PaletteId } | null>(null)
  const openPalette = palettes.show
  const show = useCallback(
    (id: PaletteId) => {
      openPalette(id)
      setShown({ id })
    },
    [openPalette]
  )

  const off = view.kind === 'atem' && view.status !== 'connected'
  const live = useMemo(
    (): Live => ({ state, view, stream, off, act, run, camera, pickCamera: setCamera, show, settings }),
    [state, view, stream, off, act, run, camera, show, settings]
  )
  useSwitcherKeys(live)
  const quiet = useNoFocusFromMouse()

  const onRecord = (on: boolean): void => {
    const making = view.kind === 'atem' && useStore.getState().settings?.recorder.where === 'atem' ? view.recording !== null && view.recording.state !== 'idle' : recorder.video.state !== 'idle' || recorder.audio.state !== 'idle'
    if (on !== making) void run(() => window.autosermon[on ? 'recorder:start' : 'recorder:stop']())
  }
  const onStream = (on: boolean): void => {
    const atem = view.kind === 'atem' && stream.sender === 'atem'
    const sending = atem ? view.streaming !== null && view.streaming.state !== 'idle' : state.status !== 'idle'
    if (on === sending) return
    if (!on) return setConfirmEnd(true)
    if (!stream.hasKey) {
      push('warn', tr('Add the stream key first'))
      return settings('Streaming')
    }
    void run(() => window.autosermon['stream:start']())
  }
  const onEmpty = (e: React.MouseEvent): void => {
    const free = freeCameras(cameras, video)
    openAt(e, [
      ...free.map(
        (c): MenuItemSpec => ({ label: c.label, onSelect: () => void run(() => patchSettings({ inputs: { video: withCamera(video, c) }, stream: { inputsAdded: true } })) })
      ),
      ...(free.length > 0 ? [{ sep: true } as MenuItemSpec] : []),
      { label: tr('Inputs…'), onSelect: () => setSettingsPage('inputs', 'Video') }
    ])
  }

  const space = diskShown(recorder, disk)
  return (
    <LiveContext.Provider value={live}>
      <Pictures feeds={feeds} video={video}>
        <div className={css.screen} data-stream-status={state.status} {...quiet}>
          <div className={css.header}>
            <span className={css.title}>{trx('page', 'Live')}</span>
            <SwitcherStatus live={live} />
            <span className={css.spacer} />
            <RecordingBadge disk={space} />
            <StreamBadge state={state} />
            <Button size="sm" onClick={() => settings()}>
              {tr('Settings…')}
            </Button>
          </div>
          <PanelGroup
            id="live"
            style={{ flex: 1, minHeight: 0 }}
            panels={[
              { id: 'main', flex: true, minSize: 640 },
              { id: 'palettes', defaultSize: 300, minSize: 250, maxSize: 480 }
            ]}
            {...sizes}
          >
            <div className={css.main}>
              <Notices live={live} cameras={video.length} />
              <Multiview feeds={feeds} />
              <Panel onEmpty={onEmpty} onRecord={onRecord} onStream={onStream} />
            </div>
            <Palettes open={palettes.open} toggle={palettes.toggle} shown={shown} disk={space} onRecord={onRecord} onStream={onStream} />
          </PanelGroup>
          <ConfirmDialog
            open={confirmEnd}
            title={tr('End the stream?')}
            confirmLabel={tr('End stream')}
            danger
            onClose={() => setConfirmEnd(false)}
            onConfirm={() => void run(() => window.autosermon['stream:stop']())}
          />
          {menu}
        </div>
      </Pictures>
    </LiveContext.Provider>
  )
}
