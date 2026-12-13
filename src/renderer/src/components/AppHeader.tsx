/**
 * The 48px application header: brand, primary nav, command palette trigger,
 * the Audience and Stage switches, upgrade and the account menu.
 */
import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { AutoService } from '@/components/AutoService'
import { UpdateButton } from '@/components/UpdateButton'
import { ThemesButton } from '@/components/ThemesButton'
import { LogoMark } from '@/components/LogoMark'
import { useStore, type Screen } from '@/store'
import { Button, Kbd, SearchIcon, useMenu, useToast } from '@/components/ui'
import { effectivePlan } from '@shared/entitlements'
import { isMac } from '@/lib/chord'
import { useHotkeyLabel } from '@/hooks/useHotkeyLabel'

const NAV: Array<{ id: Screen | 'assistant'; label: string; tip: string }> = [
  { id: 'verses', label: 'Bible', tip: 'Scripture search and detected verses' },
  { id: 'service', label: 'Presentation', tip: 'Playlists and slides' },
  { id: 'timer', label: 'Timer', tip: 'Countdown and schedule' },
  { id: 'recorder', label: 'Recorder', tip: 'Video and audio recording' },
  { id: 'stream', label: 'Stream', tip: 'Live stream and switcher' },
  { id: 'assistant', label: 'Assistant', tip: 'AI assistant' }
]

/*
 * The header's own controls read the store for themselves and take nothing
 * from it, so the header drawing again is no reason for them to.
 */
const Auto = React.memo(AutoService)
const Update = React.memo(UpdateButton)
const Themes = React.memo(ThemesButton)

/** A tip with its shortcut after it, where the shortcut is on. */
const withKey = (tip: string, key: string | null): string => (key ? `${tip} (${key})` : tip)

/** One kind of screen's switch in the header: filled while that kind is on. */
const ScreensSwitch: React.FC<{ tour: string; label: string; on: boolean; title: string; onToggle: () => void }> = ({
  tour,
  label,
  on,
  title,
  onToggle
}) => (
  <button
    type="button"
    className="no-drag"
    data-tour={tour}
    data-screens-switch={tour}
    aria-pressed={on}
    title={title}
    onClick={onToggle}
    style={{
      height: 32,
      display: 'flex',
      alignItems: 'center',
      padding: '0 12px',
      border: `1px solid ${on ? 'var(--inverted)' : 'var(--border-strong)'}`,
      borderRadius: 6,
      background: on ? 'var(--inverted)' : 'transparent',
      color: on ? 'var(--inverted-fg)' : 'var(--fg-muted)',
      fontSize: 13,
      fontWeight: 500,
      cursor: 'pointer'
    }}
  >
    {label}
  </button>
)

/*
 * What the header draws from, and no more. It took the whole program, the
 * settings and the account, so every slide click, every settings write and
 * every credit counted drew the header and everything in it again.
 */
export const AppHeader: React.FC = () => {
  const screen = useStore((s) => s.screen)
  const setScreen = useStore((s) => s.setScreen)
  const assistantOpen = useStore((s) => s.assistantOpen)
  const setOverlay = useStore((s) => s.setOverlay)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const live = useStore((s) => s.program.live)
  const stageLive = useStore((s) => s.program.stageLive)
  const blackout = useStore((s) => s.program.blackout)
  // Screens cut by a blackout of their own, by name; the program's own blackout cuts every lit one.
  const cutScreens = useStore(useShallow((s) => s.program.outputs.filter((o) => o.enabled && o.blackout).map((o) => o.name)))
  const setAudience = useStore((s) => s.setAudience)
  const setStage = useStore((s) => s.setStage)
  // Kept as the same object while no feature is switched (shareSettings).
  const features = useStore((s) => s.settings?.features)
  const theme = useStore((s) => s.settings?.ui.theme)
  const patchSettings = useStore((s) => s.patchSettings)
  const email = useStore((s) => s.account.email)
  const signedIn = useStore((s) => s.account.signedIn)
  // The plan's id and name rather than the plan: a tier from the live table
  // arrives as a new object with every account change, every credit included.
  const planId = useStore((s) => effectivePlan(s.account).id)
  const planName = useStore((s) => effectivePlan(s.account).name)
  const searchKey = useHotkeyLabel('slideSearch')
  const settingsKey = useHotkeyLabel('openSettings')
  const assistantKey = useHotkeyLabel('openAssistant')
  const { menu, openUnder } = useMenu()
  const { push } = useToast()

  /** Signing out is a main-process concern: it revokes and clears the token. */
  const signOut = async (): Promise<void> => {
    try {
      const next = await window.autosermon['account:signOut']()
      useStore.setState({ account: next })
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'Could not sign out.')
    }
  }

  const nav = NAV.filter((n) => {
    if (n.id === 'service') return features?.slides !== false
    if (n.id === 'verses') return features?.bible !== false
    if (n.id === 'timer') return features?.timer !== false
    if (n.id === 'recorder') return features?.recorder !== false
    if (n.id === 'stream') return features?.stream !== false
    return true
  })

  // Screens cut by a blackout: every lit one for the program's own, else those cut alone.
  const blackedOut = blackout ? ['all'] : cutScreens
  const endBlackout = async (): Promise<void> => {
    // The program as it is at the click, which the header does not otherwise follow.
    const program = useStore.getState().program
    try {
      if (program.blackout) await window.autosermon['program:blackout'](false)
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'Could not end the blackout.')
    }
    // Every blacked-out screen is tried, even where one fails: a single
    // missing output used to throw out of the loop and leave every output
    // after it still blacked out.
    const results = await Promise.allSettled(
      program.outputs
        .filter((o) => o.blackout)
        .map((o) => window.autosermon['program:updateOutput'](o.id, { blackout: false }))
    )
    const failed = results.filter((r) => r.status === 'rejected').length
    if (failed > 0) push('error', `Could not end the blackout on ${failed} screen${failed === 1 ? '' : 's'}.`)
  }
  const accountLabel = email?.[0]?.toUpperCase() ?? '?'

  return (
    <header
      /*
       * On a Mac the window's buttons sit in this header, so it is what moves
       * the window. On Windows and Linux the title bar row above does, and a
       * drag area here would also sit under every editor that opens over it,
       * turning a click on its Back button into a window drag (TitleBar.tsx).
       */
      className={isMac ? 'drag-region' : undefined}
      style={{
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        // A Mac's close, minimise and zoom buttons sit inside the header, at its left (windows.ts).
        // Clear of a Mac's window buttons in a window; not in full screen, where macOS hides them.
        padding: isMac ? '0 16px 0 max(16px, calc(8px + var(--mac-lights)))' : '0 16px',
        gap: 8,
        borderBottom: '1px solid var(--border)',
        background: 'var(--bg)'
      }}
    >
      <div
        title={`AutoSermon ${__APP_VERSION__}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          paddingRight: 12,
          marginRight: 4,
          borderRight: '1px solid var(--border-strong)',
          height: 24
        }}
      >
        <LogoMark size={18} style={{ color: 'var(--fg)' }} />
        <span style={{ fontWeight: 600, fontSize: 13, letterSpacing: '-.01em' }}>AutoSermon</span>
      </div>

      <nav className="no-drag" data-tour="nav" style={{ display: 'flex', alignItems: 'center', gap: 2, height: 40 }}>
        {nav.map((n) => {
          const active = n.id === 'assistant' ? assistantOpen : screen === n.id
          return (
            <button
              key={n.id}
              type="button"
              title={n.id === 'assistant' ? withKey(n.tip, assistantKey) : n.tip}
              onClick={() => (n.id === 'assistant' ? setOverlay({ assistantOpen: !assistantOpen }) : setScreen(n.id as Screen))}
              style={{
                position: 'relative',
                height: 40,
                padding: '0 12px',
                border: 0,
                background: 'transparent',
                color: active ? 'var(--fg)' : '#888',
                fontSize: 13,
                fontWeight: 500,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center'
              }}
            >
              {n.label}
              {active && (
                <span
                  style={{
                    position: 'absolute',
                    left: 12,
                    right: 12,
                    bottom: -1,
                    height: 2,
                    background: 'var(--fg)',
                    borderRadius: '2px 2px 0 0'
                  }}
                />
              )}
            </button>
          )
        })}
      </nav>

      {/*
        Next to the nav, because handing the service over is the one thing an
        operator does that is about the whole service rather than a screen.
      */}
      <Auto />

      <div className="spacer" />

      <Update />

      <Themes />

      <button
        type="button"
        className="no-drag"
        data-tour="search"
        title={withKey('Search library', searchKey)}
        onClick={() => setOverlay({ searchOpen: true })}
        style={{
          height: 32,
          width: 260,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 10px',
          border: '1px solid var(--border-strong)',
          borderRadius: 6,
          background: 'var(--surface)',
          color: 'var(--fg-subtle)',
          fontSize: 13,
          cursor: 'pointer'
        }}
      >
        <SearchIcon />
        <span className="truncate" style={{ flex: 1, textAlign: 'left' }}>
          Search songs, verses, slides…
        </span>
        {searchKey && <Kbd>{searchKey}</Kbd>}
      </button>

      {/*
        A blackout says so, here, where the operator looks when nothing they
        send reaches the screens — and one click ends it. A single screen's
        blackout lived only in Settings › Outputs, and the header read
        "Output on" over a black screen.
      */}
      {blackedOut.length > 0 && (
        <button
          type="button"
          className="no-drag"
          data-blackout-chip=""
          title="End blackout"
          onClick={() => void endBlackout()}
          style={{
            height: 32,
            display: 'flex',
            alignItems: 'center',
            padding: '0 12px',
            border: '1px solid var(--warning)',
            borderRadius: 6,
            background: 'transparent',
            color: 'var(--warning)',
            fontSize: 13,
            fontWeight: 500,
            cursor: 'pointer'
          }}
        >
          {blackout ? 'Blacked out' : `${blackedOut.join(', ')} blacked out`}
        </button>
      )}

      {/*
        Audience and Stage, as ProPresenter's: each kind of screen on or off,
        so the platform's stage screen can stay up while the audience screens
        go off. Choosing an individual screen belongs with the screens, in
        Settings → Outputs. Filled when on, like a switch that is on. No red
        dot: that is the Auto button's, where it means the app is running the
        service.
      */}
      <ScreensSwitch
        tour="audience"
        label="Audience"
        on={live}
        title={live ? 'Turn the audience screens off' : 'Turn the audience screens on'}
        onToggle={() => void setAudience(!live)}
      />
      <ScreensSwitch
        tour="stage"
        label="Stage"
        on={stageLive}
        title={stageLive ? 'Turn the stage screens off' : 'Turn the stage screens on'}
        onToggle={() => void setStage(!stageLive)}
      />

      {planId === 'free' && (
        <Button
          className="no-drag"
          data-tour="upgrade"
          variant="primary"
          style={{ height: 32, fontSize: 13 }}
          onClick={() => setSettingsPage('account')}
        >
          Upgrade
        </Button>
      )}

      <button
        type="button"
        className="no-drag"
        data-tour="account"
        title="Account & settings"
        onClick={(e) =>
          openUnder(e, [
            { label: email ?? 'Not signed in', header: true, plain: true },
            { label: `${planName} plan`, header: true },
            signedIn
              ? { label: 'Sign out', onSelect: () => void signOut() }
              : { label: 'Sign in', onSelect: () => setSettingsPage('account') },
            { label: 'Settings', right: settingsKey ?? undefined, onSelect: () => setSettingsPage('account') },
            { label: 'Permissions', onSelect: () => setSettingsPage('permissions') },
            { sep: true },
            { label: 'Keyboard shortcuts', right: '?', onSelect: () => setOverlay({ shortcutsOpen: true }) },
            { label: 'Run setup again', onSelect: () => setOverlay({ onboardingOpen: true }) },
            { label: 'Interactive tour', onSelect: () => setOverlay({ tourOpen: true }) },
            { label: 'Report issue', onSelect: () => void window.autosermon['app:openExternal']('https://autosermon.app/contact') },
            { sep: true },
            {
              label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
              onSelect: () =>
                void patchSettings({ ui: { theme: theme === 'dark' ? 'light' : 'dark' } }).catch(
                  (err) => push('error', err instanceof Error ? err.message : 'Could not change the theme.')
                )
            }
          ])
        }
        style={{
          width: 32,
          height: 32,
          borderRadius: '50%',
          border: '1px solid var(--border-strong)',
          background: 'linear-gradient(135deg,#333,#111)',
          cursor: 'pointer',
          display: 'grid',
          placeItems: 'center',
          color: 'var(--fg-muted)',
          fontSize: 11,
          fontWeight: 600
        }}
      >
        {accountLabel}
      </button>

      {menu}
    </header>
  )
}
