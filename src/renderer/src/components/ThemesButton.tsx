/**
 * Every kind of theme, one click from any screen.
 *
 * Reaching a theme's editor meant Settings › Themes, a tab, then the theme —
 * or, for a scripture theme, the Bible screen. The header lists each kind with
 * its themes, and a click opens that theme's own editor, as the deck's Theme
 * menu and a message's right-click menu do for theirs.
 */
import React from 'react'
import { useStore } from '@/store'
import { useMenu, type MenuItemSpec } from '@/components/ui'

export const ThemesButton: React.FC = () => {
  const themes = useStore((s) => s.themes)
  const layouts = useStore((s) => s.layouts)
  const props = useStore((s) => s.props)
  const messageThemes = useStore((s) => s.messageThemes)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const openThemeEditor = useStore((s) => s.openThemeEditor)
  const openOverlayEditor = useStore((s) => s.openOverlayEditor)
  const openStageEditor = useStore((s) => s.openStageEditor)
  const setOverlay = useStore((s) => s.setOverlay)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const { menu, openUnder } = useMenu()

  const list = <T extends { id: string; name: string }>(rows: T[], open: (row: T) => void): MenuItemSpec[] =>
    rows.length ? rows.map((row) => ({ label: row.name, onSelect: () => open(row) })) : [{ label: 'None', disabled: true }]
  const openLook = (id: string): void => setOverlay({ layoutOpen: true, layoutOutputId: null, layoutThemeId: id })

  const items = (): MenuItemSpec[] => [
    // The slide themes shown in menus, as the deck's Theme menu lists them.
    { label: 'Slide themes', items: list(themes.filter((t) => t.active), (t) => openThemeEditor(t.id)) },
    { label: 'Scripture themes', items: list(layouts.filter((l) => l.target === 'scripture'), (l) => openLook(l.id)) },
    { label: 'AI notes themes', items: list(layouts.filter((l) => l.target === 'notes'), (l) => openLook(l.id)) },
    { label: 'Message themes', items: list(messageThemes, (t) => openOverlayEditor('messageTheme', t.id)) },
    { label: 'Props', items: list(props, (p) => openOverlayEditor('prop', p.id)) },
    { label: 'Stage layouts', items: list(stageLayouts, (l) => openStageEditor(l.id)) },
    { sep: true },
    { label: 'Manage themes…', onSelect: () => setSettingsPage('themes') }
  ]

  return (
    <>
      <button
        type="button"
        className="no-drag"
        data-themes-menu=""
        title="Edit a theme"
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
        Themes <span aria-hidden="true">▾</span>
      </button>
      {menu}
    </>
  )
}
