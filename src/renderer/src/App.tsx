/**
 * Application shell: header, screen routing, global overlays and hotkeys.
 */
import React, { Suspense, useEffect, useRef } from 'react'
import { useStore } from '@/store'
import { AppHeader } from '@/components/AppHeader'
import { TitleBar } from '@/components/TitleBar'
import { isMac } from '@/lib/chord'
import { syncMacLights } from '@/lib/macLights'
import { ServiceScreen } from '@/screens/service/ServiceScreen'
import { RightRailHost } from '@/screens/service/RightRail'
import { MediaDockHost } from '@/screens/service/MediaDock'
import { BibleScreen } from '@/screens/bible/BibleScreen'
import { lazyWithPreload, preloadLazy } from '@/lib/lazy'
import { AssistantDrawer } from '@/overlays/AssistantDrawer'
import { CommandPalette } from '@/overlays/CommandPalette'
import { TranslationsModal } from '@/overlays/TranslationsModal'
import { MediaModal } from '@/overlays/MediaModal'
import { ImportDialog } from '@/overlays/ImportDialog'
import { QuickImportModal } from '@/overlays/QuickImportModal'
import { QuickTimerModal } from '@/overlays/QuickTimerModal'
import { BackUpModal } from '@/overlays/BackUpModal'
import { DraftRecoveryModal } from '@/overlays/DraftRecoveryModal'
import { TranscriptHistoryModal } from '@/overlays/TranscriptHistoryModal'
import { CompareModal } from '@/overlays/CompareModal'
import { ShortcutsModal } from '@/overlays/ShortcutsModal'
import { AddSlideDialog } from '@/overlays/AddSlideDialog'
import { QuickEditModal } from '@/overlays/QuickEditModal'
import { OnboardingModal } from '@/overlays/OnboardingModal'
import { ProductTour } from '@/overlays/ProductTour'
import { WhatsNewModal } from '@/overlays/WhatsNewModal'
import { AutoFraming } from '@/framing/AutoFraming'
import { useHotkeys } from '@/hooks/useHotkeys'
import { ProgramSound } from '@/components/ProgramSound'
import { useMidi } from '@/hooks/useMidi'
import { useMainEvents } from '@/hooks/useMainEvents'
import { useUpdateAtLaunch } from '@/hooks/useUpdateAtLaunch'
import { CaptureProvider } from '@/screens/recorder/CaptureProvider'
import { Spinner, ToastProvider } from '@/components/ui'

/*
 * Split out of the first script: the screens and editors a session may never
 * open. They load once the app is idle (preloadLazy), and render as ordinary
 * components from then on. Presentation and Bible, the screens the app opens
 * on, stay in it.
 */
const ScheduleScreen = lazyWithPreload(async () => ({
  default: (await import('@/screens/schedule/ScheduleScreen')).ScheduleScreen as React.FC
}))
const RecorderScreen = lazyWithPreload(async () => ({
  default: (await import('@/screens/recorder/RecorderScreen')).RecorderScreen as React.FC
}))
const StreamScreen = lazyWithPreload(async () => ({
  default: (await import('@/screens/stream/StreamScreen')).StreamScreen as React.FC
}))
const SettingsScreen = lazyWithPreload(async () => ({
  default: (await import('@/screens/settings/SettingsScreen')).SettingsScreen as React.FC
}))
const SlideEditorView = lazyWithPreload(async () => ({
  default: (await import('@/overlays/SlideEditor')).SlideEditor as React.FC
}))
const OverlayEditorView = lazyWithPreload(async () => ({
  default: (await import('@/overlays/SlideEditor')).OverlayEditor as React.FC
}))
const StageLayoutEditorView = lazyWithPreload(async () => ({
  default: (await import('@/overlays/StageLayoutEditor')).StageLayoutEditor as React.FC
}))
const ReflowEditorView = lazyWithPreload(async () => ({
  default: (await import('@/overlays/reflow/ReflowEditor')).ReflowEditor as React.FC
}))

/** The editors, put on the page only while open: a closed one has no code to fetch. */
const SlideEditor: React.FC = () => (useStore((s) => s.editorOpen) ? <SlideEditorView /> : null)
const OverlayEditor: React.FC = () => (useStore((s) => s.overlayEditor !== null) ? <OverlayEditorView /> : null)
const StageLayoutEditor: React.FC = () => (useStore((s) => s.stageEditor !== null) ? <StageLayoutEditorView /> : null)
const ReflowEditor: React.FC = () => (useStore((s) => s.reflow !== null) ? <ReflowEditorView /> : null)

const Screens: React.FC = () => {
  const screen = useStore((s) => s.screen)
  return (
    <main
      data-screen={screen}
      style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}
    >
      <ScreenBody />
    </main>
  )
}

/** Never settles. A page that throws it is hidden as it stands and not rendered again until it stops (Freeze). */
const NEVER = new Promise<never>(() => undefined)

/**
 * A page kept as it is while another one shows.
 *
 * Inside its own Suspense, a page that throws a promise that never settles is
 * hidden with its DOM and state intact and is not re-rendered; its layout
 * effects run again when it comes back (react-freeze's way, for React 18,
 * which has no <Activity>). The right column it holds goes to the page that
 * shows and comes back with it, as when the page was rebuilt.
 */
const Freeze: React.FC<{ frozen: boolean; children: React.ReactNode }> = ({ frozen, children }) => {
  if (frozen) throw NEVER
  return <>{children}</>
}

/*
 * The one element Presentation is drawn from, made once. A new one on every
 * switch of page drew the whole screen again as it came back, though nothing
 * in it had changed; the same one lets what did not change stay as it is.
 */
const SERVICE_SCREEN = <ServiceScreen />

const ScreenBody: React.FC = () => {
  const screen = useStore((s) => s.screen)
  // The songs follow the window's first frame (store boot); Presentation waits for them.
  const libraryIn = useStore((s) => s.ready)
  /*
   * Presentation is kept, once opened, while another page shows.
   *
   * It was built again on every visit: a folder of 3,000 items, a deck's slide
   * pictures and the media dock's thumbnails each drawn and loaded afresh, which
   * on a MacBook took seconds and filled in piece by piece (8 Oct). Kept, it is
   * there as it was left.
   */
  const presentation = screen === 'service' || !OTHER_SCREENS.has(screen)
  const kept = useRef(false)
  if (presentation && libraryIn) kept.current = true
  const slidesOff = useStore((s) => s.settings?.features?.slides === false)
  // Whether the screen showing is switched off, as a yes or no: the features
  // object is new with every settings change, and this re-renders the screen.
  const off = useStore((s) => {
    const features = s.settings?.features
    if (!features) return false
    if (s.screen === 'service') return features.slides === false
    if (s.screen === 'verses') return features.bible === false
    if (s.screen === 'timer') return features.timer === false
    if (s.screen === 'recorder') return features.recorder === false
    if (s.screen === 'stream') return features.stream === false
    return false
  })

  const other = ((): React.ReactNode => {
    switch (screen) {
      case 'verses':
        return off ? <Disabled name="Bible" /> : <BibleScreen />
      case 'timer':
        return off ? <Disabled name="Schedule" /> : <ScheduleScreen />
      case 'recorder':
        return off ? <Disabled name="Recorder" /> : <RecorderScreen />
      case 'stream':
        return off ? <Disabled name="Stream" /> : <StreamScreen />
      case 'settings':
        return <SettingsScreen />
      default:
        return null
    }
  })()

  return (
    <>
      {/* The page showing comes first, so it is the first found of what both have (the left and right columns). */}
      {!presentation && other}
      {kept.current && !slidesOff && (
        <Suspense fallback={null}>
          <Freeze frozen={!presentation}>{SERVICE_SCREEN}</Freeze>
        </Suspense>
      )}
      {presentation && !libraryIn && !slidesOff && <Boot />}
      {presentation && slidesOff && <Disabled name="Presentation" />}
    </>
  )
}

/** The pages other than Presentation, which is the one any other name opens. */
const OTHER_SCREENS = new Set<string>(['verses', 'timer', 'recorder', 'stream', 'settings'])

const Disabled: React.FC<{ name: string }> = ({ name }) => {
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  return (
    <div style={{ flex: 1, display: 'grid', placeItems: 'center', color: 'var(--fg-subtle)', gap: 12 }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ margin: 0 }}>The {name} page is turned off</p>
        <button
          type="button"
          onClick={() => setSettingsPage('version')}
          style={{
            height: 30,
            padding: '0 12px',
            border: '1px solid var(--border-strong)',
            borderRadius: 6,
            background: 'transparent',
            color: 'var(--fg)',
            cursor: 'pointer'
          }}
        >
          Turn on in Settings
        </button>
      </div>
    </div>
  )
}

const Boot: React.FC = () => (
  <div style={{ height: '100%', flex: 1, minHeight: 0, display: 'grid', placeItems: 'center', gap: 12 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fg-subtle)', fontSize: 13 }}>
      <Spinner />
      Loading your library…
    </div>
  </div>
)

/**
 * A screen with the window's title bar above it, on Windows and Linux
 * (TitleBar.tsx): loading and a failed start too, so the window can still be
 * moved, and closed from its menu, before the library is in.
 */
const Framed: React.FC<React.PropsWithChildren> = ({ children }) => (
  <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden' }}>
    {!isMac && <TitleBar />}
    <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
  </div>
)

const AppInner: React.FC = () => {
  // The shell is drawn without waiting for the songs; Presentation waits for them on its own (ScreenBody).
  const shellReady = useStore((s) => s.shellReady)
  const ready = useStore((s) => s.ready)
  const bootError = useStore((s) => s.bootError)
  const boot = useStore((s) => s.boot)
  /*
   * The two settings this shell reads, not the whole object: everything in
   * the app hangs below this component, and each settings change used to
   * re-render all of it.
   */
  const theme = useStore((s) => s.settings?.ui.theme)
  const onboardingDone = useStore((s) => s.settings?.ui.onboardingDone)
  const setOverlay = useStore((s) => s.setOverlay)

  useEffect(() => {
    void boot()
  }, [boot])

  // Once the library is in and the first screen drawn, fetch the split-out screens and editors.
  useEffect(() => {
    if (ready) preloadLazy()
  }, [ready])

  useMainEvents()
  useHotkeys()
  useMidi()
  useUpdateAtLaunch()

  // Room for a Mac's window buttons in a window, none in full screen (lib/macLights).
  useEffect(() => {
    void syncMacLights()
  }, [])

  // Apply the light/dark preference to the document root.
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme
  }, [theme])

  // First run: show the guided walkthrough once.
  useEffect(() => {
    if (onboardingDone === false) setOverlay({ onboardingOpen: true })
  }, [onboardingDone]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!shellReady) {
    return (
      <Framed>
        <Boot />
      </Framed>
    )
  }

  if (bootError) {
    return (
      <Framed>
        <div style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 40 }}>
          <div style={{ maxWidth: 460, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h1 style={{ margin: 0, fontSize: 18 }}>AutoSermon could not start</h1>
            <p style={{ margin: 0, color: 'var(--fg-muted)', lineHeight: 1.6 }} className="pretty">
              {bootError}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: 32,
                border: '1px solid var(--inverted)',
                borderRadius: 6,
                background: 'var(--inverted)',
                color: 'var(--inverted-fg)',
                cursor: 'pointer',
                fontWeight: 500
              }}
            >
              Reload
            </button>
          </div>
        </div>
      </Framed>
    )
  }

  return (
    <div
      /*
       * No pixel floor here. Electron's own `minWidth` is the OUTER window
       * size, so the content area at the smallest allowed window is narrower
       * than it by the width of the frame — a CSS floor set to the same number
       * guarantees the shell is wider than the window it lives in, and the
       * whole app picks up a horizontal scrollbar with the right-hand controls
       * of every row pushed out of reach. The layout shrinks instead; the
       * panel minimums inside it are what actually stop it collapsing.
       */
      style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden' }}
    >
      {!isMac && <TitleBar />}
      <AppHeader />
      <Screens />
      {/* The right column and the media dock of the Presentation and Bible screens: one of each, for both (sharedPanel). */}
      <RightRailHost />
      <MediaDockHost />

      <AssistantDrawer />
      {/* Under the slide editor: the assistant can open that one over it. */}
      <ReflowEditor />
      <SlideEditor />
      <OverlayEditor />
      <StageLayoutEditor />
      <CommandPalette />
      <TranslationsModal />
      <MediaModal />
      <QuickImportModal />
      <ImportDialog />
      <QuickTimerModal />
      <BackUpModal />
      <DraftRecoveryModal />
      <TranscriptHistoryModal />
      <CompareModal />
      <ShortcutsModal />
      <QuickEditModal />
      <AddSlideDialog />
      <OnboardingModal />
      <ProductTour />
      <WhatsNewModal />
      {/* Follows the people in the video inputs with Auto framing on, for every window. */}
      <AutoFraming />
    </div>
  )
}

export const App: React.FC = () => (
  <ToastProvider>
    {/*
      Capture sits above the screens so a take survives leaving the Recorder
      tab — and so Shift+R, which works from anywhere, has a MediaRecorder to
      attach to. Started from another screen it used to write an empty file.
    */}
    <CaptureProvider>
      {/* The audio layer and a video input's sound play here, above the pages, on whichever is showing. */}
      <ProgramSound>
        <AppInner />
      </ProgramSound>
    </CaptureProvider>
  </ToastProvider>
)
