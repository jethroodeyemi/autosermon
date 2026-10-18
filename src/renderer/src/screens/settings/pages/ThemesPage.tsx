/**
 * Themes.
 *
 * The theme grid with live previews rendered from the real theme record, plus
 * every action the design's context menu promises.
 */
import React, { useMemo, useState } from 'react'
import type { Slide, Theme } from '@shared/types'
import { PRESET_BACKGROUNDS, defaultTextStyle, gradientBg } from '@shared/defaults'
import { themeSampleSlide } from '@shared/theming'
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
import { SlideView, SlideViewAuto } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { NoteRow, PageHead, PageTabs, SelectRow, Stack, useSettings, useSettingsTab } from '../SettingsScreen'
import c from '../settings.module.css'
import { MessageThemesTab, PropsThemesTab } from './OverlayThemesTabs'
import { StageLayoutsTab } from './StageLayoutsTab'

type Filter = 'All' | 'System' | 'My themes'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A card's picture of its theme: the real slide, over the checkerboard where it has no fill. */
const PREVIEW: React.CSSProperties = { position: 'relative', aspectRatio: '16 / 9', overflow: 'hidden', lineHeight: 0 }

/**
 * The theme on a slide of its sample words, the way an item wears it: the
 * background, the text style, where the words sit and the theme's layers.
 */
const sampleSlide = (t: Theme): Slide => themeSampleSlide(t)

/** A new slide theme; the editor's rail makes one the same way. */
export const newTheme = (over: Partial<Theme> = {}): Theme => {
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

const THEME_TABS = ['Slides', 'Props', 'Messages', 'Stage']

/**
 * Themes, in four tabs: slide themes; props, which are designed the same
 * way; message themes, the looks messages are shown in; and stage layouts,
 * what stage screens show.
 */
export const ThemesPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(THEME_TABS)
  const tabs = <PageTabs tabs={THEME_TABS} value={tab} onChange={setTab} />
  if (tab === 'Props') return <PropsThemesTab tabs={tabs} />
  if (tab === 'Messages') return <MessageThemesTab tabs={tabs} />
  if (tab === 'Stage') return <StageLayoutsTab tabs={tabs} />
  return <SlideThemesTab tabs={tabs} />
}

const SlideThemesTab: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const themes = useStore((s) => s.themes)
  const saveTheme = useStore((s) => s.saveTheme)
  const deleteTheme = useStore((s) => s.deleteTheme)
  const openThemeEditor = useStore((s) => s.openThemeEditor)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const patchSettings = useStore((s) => s.patchSettings)
  const settings = useSettings()
  const defaultThemeId = settings?.ui.defaultThemeId ?? null
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const resolveAsset = useAssetResolver()

  const [filter, setFilter] = useState<Filter>('All')
  const [previewing, setPreviewing] = useState<Theme | null>(null)
  const [renaming, setRenaming] = useState<Theme | null>(null)
  const [deleting, setDeleting] = useState<Theme | null>(null)
  const [busy, setBusy] = useState(false)
  // Made once per theme record: a new slide each render is new layer ids, and every card refitting its words.
  const samples = useMemo(() => new Map(themes.map((t) => [t, sampleSlide(t)])), [themes])
  const sampleOf = (t: Theme): Slide => samples.get(t) ?? sampleSlide(t)

  const counts = {
    All: themes.length,
    System: themes.filter((t) => t.system).length,
    'My themes': themes.filter((t) => !t.system).length
  }
  const visible = themes.filter((t) => (filter === 'All' ? true : filter === 'System' ? t.system : !t.system))

  /*
   * The choice setup offers — the themes shown in menus — plus the current
   * default if it has since been hidden, so the field still says what it is.
   */
  const defaultOptions = [
    { value: '', label: 'None' },
    ...themes.filter((t) => t.active || t.id === defaultThemeId).map((t) => ({ value: t.id, label: t.name }))
  ]

  const create = async (): Promise<void> => {
    try {
      const theme = newTheme()
      await saveTheme(theme)
      openThemeEditor(theme.id)
    } catch (err) {
      push('error', `Could not make a theme. ${errorText(err)}`)
    }
  }

  const duplicate = async (t: Theme): Promise<void> => {
    try {
      const copy = newTheme({
        ...t,
        id: newId(),
        name: `${t.name} copy`,
        system: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
      await saveTheme(copy)
      push('success', `Duplicated “${t.name}”.`)
    } catch (err) {
      push('error', `Could not duplicate “${t.name}”. ${errorText(err)}`)
    }
  }

  /** Whatever changes one theme, with the reason shown when it cannot be kept. */
  const change = async (t: Theme, what: string, patch: Partial<Theme>): Promise<void> => {
    try {
      // The record as it is now: the one the menu or dialog was opened on may have been changed since.
      const latest = themes.find((x) => x.id === t.id) ?? t
      await saveTheme({ ...latest, ...patch, updatedAt: Date.now() })
    } catch (err) {
      push('error', `Could not ${what} “${t.name}”. ${errorText(err)}`)
    }
  }

  const remove = async (t: Theme): Promise<void> => {
    try {
      await deleteTheme(t.id)
    } catch (err) {
      push('error', `Could not delete “${t.name}”. ${errorText(err)}`)
    }
  }

  const exportTheme = async (t: Theme): Promise<void> => {
    try {
      // Main names the file and its size when it is written.
      await window.autosermon['doc:export']('theme', [t.id])
    } catch (err) {
      push('error', `Export failed. ${errorText(err)}`)
    }
  }

  const importThemes = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:import']()
      if (res.ok) {
        // What an import can add, and only the items it made: main's own event brings anything else it touched.
        await refreshLibrary(['items', 'folders', 'playlists', 'schedules', 'themes', 'templates', 'layouts', 'trash'], res.created.items)
        push('success', `Imported ${res.created.themes.length} theme${res.created.themes.length === 1 ? '' : 's'}.`)
      } else if (res.error && res.error !== 'Cancelled') {
        // Closing the file picker is not a failure.
        push('error', res.error)
      }
    } catch (err) {
      push('error', `Import failed. ${errorText(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const themeMenu = (t: Theme): MenuItemSpec[] => [
    { label: 'Preview', onSelect: () => setPreviewing(t) },
    { label: 'Edit theme', onSelect: () => openThemeEditor(t.id) },
    { label: 'Duplicate', onSelect: () => void duplicate(t) },
    { label: 'Rename', onSelect: () => setRenaming(t) },
    { sep: true },
    { label: 'Export', onSelect: () => void exportTheme(t) },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(t) }
  ]

  return (
    <>
      <PageHead
        id="themes"
        actions={
          <>
            {/*
              Themes move between computers as files: Export on one, Import on
              the other. A "Network" button sat here, scanning for other
              computers and telling the operator to open a library page that
              no AutoSermon serves.
            */}
            <Button onClick={() => void importThemes()} disabled={busy} title="Import theme files">
              {busy ? <Spinner /> : null}
              Import
            </Button>
            <Button variant="primary" onClick={() => void create()}>
              + New theme
            </Button>
          </>
        }
      />
      {tabs}

      {/* Above the filters, which only narrow the grid below. */}
      <div style={{ marginBottom: 20 }}>
        <Card>
          <SelectRow
            label="Default theme for new items"
            value={defaultOptions.some((o) => o.value === defaultThemeId) ? (defaultThemeId as string) : ''}
            options={defaultOptions}
            onChange={(id) =>
              void patchSettings({ ui: { defaultThemeId: id || null } }).catch((err: unknown) =>
                push('error', `Could not change the default theme. ${errorText(err)}`)
              )
            }
          />
        </Card>
      </div>

      <div className={c.pills}>
        {(['All', 'System', 'My themes'] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            className={cx(c.pill, filter === f && c.pillOn)}
            aria-pressed={filter === f}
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
                No themes yet
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  + New theme
                </Button>
              </Empty>
            </div>
          ) : (
            <div className={c.themeGrid}>
              {visible.map((t) => (
                <div
                  key={t.id}
                  className={c.themeCard}
                  data-theme-card={t.id}
                  title="Right-click for options"
                  onContextMenu={(e) => openAt(e, themeMenu(t))}
                >
                  <div style={PREVIEW}>
                    <SlideViewAuto transparency still slide={sampleOf(t)} resolveAsset={resolveAsset} />
                    <div className={c.themeOverlay}>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title="Preview"
                        onClick={() => setPreviewing(t)}
                      >
                        ◉
                      </button>
                      <button
                        type="button"
                        className={cx(c.circleBtn, c.circleBtnPrimary)}
                        title="Edit"
                        onClick={() => openThemeEditor(t.id)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title="Duplicate"
                        onClick={() => void duplicate(t)}
                      >
                        ⧉
                      </button>
                    </div>
                  </div>
                  <div className={c.themeMeta}>
                    <span className={c.themeName}>{t.name}</span>
                    <span className={c.themeCount} title="Layers added to every slide">
                      {t.layers.length} layer{t.layers.length === 1 ? '' : 's'}
                    </span>
                    <Badge>{t.system ? 'System' : 'Yours'}</Badge>
                  </div>
                  <div className={c.themeFoot}>
                    Show in menus
                    <label style={{ display: 'flex' }}>
                      <input
                        type="checkbox"
                        checked={t.active}
                        aria-label={`Show ${t.name} in theme menus`}
                        onChange={(e) => void change(t, 'change', { active: e.target.checked })}
                      />
                    </label>
                  </div>
                </div>
              ))}
              <button type="button" className={c.themeNew} onClick={() => void create()}>
                <span className={c.themeNewPlus}>+</span>
                New theme
              </button>
            </div>
          )}
          {themes.length > 0 && visible.length === 0 ? (
            <NoteRow>No themes match this filter</NoteRow>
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
        {previewing && <SlideView transparency slide={sampleOf(previewing)} width={878} resolveAsset={resolveAsset} />}
      </Modal>

      <PromptDialog
        open={renaming !== null}
        title="Rename theme"
        label="Theme name"
        defaultValue={renaming?.name ?? ''}
        onSubmit={(name) => {
          if (renaming) void change(renaming, 'rename', { name })
        }}
        onClose={() => setRenaming(null)}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        danger
        confirmLabel="Delete"
        message="This cannot be undone."
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />

      {menu}
    </>
  )
}
