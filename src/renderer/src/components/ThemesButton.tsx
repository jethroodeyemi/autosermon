/**
 * Every kind of theme, one click from any screen.
 *
 * Reaching a theme's editor meant Settings › Themes, a tab, then the theme.
 * The header lists each kind with its themes, and a click opens that theme's
 * own editor, as the deck's Theme menu and a message's right-click menu do
 * for theirs. Themes come by category first (ThemePicker.tsx); the ones
 * verses and AI notes are set in are themes like any other, in theirs.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import { useStore } from '@/store'
import { useMenu, type MenuItemSpec } from '@/components/ui'
import { themeMenuItems } from './ThemePicker'

export const ThemesButton: React.FC = () => {
  const themes = useStore((s) => s.themes)
  const categories = useStore((s) => s.themeCategories)
  const props = useStore((s) => s.props)
  const messageThemes = useStore((s) => s.messageThemes)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const openThemeEditor = useStore((s) => s.openThemeEditor)
  const openOverlayEditor = useStore((s) => s.openOverlayEditor)
  const openStageEditor = useStore((s) => s.openStageEditor)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { menu, openUnder } = useMenu()

  const list = <T extends { id: string; name: string }>(rows: T[], open: (row: T) => void): MenuItemSpec[] =>
    rows.length ? rows.map((row) => ({ label: row.name, onSelect: () => open(row) })) : [{ label: tr('None'), disabled: true }]

  const items = (): MenuItemSpec[] => [
    // The themes shown in menus, by category, as the deck's Theme menu lists them.
    { label: tr('Theme'), items: themeMenuItems({ themes, categories, onPick: (t) => openThemeEditor(t.id) }) },
    { label: tr('Message themes'), items: list(messageThemes, (t) => openOverlayEditor('messageTheme', t.id)) },
    { label: tr('Props'), items: list(props, (p) => openOverlayEditor('prop', p.id)) },
    { label: tr('Stage layouts'), items: list(stageLayouts, (l) => openStageEditor(l.id)) },
    { sep: true },
    { label: tr('Manage themes…'), onSelect: () => setSettingsPage('themes') }
  ]

  return (
    <>
      <button
        type="button"
        className="no-drag"
        data-themes-menu=""
        title={tr('Edit a theme')}
        aria-haspopup="menu"
        onClick={(e) => openUnder(e, items())}
        style={{
          height: 32,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '0 12px',
          border: '1px solid var(--border-strong)',
          borderRadius: 6,
          background: 'transparent',
          color: 'var(--fg-muted)',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer'
        }}
      >
        {tr('Themes')} <span aria-hidden="true">▾</span>
      </button>
      {menu}
    </>
  )
}
