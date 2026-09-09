/**
 * Themes.
 *
 * The theme grid with live previews rendered from the real theme record, plus
 * every action the design's context menu promises.
 */
import React, { useState } from 'react'
import type { Background, Layer, Slide, Theme } from '@shared/types'
import { PRESET_BACKGROUNDS, defaultTextStyle, gradientBg, textSlide } from '@shared/defaults'
import { useStore } from '@/store'
import { newId } from '@/lib/id'
import type { MenuItemSpec } from '@/components/ui'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Empty,
  Modal,
  PromptDialog,
  Spinner,
  cx,
  useMenu,
  useToast
} from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { NoteRow, PageHead, Stack } from '../SettingsScreen'
import c from '../settings.module.css'

type Filter = 'All' | 'System' | 'My themes'

const backgroundStyle = (bg: Background): React.CSSProperties => {
  if (bg.type === 'solid' || bg.type === 'gradient') return { background: bg.value }
  return { background: 'var(--sunken)' }
}

const newTheme = (over: Partial<Theme> = {}): Theme => {
  const now = Date.now()
  return {
    id: newId(),
    name: 'New theme',
    system: false,
    active: true,
    background: gradientBg(PRESET_BACKGROUNDS[0]),
    textStyle: defaultTextStyle(),
    layers: [],
    sampleText: 'Sample text',
    createdAt: now,
    updatedAt: now,
    ...over
  }
}

export const ThemesPage: React.FC = () => {
  const themes = useStore((s) => s.themes)
  const saveTheme = useStore((s) => s.saveTheme)
  const deleteTheme = useStore((s) => s.deleteTheme)
  const openThemeEditor = useStore((s) => s.openThemeEditor)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const resolveAsset = useAssetResolver()

  const [filter, setFilter] = useState<Filter>('All')
  const [previewing, setPreviewing] = useState<Theme | null>(null)
  const [renaming, setRenaming] = useState<Theme | null>(null)
  const [deleting, setDeleting] = useState<Theme | null>(null)
  const [networkOpen, setNetworkOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const counts = {
    All: themes.length,
    System: themes.filter((t) => t.system).length,
    'My themes': themes.filter((t) => !t.system).length
  }
  const visible = themes.filter((t) => (filter === 'All' ? true : filter === 'System' ? t.system : !t.system))

  const create = async (): Promise<void> => {
    const theme = newTheme()
    await saveTheme(theme)
    openThemeEditor(theme.id)
  }

  const duplicate = async (t: Theme): Promise<void> => {
    const copy = newTheme({
      ...t,
      id: newId(),
      name: `${t.name} Copy`,
      system: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await saveTheme(copy)
    push('success', `Duplicated “${t.name}”.`)
  }

  /** The theme on a slide, the way an item carries it. */
  const sampleSlide = (t: Theme): Slide => {
    const base = textSlide(t.sampleText || 'Sample text', { background: { ...t.background } })
    const layers: Layer[] = [
      ...base.layers.map((l) => (l.kind === 'text' ? { ...l, style: { ...t.textStyle } } : l)),
      ...t.layers
    ]
    return { ...base, layers }
  }

  const exportTheme = async (t: Theme): Promise<void> => {
    try {
      const res = await window.autosermon['doc:export']('theme', [t.id])
      if (!res.canceled && res.path) push('success', `Exported to ${res.path}`)
    } catch (err) {
      push('error', `Export failed. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const importThemes = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:import']()
      if (res.ok) {
        await refreshLibrary()
        push('success', `Imported ${res.created.themes.length} theme${res.created.themes.length === 1 ? '' : 's'}.`)
      } else if (res.error) {
        push('error', res.error)
      }
    } catch (err) {
      push('error', `Import failed. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const themeMenu = (t: Theme): MenuItemSpec[] => [
    { label: 'Preview', onSelect: () => setPreviewing(t) },
    { label: 'Edit theme', onSelect: () => openThemeEditor(t.id) },
    { label: 'Duplicate', onSelect: () => void duplicate(t) },
    { label: 'Rename', disabled: t.system, onSelect: () => setRenaming(t) },
    { sep: true },
    { label: 'Export', onSelect: () => void exportTheme(t) },
    { label: 'Delete', danger: true, disabled: t.system, onSelect: () => setDeleting(t) }
  ]

  return (
    <>
      <PageHead
        id="themes"
        actions={
          <>
            <Button onClick={() => void importThemes()} disabled={busy} title="Import a theme file">
              {busy ? <Spinner /> : null}
              Import
            </Button>
            <Button onClick={() => setNetworkOpen(true)} title="Get themes from another computer">
              Network
            </Button>
            <Button variant="primary" onClick={() => void create()} title="Create a new theme">
              + New theme
            </Button>
          </>
        }
      />

      <div className={c.pills}>
        {(['All', 'System', 'My themes'] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            className={cx(c.pill, filter === f && c.pillOn)}
            aria-pressed={filter === f}
            title={`Show ${f.toLowerCase()}`}
            onClick={() => setFilter(f)}
          >
            {f}
            <span className={c.pillCount}>{counts[f]}</span>
          </button>
        ))}
      </div>

      <Stack>
        <Card title={filter === 'All' ? 'All themes' : filter}>
          {themes.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>
                No themes yet. Themes hold a background and text style you can stamp onto any item.
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  Create your first theme
                </Button>
              </Empty>
            </div>
          ) : (
            <div className={c.themeGrid}>
              {visible.map((t) => (
                <div
                  key={t.id}
                  className={c.themeCard}
                  title="Right-click for theme options"
                  onContextMenu={(e) => openAt(e, themeMenu(t))}
                >
                  <div
                    className={c.themePreview}
                    style={{ ...backgroundStyle(t.background), color: t.textStyle.color }}
                  >
                    <span className={c.themeText}>{t.sampleText || 'Sample text'}</span>
                    <div className={c.themeOverlay}>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title="Preview this theme full size"
                        onClick={() => setPreviewing(t)}
                      >
                        ◉
                      </button>
                      <button
                        type="button"
                        className={cx(c.circleBtn, c.circleBtnPrimary)}
                        title="Edit theme in slide editor"
                        onClick={() => openThemeEditor(t.id)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title="Duplicate theme"
                        onClick={() => void duplicate(t)}
                      >
                        ⧉
                      </button>
                    </div>
                  </div>
                  <div className={c.themeMeta}>
                    <span className={c.themeName}>{t.name}</span>
                    <span className={c.themeCount} title="Extra layers stamped onto every slide">
                      {t.layers.length} layer{t.layers.length === 1 ? '' : 's'}
                    </span>
                    <Badge>{t.system ? 'System' : 'Yours'}</Badge>
                  </div>
                  <div className={c.themeFoot}>
                    Active in menus
                    <label title="Show this theme in Theme menus" style={{ display: 'flex' }}>
                      <input
                        type="checkbox"
                        checked={t.active}
                        aria-label={`Show ${t.name} in theme menus`}
                        onChange={(e) => void saveTheme({ ...t, active: e.target.checked, updatedAt: Date.now() })}
                      />
                    </label>
                  </div>
                </div>
              ))}
              <button type="button" className={c.themeNew} onClick={() => void create()} title="Start from blank or duplicate">
                <span className={c.themeNewPlus}>+</span>
                Create new theme
                <span className={c.themeNewHint}>Start from blank or duplicate</span>
              </button>
            </div>
          )}
          {themes.length > 0 && visible.length === 0 ? (
            <NoteRow>No themes match this filter.</NoteRow>
          ) : null}
        </Card>
      </Stack>

      {/*
        A preview stays out of the room.

        This used to call goLive: clicking Preview mid-service put a card
        reading "Sample text" on every congregation screen, over whatever was
        there, and left the output holding a slide whose itemId was the
        theme's — so the next arrow press did nothing and the LAN remote
        answered "that presentation is no longer in the library". Rendered
        here through SlideView, which is what the projector paints with, so
        the operator still sees the real thing.
      */}
      <Modal
        open={previewing !== null}
        onClose={() => setPreviewing(null)}
        title={previewing?.name}
        width={880}
        bodyPadding="0"
        footer={
          <Button variant="primary" onClick={() => setPreviewing(null)}>
            Done
          </Button>
        }
      >
        {/* 878, not 880: the modal's own border takes the other two pixels, and a
            slide one pixel wider than its body puts a scrollbar under it. */}
        {previewing && <SlideView slide={sampleSlide(previewing)} width={878} resolveAsset={resolveAsset} />}
      </Modal>

      <NetworkThemesModal open={networkOpen} onClose={() => setNetworkOpen(false)} />

      <PromptDialog
        open={renaming !== null}
        title="Rename theme"
        label="Theme name"
        defaultValue={renaming?.name ?? ''}
        onSubmit={(name) => {
          if (renaming) void saveTheme({ ...renaming, name, updatedAt: Date.now() })
        }}
        onClose={() => setRenaming(null)}
      />

      <ConfirmDialog
        open={deleting !== null}
        title="Delete theme"
        danger
        confirmLabel="Delete"
        message={`“${deleting?.name ?? ''}” will be removed. Items already using it keep their look.`}
        onConfirm={() => {
          if (deleting) void deleteTheme(deleting.id)
        }}
        onClose={() => setDeleting(null)}
      />

      {menu}
    </>
  )
}

/** "Get themes from another computer" — a real LAN scan, honest about the rest. */
const NetworkThemesModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [found, setFound] = useState<Array<{ name: string; url: string }> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const scan = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setFound(await window.autosermon['server:scan']())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setFound([])
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Themes from another computer"
      sub="Find another AutoSermon on this network and open its library page to download a theme file."
      width={560}
      footer={
        <>
          <Button onClick={() => void scan()} disabled={busy}>
            {busy ? <Spinner /> : null}
            {found ? 'Scan again' : 'Scan'}
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {error ? (
        <p style={{ margin: 0, color: 'var(--warning)', fontSize: 13 }}>{error}</p>
      ) : found === null ? (
        <p style={{ margin: 0, color: 'var(--fg-muted)', fontSize: 13, lineHeight: 1.6 }}>
          Scanning looks for AutoSermon servers on your local network. The other computer needs its local server running
          (Settings → Network).
        </p>
      ) : found.length === 0 ? (
        <Empty dashed>No web servers found. Start the server on the other computer, then scan again.</Empty>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {found.map((f) => (
            <div key={f.url} className={c.listRow}>
              <span className={c.listMain}>
                {f.name}
                <span className={c.listSub}>{f.url}</span>
              </span>
              <Button size="sm" onClick={() => void window.autosermon['app:openExternal'](f.url)} title="Open in browser">
                Open
              </Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
