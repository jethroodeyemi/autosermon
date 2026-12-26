/**
 * Settings › Themes › Stage.
 *
 * The stage layouts: what a stage screen shows. Each card is painted by the
 * StageView a stage screen uses, with what is up now and, where nothing is,
 * the name of what would be there. Edit opens the stage layout editor.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useState } from 'react'
import type { StageLayout } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { placePage, sizeOf } from '@shared/sizes'
import { blankStageLayout, isStageOutput, newStageObject, stageLayoutFor } from '@shared/stage'
import { useStore } from '@/store'
import { Badge, Button, Card, ConfirmDialog, PromptDialog, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { StageViewAuto } from '@/components/slide/StageView'
import { useAssetResolver } from '@/lib/assets'
import { PageHead, Stack } from '../SettingsScreen'
import c from '../settings.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/*
 * One layout's picture, with its own subscriptions: a running timer redraws
 * the pictures each second, not the page around them. It is a picture of a
 * screen nobody watches move, so the slide's video shows as its poster rather
 * than playing once for every card.
 */
const StagePreview = React.memo(function StagePreview({ layout }: { layout: StageLayout }) {
  const program = useStore((st) => st.program)
  const themes = useStore((st) => st.themes)
  const stageLayouts = useStore((st) => st.stageLayouts)
  const items = useStore((st) => st.items)
  const timerSeconds = useStore((st) => st.timer.remaining)
  const timerActive = useStore((st) => st.timer.running)
  const timerLabel = useStore((st) => st.timer.label ?? undefined)
  const resolveAsset = useAssetResolver()
  const itemName = useCallback((id: string) => items.find((i) => i.id === id)?.name, [items])
  return (
    <StageViewAuto
      layout={layout}
      state={program}
      themes={themes}
      timerSeconds={timerSeconds}
      timerActive={timerActive}
      timerLabel={timerLabel}
      resolveAsset={resolveAsset}
      itemName={itemName}
      preview
      placeholders
      still
      stageLayouts={stageLayouts}
    />
  )
})

/** A layout of any shape, whole in the middle of its 16:9 card. */
const wholeInCard = (layout: StageLayout): React.CSSProperties => {
  const at = placePage(sizeOf(layout), CANVAS)
  return { position: 'absolute', left: `${(at.x / CANVAS.width) * 100}%`, top: `${(at.y / CANVAS.height) * 100}%`, width: `${(at.w / CANVAS.width) * 100}%` }
}

export const StageLayoutsTab: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const stageLayouts = useStore((st) => st.stageLayouts)
  const outputs = useStore((st) => st.program.outputs)
  const saveStageLayout = useStore((st) => st.saveStageLayout)
  const deleteStageLayout = useStore((st) => st.deleteStageLayout)
  const duplicateStageLayout = useStore((st) => st.duplicateStageLayout)
  const openStageEditor = useStore((st) => st.openStageEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [renaming, setRenaming] = useState<StageLayout | null>(null)
  const [deleting, setDeleting] = useState<StageLayout | null>(null)

  const screens = outputs.filter((o) => isStageOutput(o))
  const usedBy = (l: StageLayout): string[] =>
    screens.filter((o) => stageLayoutFor(stageLayouts, o)?.id === l.id).map((o) => o.name)

  const create = async (): Promise<void> => {
    try {
      const layout = blankStageLayout()
      layout.objects = [newStageObject('current-text')]
      const saved = await saveStageLayout(layout)
      openStageEditor(saved.id)
    } catch (err) {
      push('error', tr('Could not make a layout. {reason}', { reason: errorText(err) }))
    }
  }

  const duplicate = (l: StageLayout): void => {
    void duplicateStageLayout(l.id).then(
      () => push('success', tr('Duplicated “{name}”.', { name: l.name })),
      (err: unknown) => push('error', tr('Could not duplicate. {reason}', { reason: errorText(err) }))
    )
  }

  /** Stage screens on it go back to the first layout before it goes. */
  const remove = async (l: StageLayout): Promise<void> => {
    try {
      for (const o of outputs.filter((x) => x.stageLayoutId === l.id)) {
        await window.autosermon['program:updateOutput'](o.id, { stageLayoutId: null })
      }
      await deleteStageLayout(l.id)
    } catch (err) {
      push('error', tr('Could not delete “{name}”. {reason}', { name: l.name, reason: errorText(err) }))
    }
  }

  const menuFor = (l: StageLayout): MenuItemSpec[] => [
    { label: tr('Edit'), onSelect: () => openStageEditor(l.id) },
    { label: tr('Duplicate'), onSelect: () => duplicate(l) },
    { label: tr('Rename'), onSelect: () => setRenaming(l) },
    { sep: true },
    // One stays, for a stage screen to fall back to.
    { label: tr('Delete'), danger: true, disabled: stageLayouts.length <= 1, title: stageLayouts.length <= 1 ? tr('At least one layout is required') : undefined, onSelect: () => setDeleting(l) }
  ]

  return (
    <>
      <PageHead
        id="themes"
        actions={
          <Button variant="primary" onClick={() => void create()}>
            {tr('+ New layout')}
          </Button>
        }
      />
      {tabs}
      <Stack>
        <Card title={tr('Stage layouts')}>
          <div className={c.themeGrid}>
            {stageLayouts.map((l) => {
              const on = usedBy(l)
              return (
                <div
                  key={l.id}
                  className={c.themeCard}
                  data-stage-layout-card={l.id}
                  title={tr('Right-click for options')}
                  onContextMenu={(e) => openAt(e, menuFor(l))}
                >
                  <div style={{ position: 'relative', aspectRatio: '16 / 9', overflow: 'hidden', background: '#000' }}>
                    <div style={wholeInCard(l)}>
                      <StagePreview layout={l} />
                    </div>
                    <div className={c.themeOverlay}>
                      <button
                        type="button"
                        className={`${c.circleBtn} ${c.circleBtnPrimary}`}
                        title={tr('Edit')}
                        onClick={() => openStageEditor(l.id)}
                      >
                        ✎
                      </button>
                      <button type="button" className={c.circleBtn} title={tr('Duplicate')} onClick={() => duplicate(l)}>
                        ⧉
                      </button>
                    </div>
                  </div>
                  <div className={c.themeMeta}>
                    <span className={c.themeName}>{l.name}</span>
                    <span className={c.themeCount}>{on.length ? on.join(', ') : ''}</span>
                    <Badge>{l.system ? tr('System') : tr('Yours')}</Badge>
                  </div>
                </div>
              )
            })}
            <button type="button" className={c.themeNew} onClick={() => void create()}>
              <span className={c.themeNewPlus}>+</span>
              {tr('New layout')}
            </button>
          </div>
        </Card>
      </Stack>

      <PromptDialog
        open={renaming !== null}
        title={tr('Rename layout')}
        label={tr('Name')}
        defaultValue={renaming?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(name) => {
          const stored = renaming ? stageLayouts.find((x) => x.id === renaming.id) : undefined
          if (stored && name.trim()) {
            void saveStageLayout({ ...stored, name: name.trim() }).catch((err: unknown) =>
              push('error', tr('Could not rename. {reason}', { reason: errorText(err) }))
            )
          }
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        message={deleting && usedBy(deleting).length > 0 ? tr('Used by {screens}', { screens: usedBy(deleting).join(', ') }) : undefined}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
      {menu}
    </>
  )
}
