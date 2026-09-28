/**
 * The 48px application header: brand, primary nav, command palette trigger,
 * audience on-air control, upgrade and the account menu.
 */
import React from 'react'
import { AutoService } from '@/components/AutoService'
import { UpdateButton } from '@/components/UpdateButton'
import { useStore, type Screen } from '@/store'
import { Button, Dot, Kbd, SearchIcon, useMenu } from '@/components/ui'
import { effectivePlan } from '@shared/entitlements'

const NAV: Array<{ id: Screen | 'assistant'; label: string; tip: string }> = [
  { id: 'verses', label: 'Bible', tip: 'Scripture search, detected verses, AI notes' },
  { id: 'service', label: 'Service', tip: 'Playlists, service items and slides' },
  { id: 'timer', label: 'Timer', tip: 'Countdown and service schedule' },
  { id: 'recorder', label: 'Recorder', tip: 'Video and audio recording' },
  { id: 'assistant', label: 'Assistant', tip: 'AI assistant (Shift+A)' }
]

export const AppHeader: React.FC = () => {
  const screen = useStore((s) => s.screen)
  const setScreen = useStore((s) => s.setScreen)
  const assistantOpen = useStore((s) => s.assistantOpen)
  const setOverlay = useStore((s) => s.setOverlay)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const program = useStore((s) => s.program)
  const setAudience = useStore((s) => s.setAudience)
  const settings = useStore((s) => s.settings)
  const patchSettings = useStore((s) => s.patchSettings)
  const account = useStore((s) => s.account)
  const plan = effectivePlan(account)
  const { menu, openUnder } = useMenu()

  /** Signing out is a main-process concern: it revokes and clears the token. */
  const signOut = async (): Promise<void> => {
    const next = await window.autosermon['account:signOut']()
    useStore.setState({ account: next })
  }

  const features = settings?.features
  const nav = NAV.filter((n) => {
    if (n.id === 'service') return features?.slides !== false
    if (n.id === 'verses') return features?.bible !== false
    if (n.id === 'timer') return features?.timer !== false
    if (n.id === 'recorder') return features?.recorder !== false
    return true
  })

  const live = program.live
  const accountLabel = account.email?.[0]?.toUpperCase() ?? '?'

  return (
    <header
      className="drag-region"
      style={{
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        padding: '0 16px',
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
        <div
          style={{
            width: 18,
            height: 18,
            borderRadius: 5,
            background: 'var(--fg)',
            display: 'grid',
            placeItems: 'center'
          }}
        >
          <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--bg)' }} />
        </div>
        <span style={{ fontWeight: 600, fontSize: 13, letterSpacing: '-.01em' }}>AutoSermon</span>
      </div>

      <nav className="no-drag" data-tour="nav" style={{ display: 'flex', alignItems: 'center', gap: 2, height: 40 }}>
        {nav.map((n) => {
          const active = n.id === 'assistant' ? assistantOpen : screen === n.id
          return (
            <button
              key={n.id}
              type="button"
              title={n.tip}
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
      <AutoService />

      <div className="spacer" />

      <UpdateButton />

      <button
        type="button"
        className="no-drag"
        data-tour="search"
        title="Search library (Ctrl/Cmd+K)"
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
        <Kbd>⌘K</Kbd>
      </button>

      <button
        type="button"
        className="no-drag"
        data-tour="audience"
        title={live ? 'Output is live — click to clear every screen' : 'Send the program to your outputs'}
        // One button, one job: everything on, or everything off. Choosing an
        // individual screen belongs with the screens, in Settings › Outputs.
        onClick={() => void setAudience(!live)}
        style={{
          height: 32,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 12px',
          border: `1px solid ${live ? 'rgba(229,72,77,.4)' : 'var(--border-strong)'}`,
          borderRadius: 6,
          background: live ? 'rgba(229,72,77,.1)' : 'transparent',
          color: live ? 'var(--fg)' : 'var(--fg-muted)',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer'
        }}
      >
        <Dot color={live ? 'var(--danger)' : 'var(--fg-ghost)'} pulse={live} size={7} />
        {live ? 'On air' : 'Output off'}
      </button>

      {plan.id === 'free' && (
        <Button
          className="no-drag"
          data-tour="upgrade"
          variant="primary"
          style={{ height: 32, fontSize: 13 }}
          title="Cloud transcription, the AI slide builder and the assistant"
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
            { label: account.email ?? 'Not signed in', header: true, plain: true },
            { label: `${plan.name} plan`, header: true },
            account.signedIn
              ? { label: 'Sign out', onSelect: () => void signOut() }
              : { label: 'Sign in', onSelect: () => setSettingsPage('account') },
            { label: 'Settings', right: '⌘,', onSelect: () => setSettingsPage('account') },
            { label: 'Permissions', onSelect: () => setSettingsPage('permissions') },
            { sep: true },
            { label: 'Keyboard shortcuts', right: '?', onSelect: () => setOverlay({ shortcutsOpen: true }) },
            { label: 'Run setup again', onSelect: () => setOverlay({ onboardingOpen: true }) },
            { label: 'Interactive tour', onSelect: () => setOverlay({ tourOpen: true }) },
            { label: 'Report issue', onSelect: () => void window.autosermon['app:openExternal']('https://autosermon.app/support') },
            { sep: true },
            {
              label: settings?.ui.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
              onSelect: () => void patchSettings({ ui: { theme: settings?.ui.theme === 'dark' ? 'light' : 'dark' } })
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
