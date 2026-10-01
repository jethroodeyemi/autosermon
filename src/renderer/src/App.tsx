/**
 * Application shell: header, screen routing, global overlays and hotkeys.
 */
import React, { useEffect } from 'react'
import { useStore } from '@/store'
import { AppHeader } from '@/components/AppHeader'
import { TitleBar } from '@/components/TitleBar'
import { isMac } from '@/lib/chord'
import { ServiceScreen } from '@/screens/service/ServiceScreen'
import { BibleScreen } from '@/screens/bible/BibleScreen'
import { TimerScreen } from '@/screens/timer/TimerScreen'
import { RecorderScreen } from '@/screens/recorder/RecorderScreen'
import { SettingsScreen } from '@/screens/settings/SettingsScreen'
import { OverlayEditor, SlideEditor } from '@/overlays/SlideEditor'
import { LayoutEditor } from '@/overlays/LayoutEditor'
import { StageLayoutEditor } from '@/overlays/StageLayoutEditor'
import { AssistantDrawer } from '@/overlays/AssistantDrawer'
import { CommandPalette } from '@/overlays/CommandPalette'
import { TranslationsModal } from '@/overlays/TranslationsModal'
import { MediaModal } from '@/overlays/MediaModal'
import { QuickImportModal } from '@/overlays/QuickImportModal'
import { TranscriptHistoryModal } from '@/overlays/TranscriptHistoryModal'
import { CompareModal } from '@/overlays/CompareModal'
import { ShortcutsModal } from '@/overlays/ShortcutsModal'
import { AddSlideDialog } from '@/overlays/AddSlideDialog'
import { QuickEditModal } from '@/overlays/QuickEditModal'
import { OnboardingModal } from '@/overlays/OnboardingModal'
import { ProductTour } from '@/overlays/ProductTour'
import { WhatsNewModal } from '@/overlays/WhatsNewModal'
import { useHotkeys } from '@/hooks/useHotkeys'
import { useMidi } from '@/hooks/useMidi'
import { useMainEvents } from '@/hooks/useMainEvents'
import { CaptureProvider } from '@/screens/recorder/CaptureProvider'
import { Spinner, ToastProvider } from '@/components/ui'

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

const ScreenBody: React.FC = () => {
  const screen = useStore((s) => s.screen)
  const features = useStore((s) => s.settings?.features)

  switch (screen) {
    case 'service':
      return features?.slides === false ? <Disabled name="Presentation" /> : <ServiceScreen />
    case 'verses':
      return features?.bible === false ? <Disabled name="Bible" /> : <BibleScreen />
    case 'timer':
      return features?.timer === false ? <Disabled name="Timer" /> : <TimerScreen />
    case 'recorder':
      return features?.recorder === false ? <Disabled name="Recorder" /> : <RecorderScreen />
    case 'settings':
      return <SettingsScreen />
    default:
      return <ServiceScreen />
  }
}

const Disabled: React.FC<{ name: string }> = ({ name }) => {
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  return (
    <div style={{ flex: 1, display: 'grid', placeItems: 'center', color: 'var(--fg-subtle)', gap: 12 }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ margin: 0 }}>The {name} workspace is turned off</p>
        <button
          type="button"
          onClick={() => setSettingsPage('features')}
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
  <div style={{ height: '100%', display: 'grid', placeItems: 'center', gap: 12 }}>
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
  const ready = useStore((s) => s.ready)
  const bootError = useStore((s) => s.bootError)
  const boot = useStore((s) => s.boot)
  const settings = useStore((s) => s.settings)
  const setOverlay = useStore((s) => s.setOverlay)

  useEffect(() => {
    void boot()
  }, [boot])

  useMainEvents()
  useHotkeys()
  useMidi()

  // Apply the light/dark preference to the document root.
  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.ui.theme
  }, [settings?.ui.theme]) // eslint-disable-line react-hooks/exhaustive-deps

  // First run: show the guided walkthrough once.
  useEffect(() => {
    if (settings && !settings.ui.onboardingDone) setOverlay({ onboardingOpen: true })
  }, [settings?.ui.onboardingDone]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) {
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

      <AssistantDrawer />
      <SlideEditor />
      <OverlayEditor />
      <LayoutEditor />
      <StageLayoutEditor />
      <CommandPalette />
      <TranslationsModal />
      <MediaModal />
      <QuickImportModal />
      <TranscriptHistoryModal />
      <CompareModal />
      <ShortcutsModal />
      <QuickEditModal />
      <AddSlideDialog />
      <OnboardingModal />
      <ProductTour />
      <WhatsNewModal />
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
      <AppInner />
    </CaptureProvider>
  </ToastProvider>
)
