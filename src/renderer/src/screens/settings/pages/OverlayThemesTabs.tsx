/**
 * Settings › Themes › Props and › Messages.
 *
 * Props are designed like slides and shown above them; message themes are
 * the looks messages are shown in. Both open in the same editor the slides
 * do, and both are kept with the library.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { MessageTheme, Prop, Slide } from '@shared/types'
import { messageTextLayerId } from '@shared/messages'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Empty, PromptDialog, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { blankMessageTheme, blankProp, copyMessageTheme, copyProp } from '@/lib/overlays'
import { PageHead, RangeRow, Stack } from '../SettingsScreen'
import c from '../settings.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Transparent designs are shown over the editor's checkerboard, so what shows through is plain. */
const CHECKER: React.CSSProperties = {
  position: 'relative',
  aspectRatio: '16 / 9',
  overflow: 'hidden',
  lineHeight: 0,
  background: 'var(--checker)'
}

/** One design in the grid: a preview with Edit and Duplicate on hover, and its name. */
const DesignCard: React.FC<{
  id: string
  name: string
  slide: Slide
  message?: { layerId: string | null; text: string }
  onEdit: () => void
  onDuplicate: () => void
  menu: (e: React.MouseEvent) => void
}> = ({ id, name, slide, message, onEdit, onDuplicate, menu }) => {
  const resolveAsset = useAssetResolver()
  return (
    <div className={c.themeCard} data-design={id} title="Right-click for options" onContextMenu={menu}>
      <div style={CHECKER}>
        <SlideViewAuto transparency still
          slide={slide}
          resolveAsset={resolveAsset}
          message={message ? { layerId: message.layerId, text: message.text, values: {} } : undefined}
        />
        <div className={c.themeOverlay}>
          <button type="button" className={`${c.circleBtn} ${c.circleBtnPrimary}`} title="Edit" onClick={onEdit}>
            ✎
          </button>
          <button type="button" className={c.circleBtn} title="Duplicate" onClick={onDuplicate}>
            ⧉
          </button>
        </div>
      </div>
      <div className={c.themeMeta}>
        <span className={c.themeName}>{name}</span>
      </div>
    </div>
  )
}

/** The fade both layers use, written once the slider has stopped. */
const TransitionCard: React.FC = () => {
  const fadeMs = useStore((st) => st.settings?.props?.fadeMs ?? 600)
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()
  const [draft, setDraft] = useState<number | null>(null)
  const pending = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(pending.current), [])
  return (
    <Card>
      <RangeRow
        label="Transition"
        desc="How long props and messages take to fade"
        value={(draft ?? fadeMs) / 1000}
        min={0}
        max={3}
        step={0.1}
        unit="s"
        onChange={(seconds) => {
          const ms = Math.round(seconds * 1000)
          setDraft(ms)
          window.clearTimeout(pending.current)
          pending.current = window.setTimeout(() => {
            void patchSettings({ props: { fadeMs: ms } })
              .catch((err: unknown) => push('error', `Could not change the transition. ${errorText(err)}`))
              .finally(() => setDraft(null))
          }, 250)
        }}
      />
    </Card>
  )
}

export const PropsThemesTab: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const props = useStore((st) => st.props)
  const saveProp = useStore((st) => st.saveProp)
  const deleteProp = useStore((st) => st.deleteProp)
  const openOverlayEditor = useStore((st) => st.openOverlayEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [renaming, setRenaming] = useState<Prop | null>(null)
  const [deleting, setDeleting] = useState<Prop | null>(null)

  const create = async (): Promise<void> => {
    try {
      const saved = await saveProp(blankProp())
      openOverlayEditor('prop', saved.id)
    } catch (err) {
      push('error', `Could not make a prop. ${errorText(err)}`)
    }
  }

  const duplicate = (p: Prop): void => {
    void saveProp(copyProp(p)).then(
      () => push('success', `Duplicated “${p.name}”.`),
      (err: unknown) => push('error', `Could not duplicate. ${errorText(err)}`)
    )
  }

  /** The name as the prop is now: the one the dialog opened on may have been changed since. */
  const rename = (p: Prop, name: string): void => {
    const latest = props.find((x) => x.id === p.id) ?? p
    void saveProp({ ...latest, name }).catch((err: unknown) =>
      push('error', `Could not rename “${p.name}”. ${errorText(err)}`)
    )
  }

  const remove = (p: Prop): void => {
    void deleteProp(p.id).catch((err: unknown) => push('error', `Could not delete “${p.name}”. ${errorText(err)}`))
  }

  const menuFor = (p: Prop): MenuItemSpec[] => [
    { label: 'Edit', onSelect: () => openOverlayEditor('prop', p.id) },
    { label: 'Duplicate', onSelect: () => duplicate(p) },
    { label: 'Rename', onSelect: () => setRenaming(p) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(p) }
  ]

  return (
    <>
      <PageHead
        id="themes"
        actions={
          <Button variant="primary" onClick={() => void create()}>
            + New prop
          </Button>
        }
      />
      {tabs}
      <Stack>
        <TransitionCard />
        <Card title="Props">
          {props.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>
                No props yet
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  + New prop
                </Button>
              </Empty>
            </div>
          ) : (
            <div className={c.themeGrid}>
              {props.map((p) => (
                <DesignCard
                  key={p.id}
                  id={p.id}
                  name={p.name}
                  slide={p.slide}
                  onEdit={() => openOverlayEditor('prop', p.id)}
                  onDuplicate={() => duplicate(p)}
                  menu={(e) => openAt(e, menuFor(p))}
                />
              ))}
              <button type="button" className={c.themeNew} onClick={() => void create()}>
                <span className={c.themeNewPlus}>+</span>
                New prop
              </button>
            </div>
          )}
        </Card>
      </Stack>

      <PromptDialog
        open={renaming !== null}
        title="Rename prop"
        label="Name"
        defaultValue={renaming?.name ?? ''}
        onSubmit={(name) => {
          if (renaming && name.trim()) rename(renaming, name.trim())
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="If it is up, it comes off the screens."
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (deleting) remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
      {menu}
    </>
  )
}

export const MessageThemesTab: React.FC<{ tabs: React.ReactNode }> = ({ tabs }) => {
  const themes = useStore((st) => st.messageThemes)
  const messages = useStore((st) => st.messages)
  const saveMessageTheme = useStore((st) => st.saveMessageTheme)
  const deleteMessageTheme = useStore((st) => st.deleteMessageTheme)
  const openOverlayEditor = useStore((st) => st.openOverlayEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [renaming, setRenaming] = useState<MessageTheme | null>(null)
  const [deleting, setDeleting] = useState<MessageTheme | null>(null)

  const create = async (): Promise<void> => {
    try {
      const saved = await saveMessageTheme(blankMessageTheme())
      openOverlayEditor('messageTheme', saved.id)
    } catch (err) {
      push('error', `Could not make a message theme. ${errorText(err)}`)
    }
  }

  const duplicate = (t: MessageTheme): void => {
    void saveMessageTheme(copyMessageTheme(t)).then(
      () => push('success', `Duplicated “${t.name}”.`),
      (err: unknown) => push('error', `Could not duplicate. ${errorText(err)}`)
    )
  }

  /** The theme as it is now: the one the dialog opened on may have been changed since. */
  const rename = (t: MessageTheme, name: string): void => {
    const latest = themes.find((x) => x.id === t.id) ?? t
    void saveMessageTheme({ ...latest, name }).catch((err: unknown) =>
      push('error', `Could not rename “${t.name}”. ${errorText(err)}`)
    )
  }

  const remove = (t: MessageTheme): void => {
    void deleteMessageTheme(t.id).catch((err: unknown) =>
      push('error', `Could not delete “${t.name}”. ${errorText(err)}`)
    )
  }

  const menuFor = (t: MessageTheme): MenuItemSpec[] => [
    { label: 'Edit', onSelect: () => openOverlayEditor('messageTheme', t.id) },
    { label: 'Duplicate', onSelect: () => duplicate(t) },
    { label: 'Rename', onSelect: () => setRenaming(t) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(t) }
  ]

  const usedBy = deleting ? messages.filter((m) => m.themeId === deleting.id).length : 0

  return (
    <>
      <PageHead
        id="themes"
        actions={
          <Button variant="primary" onClick={() => void create()}>
            + New message theme
          </Button>
        }
      />
      {tabs}
      <Stack>
        <Card title="Message themes">
          {themes.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>
                No message themes yet
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  + New message theme
                </Button>
              </Empty>
            </div>
          ) : (
            <div className={c.themeGrid}>
              {themes.map((t) => (
                <DesignCard
                  key={t.id}
                  id={t.id}
                  name={t.name}
                  slide={t.slide}
                  message={{ layerId: messageTextLayerId(t.slide, t.textLayerId), text: 'Message text' }}
                  onEdit={() => openOverlayEditor('messageTheme', t.id)}
                  onDuplicate={() => duplicate(t)}
                  menu={(e) => openAt(e, menuFor(t))}
                />
              ))}
              <button type="button" className={c.themeNew} onClick={() => void create()}>
                <span className={c.themeNewPlus}>+</span>
                New message theme
              </button>
            </div>
          )}
        </Card>
      </Stack>

      <PromptDialog
        open={renaming !== null}
        title="Rename message theme"
        label="Name"
        defaultValue={renaming?.name ?? ''}
        onSubmit={(name) => {
          if (renaming && name.trim()) rename(renaming, name.trim())
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message={
          usedBy > 0
            ? `${usedBy} message${usedBy === 1 ? '' : 's'} will use the first theme left.`
            : 'This cannot be undone.'
        }
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (deleting) remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
      {menu}
    </>
  )
}
