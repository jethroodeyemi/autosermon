/**
 * Themes.
 *
 * The theme grid with live previews rendered from the real theme record, plus
 * every action the design's context menu promises. Themes are filed in
 * categories (shared/theme-categories.ts): a chip for each narrows the grid,
 * and every theme menu in the app lists them first.
 */
import { tr, trn } from '@shared/i18n'
import React, { useMemo, useState } from 'react'
import type { Id, Slide, Theme, ThemeCategory } from '@shared/types'
import { CANVAS, PRESET_BACKGROUNDS, defaultTextStyle, gradientBg } from '@shared/defaults'
import { copyName } from '@shared/copy-name'
import { themeSampleSlide } from '@shared/theming'
import { categoryOf, isFixedCategory, themesByCategory } from '@shared/theme-categories'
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
import { ThemeSelect } from '@/components/ThemePicker'
import { Row } from '@/components/ui'
import { NoteRow, PageHead, PageTabs, Stack, useSettings, useSettingsTab } from '../SettingsScreen'
import c from '../settings.module.css'
import { MessageThemesTab, PropsThemesTab } from './OverlayThemesTabs'
import { StageLayoutsTab } from './StageLayoutsTab'

/** The grid shows every theme, or one category's. */
type Filter = 'all' | Id

/** A category being named: a new one (and, from a theme's Move to, the theme to file in it), or one renamed. */
type Naming = { mode: 'new'; theme: Theme | null } | { mode: 'rename'; category: ThemeCategory } | null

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
    name: tr('New theme'),
    system: false,
    active: true,
    background: gradientBg(PRESET_BACKGROUNDS[0]),
    textStyle: defaultTextStyle(),
    layers: [],
    sampleText: tr('Sample text'),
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
  const categories = useStore((s) => s.themeCategories)
  const saveThemeCategory = useStore((s) => s.saveThemeCategory)
  const deleteThemeCategory = useStore((s) => s.deleteThemeCategory)
  const settings = useSettings()
  const defaultThemeId = settings?.ui.defaultThemeId ?? null
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const resolveAsset = useAssetResolver()

  const [filter, setFilter] = useState<Filter>('all')
  const [previewing, setPreviewing] = useState<Theme | null>(null)
  const [renaming, setRenaming] = useState<Theme | null>(null)
  const [deleting, setDeleting] = useState<Theme | null>(null)
  const [naming, setNaming] = useState<Naming>(null)
  const [removingCategory, setRemovingCategory] = useState<ThemeCategory | null>(null)
  const [busy, setBusy] = useState(false)
  // Made once per theme record: a new slide each render is new layer ids, and every card refitting its words.
  const samples = useMemo(() => new Map(themes.map((t) => [t, sampleSlide(t)])), [themes])
  const sampleOf = (t: Theme): Slide => samples.get(t) ?? sampleSlide(t)

  // Every category, with its themes: System and My themes are there even in a library read before they were stored.
  const groups = useMemo(() => themesByCategory(themes, categories), [themes, categories])
  const listed = groups.map((g) => g.category)
  const shownCategory = filter === 'all' ? null : (listed.find((cat) => cat.id === filter) ?? null)
  // A category deleted while it was chosen shows them all again.
  const visible = shownCategory ? (groups.find((g) => g.category.id === shownCategory.id)?.themes ?? []) : themes

  const create = async (): Promise<void> => {
    try {
      // Into the category on view, else My themes.
      const theme = newTheme(shownCategory ? { categoryId: shownCategory.id } : {})
      await saveTheme(theme)
      openThemeEditor(theme.id)
    } catch (err) {
      push('error', tr('Could not make a theme. {reason}', { reason: errorText(err) }))
    }
  }

  const duplicate = async (t: Theme): Promise<void> => {
    try {
      // Beside the one it copies; a copy of one that ships is the church's, so it goes to My themes unless filed elsewhere.
      const copy = newTheme({
        ...t,
        id: newId(),
        name: copyName(t.name, themes.map((other) => other.name)),
        system: false,
        categoryId: t.categoryId ?? null,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
      await saveTheme(copy)
      push('success', tr('Duplicated “{name}”.', { name: t.name }))
    } catch (err) {
      push('error', tr('Could not duplicate “{name}”. {reason}', { name: t.name, reason: errorText(err) }))
    }
  }

  /** Whatever changes one theme, with the reason shown when it cannot be kept. */
  const change = async (t: Theme, what: 'move' | 'change' | 'rename', patch: Partial<Theme>): Promise<void> => {
    try {
      // The record as it is now: the one the menu or dialog was opened on may have been changed since.
      const latest = themes.find((x) => x.id === t.id) ?? t
      await saveTheme({ ...latest, ...patch, updatedAt: Date.now() })
    } catch (err) {
      const values = { name: t.name, reason: errorText(err) }
      push(
        'error',
        what === 'move'
          ? tr('Could not move “{name}”. {reason}', values)
          : what === 'rename'
            ? tr('Could not rename “{name}”. {reason}', values)
            : tr('Could not change “{name}”. {reason}', values)
      )
    }
  }

  const remove = async (t: Theme): Promise<void> => {
    try {
      await deleteTheme(t.id)
    } catch (err) {
      push('error', tr('Could not delete “{name}”. {reason}', { name: t.name, reason: errorText(err) }))
    }
  }

  const exportTheme = async (t: Theme): Promise<void> => {
    try {
      // Main names the file and its size when it is written.
      await window.autosermon['doc:export']('theme', [t.id])
    } catch (err) {
      push('error', tr('Export failed. {reason}', { reason: errorText(err) }))
    }
  }

  const importThemes = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:import']()
      if (res.ok) {
        // What an import can add, and only the items it made: main's own event brings anything else it touched.
        await refreshLibrary(['items', 'folders', 'playlists', 'schedules', 'themes', 'themeCategories', 'templates', 'trash'], res.created.items)
      } else if (res.error && res.error !== 'Cancelled') {
        // Closing the file picker is not a failure.
        push('error', res.error)
      }
    } catch (err) {
      push('error', tr('Import failed. {reason}', { reason: errorText(err) }))
    } finally {
      setBusy(false)
    }
  }

  /** Files a theme in a category. */
  const moveTo = (t: Theme, category: ThemeCategory): Promise<void> => change(t, 'move', { categoryId: category.id })

  /** Makes a category, and files the theme it was asked for from in it. */
  const makeCategory = async (name: string, theme: Theme | null): Promise<void> => {
    try {
      const now = Date.now()
      const made = await saveThemeCategory({ id: newId(), name, createdAt: now, updatedAt: now })
      if (theme) await moveTo(theme, made)
      else setFilter(made.id)
    } catch (err) {
      push('error', tr('Could not make the category. {reason}', { reason: errorText(err) }))
    }
  }

  const renameCategory = async (category: ThemeCategory, name: string): Promise<void> => {
    try {
      await saveThemeCategory({ ...category, name, updatedAt: Date.now() })
    } catch (err) {
      push('error', tr('Could not rename “{name}”. {reason}', { name: category.name, reason: errorText(err) }))
    }
  }

  const removeCategory = async (category: ThemeCategory): Promise<void> => {
    try {
      await deleteThemeCategory(category.id)
      if (filter === category.id) setFilter('all')
    } catch (err) {
      push('error', tr('Could not delete “{name}”. {reason}', { name: category.name, reason: errorText(err) }))
    }
  }

  const categoryMenu = (category: ThemeCategory): MenuItemSpec[] => [
    { label: tr('Rename…'), onSelect: () => setNaming({ mode: 'rename', category }) },
    // System and My themes stay: every theme falls back to one of them.
    ...(isFixedCategory(category.id)
      ? []
      : [{ label: tr('Delete'), danger: true, onSelect: () => setRemovingCategory(category) } satisfies MenuItemSpec])
  ]

  const themeMenu = (t: Theme): MenuItemSpec[] => {
    const filed = categoryOf(t, listed)
    return [
      { label: tr('Preview'), onSelect: () => setPreviewing(t) },
      { label: tr('Edit theme'), onSelect: () => openThemeEditor(t.id) },
      { label: tr('Duplicate'), onSelect: () => void duplicate(t) },
      { label: tr('Rename'), onSelect: () => setRenaming(t) },
      {
        label: tr('Move to'),
        items: [
          ...listed.map((category) => ({
            label: category.name,
            checked: category.id === filed,
            onSelect: () => {
              if (category.id !== filed) void moveTo(t, category)
            }
          })),
          { sep: true },
          { label: tr('New category…'), onSelect: () => setNaming({ mode: 'new', theme: t }) }
        ]
      },
      { sep: true },
      { label: tr('Export'), onSelect: () => void exportTheme(t) },
      { label: tr('Delete'), danger: true, onSelect: () => setDeleting(t) }
    ]
  }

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
            <Button onClick={() => void importThemes()} disabled={busy} title={tr('Import theme files')}>
              {busy ? <Spinner /> : null}
              {tr('Import')}
            </Button>
            <Button variant="primary" onClick={() => void create()}>
              {tr('+ New theme')}
            </Button>
          </>
        }
      />
      {tabs}

      {/* Above the filters, which only narrow the grid below. */}
      <div style={{ marginBottom: 20 }}>
        <Card>
          {/* The themes shown in menus, by category, and the default even if it has since been hidden, so the field still says what it is. */}
          <Row label={tr('Default theme for new presentations')}>
            <ThemeSelect
              value={defaultThemeId && themes.some((t) => t.id === defaultThemeId) ? defaultThemeId : null}
              none={tr('None')}
              aria-label={tr('Default theme for new presentations')}
              data-default-theme="items"
              style={{ width: 240 }}
              onChange={(id) =>
                void patchSettings({ ui: { defaultThemeId: id } }).catch((err: unknown) =>
                  push('error', tr('Could not change the default theme. {reason}', { reason: errorText(err) }))
                )
              }
            />
          </Row>
        </Card>
      </div>

      {/* A chip per category; right-click one to rename or delete it. */}
      <div className={c.pills} role="group" aria-label={tr('Categories')}>
        <button
          type="button"
          className={cx(c.pill, filter === 'all' && c.pillOn)}
          aria-pressed={filter === 'all'}
          data-category-chip="all"
          onClick={() => setFilter('all')}
        >
          {tr('All')}
          <span className={c.pillCount}>{themes.length}</span>
        </button>
        {groups.map(({ category, themes: filed }) => (
          <button
            key={category.id}
            type="button"
            className={cx(c.pill, shownCategory?.id === category.id && c.pillOn)}
            aria-pressed={shownCategory?.id === category.id}
            data-category-chip={category.id}
            title={tr('Right-click for options')}
            onClick={() => setFilter(category.id)}
            onContextMenu={(e) => openAt(e, categoryMenu(category))}
          >
            {category.name}
            <span className={c.pillCount}>{filed.length}</span>
          </button>
        ))}
        <button
          type="button"
          className={c.pill}
          data-new-category=""
          onClick={() => setNaming({ mode: 'new', theme: null })}
        >
          {tr('+ New category')}
        </button>
      </div>

      <Stack>
        <Card title={shownCategory ? shownCategory.name : tr('All themes')}>
          {themes.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>
                {tr('No themes yet')}
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  {tr('+ New theme')}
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
                  title={tr('Right-click for options')}
                  onContextMenu={(e) => openAt(e, themeMenu(t))}
                >
                  <div style={PREVIEW}>
                    <SlideViewAuto transparency still frame={CANVAS} slide={sampleOf(t)} resolveAsset={resolveAsset} />
                    <div className={c.themeOverlay}>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title={tr('Preview')}
                        onClick={() => setPreviewing(t)}
                      >
                        ◉
                      </button>
                      <button
                        type="button"
                        className={cx(c.circleBtn, c.circleBtnPrimary)}
                        title={tr('Edit')}
                        onClick={() => openThemeEditor(t.id)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className={c.circleBtn}
                        title={tr('Duplicate')}
                        onClick={() => void duplicate(t)}
                      >
                        ⧉
                      </button>
                    </div>
                  </div>
                  <div className={c.themeMeta}>
                    <span className={c.themeName}>{t.name}</span>
                    <span className={c.themeCount} title={tr('Layers added to every slide')}>
                      {trn(t.layers.length, '{n} layer', '{n} layers')}
                    </span>
                    <Badge>{t.system ? tr('System') : tr('Yours')}</Badge>
                  </div>
                  <div className={c.themeFoot}>
                    {tr('Show in menus')}
                    <label style={{ display: 'flex' }}>
                      <input
                        type="checkbox"
                        checked={t.active}
                        aria-label={tr('Show {name} in theme menus', { name: t.name })}
                        onChange={(e) => void change(t, 'change', { active: e.target.checked })}
                      />
                    </label>
                  </div>
                </div>
              ))}
              <button type="button" className={c.themeNew} onClick={() => void create()}>
                <span className={c.themeNewPlus}>+</span>
                {tr('New theme')}
              </button>
            </div>
          )}
          {themes.length > 0 && visible.length === 0 ? (
            <NoteRow>{tr('No themes in this category')}</NoteRow>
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
            {tr('Done')}
          </Button>
        }
      >
        {/* 878, not 880: the modal's own border takes the other two pixels, and a
            slide one pixel wider than its body puts a scrollbar under it. */}
        {previewing && <SlideView transparency frame={CANVAS} slide={sampleOf(previewing)} width={878} resolveAsset={resolveAsset} />}
      </Modal>

      <PromptDialog
        open={renaming !== null}
        title={tr('Rename theme')}
        label={tr('Theme name')}
        defaultValue={renaming?.name ?? ''}
        onSubmit={(name) => {
          if (renaming) void change(renaming, 'rename', { name })
        }}
        onClose={() => setRenaming(null)}
      />

      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />

      <PromptDialog
        open={naming !== null}
        title={naming?.mode === 'rename' ? tr('Rename category') : tr('New category')}
        label={tr('Name')}
        placeholder={tr('Christmas')}
        defaultValue={naming?.mode === 'rename' ? naming.category.name : ''}
        confirmLabel={naming?.mode === 'rename' ? tr('Rename') : tr('Create')}
        onSubmit={(name) => {
          const n = naming
          if (!n || !name.trim()) return
          if (n.mode === 'rename') void renameCategory(n.category, name)
          else void makeCategory(name, n.theme)
        }}
        onClose={() => setNaming(null)}
      />

      <ConfirmDialog
        open={removingCategory !== null}
        title={tr('Delete category “{name}”?', { name: removingCategory?.name ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (removingCategory) void removeCategory(removingCategory)
        }}
        onClose={() => setRemovingCategory(null)}
      />

      {menu}
    </>
  )
}
