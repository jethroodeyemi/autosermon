/**
 * Props, in the rail pane.
 *
 * A click puts a prop up or takes it down. Several can be up at once, and a
 * prop that is up is marked the way a live slide is: a solid red edge when the
 * congregation can see it, dashed when it is up but the output is off or
 * blacked out.
 */
import React, { useState } from 'react'
import type { Prop } from '@shared/types'
import { useStore } from '@/store'
import { ConfirmDialog, PromptDialog, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { blankProp, copyProp } from '@/lib/overlays'
import { useAssetResolver } from './SlideCard'
import { TransitionSlider } from './TransitionSlider'
import { isNumberIn, isOneOf, usePref } from './railPrefs'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export const PropsTab: React.FC = () => {
  const props = useStore((st) => st.props)
  const program = useStore((st) => st.program)
  const saveProp = useStore((st) => st.saveProp)
  const deleteProp = useStore((st) => st.deleteProp)
  const clearProps = useStore((st) => st.clearProps)
  const openOverlayEditor = useStore((st) => st.openOverlayEditor)
  const resolveAsset = useAssetResolver()
  const { push } = useToast()
  const { menu, openAt } = useMenu()

  const [filter, setFilter] = useState('')
  const [view, setView] = usePref<'grid' | 'list'>('autosermon.props.view', 'grid', isOneOf('grid', 'list'))
  const [size, setSize] = usePref<number>('autosermon.props.size', 120, isNumberIn(80, 260))
  const [renaming, setRenaming] = useState<Prop | null>(null)
  const [deleting, setDeleting] = useState<Prop | null>(null)

  const up = new Set((program.props ?? []).map((p) => p.id))
  // Held rather than live: up, but nobody can see it. The slide grid's rule.
  const onWall = program.live && !program.blackout
  const heldWhy = program.blackout ? 'blacked out' : 'the output is off'
  const query = filter.trim().toLowerCase()
  const shown = query ? props.filter((p) => p.name.toLowerCase().includes(query)) : props

  const toggle = async (prop: Prop): Promise<void> => {
    try {
      await window.autosermon['program:toggleProp'](prop.id)
    } catch (err) {
      push('error', `Could not show “${prop.name}”. ${errorText(err)}`)
    }
  }

  const create = async (): Promise<void> => {
    try {
      const saved = await saveProp(blankProp())
      openOverlayEditor('prop', saved.id)
    } catch (err) {
      push('error', `Could not create a prop. ${errorText(err)}`)
    }
  }

  const clear = (): void => {
    void clearProps().catch((err: unknown) => push('error', `Could not clear the props. ${errorText(err)}`))
  }

  /** Named as the prop is now: the one the dialog opened on may have been changed since. */
  const rename = (prop: Prop, name: string): void => {
    const latest = props.find((p) => p.id === prop.id) ?? prop
    void saveProp({ ...latest, name }).catch((err: unknown) =>
      push('error', `Could not rename “${prop.name}”. ${errorText(err)}`)
    )
  }

  const remove = (prop: Prop): void => {
    void deleteProp(prop.id).catch((err: unknown) =>
      push('error', `Could not delete “${prop.name}”. ${errorText(err)}`)
    )
  }

  const menuFor = (prop: Prop): MenuItemSpec[] => [
    { label: up.has(prop.id) ? 'Hide' : 'Show', onSelect: () => void toggle(prop) },
    { label: 'Edit', onSelect: () => openOverlayEditor('prop', prop.id) },
    {
      label: 'Duplicate',
      onSelect: () =>
        void saveProp(copyProp(prop)).catch((err: unknown) => push('error', `Could not duplicate. ${errorText(err)}`))
    },
    { label: 'Rename', onSelect: () => setRenaming(prop) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(prop) }
  ]

  const marks = (prop: Prop): { live: boolean; held: boolean; title: string } => {
    const isUp = up.has(prop.id)
    return {
      live: isUp && onWall,
      held: isUp && !onWall,
      title: isUp && !onWall ? `${prop.name} · hidden while ${heldWhy}` : prop.name
    }
  }

  const thumb = (prop: Prop): React.ReactNode => (
    <span className={r.thumb}>
      <SlideViewAuto transparency still slide={prop.slide} resolveAsset={resolveAsset} />
    </span>
  )

  return (
    <>
      <div className={r.toolbar}>
        <input
          className={r.filter}
          placeholder="Filter"
          aria-label="Filter props"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          className={cx(r.iconBtn, view === 'grid' && r.iconBtnOn)}
          title="Grid"
          aria-label="Grid"
          aria-pressed={view === 'grid'}
          onClick={() => setView('grid')}
        >
          ▦
        </button>
        <button
          type="button"
          className={cx(r.iconBtn, view === 'list' && r.iconBtnOn)}
          title="List"
          aria-label="List"
          aria-pressed={view === 'list'}
          onClick={() => setView('list')}
        >
          ☰
        </button>
        <button type="button" className={r.iconBtn} title="New prop" aria-label="New prop" onClick={() => void create()}>
          +
        </button>
        <button
          type="button"
          className={r.iconBtn}
          title="Clear props"
          disabled={up.size === 0}
          onClick={clear}
        >
          Clear
        </button>
      </div>

      <div className={r.body}>
        {shown.length === 0 ? (
          <p className={r.empty}>{props.length === 0 ? 'No props yet' : `No props match “${filter.trim()}”`}</p>
        ) : view === 'grid' ? (
          <div className={r.grid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
            {shown.map((prop) => {
              const m = marks(prop)
              return (
                <button
                  key={prop.id}
                  type="button"
                  className={cx(r.tile, m.live && r.live, m.held && r.held)}
                  data-prop-tile={prop.id}
                  data-prop-live={m.live || undefined}
                  data-prop-held={m.held || undefined}
                  aria-pressed={up.has(prop.id)}
                  title={m.title}
                  onClick={() => void toggle(prop)}
                  onContextMenu={(e) => openAt(e, menuFor(prop))}
                >
                  {thumb(prop)}
                  <span className={r.name}>{prop.name}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className={r.list}>
            {shown.map((prop) => {
              const m = marks(prop)
              return (
                <button
                  key={prop.id}
                  type="button"
                  className={cx(r.row, m.live && r.live, m.held && r.held)}
                  data-prop-tile={prop.id}
                  data-prop-live={m.live || undefined}
                  data-prop-held={m.held || undefined}
                  aria-pressed={up.has(prop.id)}
                  title={m.title}
                  onClick={() => void toggle(prop)}
                  onContextMenu={(e) => openAt(e, menuFor(prop))}
                >
                  <span className={r.rowThumb}>{thumb(prop)}</span>
                  <span className={r.rowText}>
                    <span className={r.rowName}>{prop.name}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className={r.footer}>
        <TransitionSlider />
        {view === 'grid' && (
          <input
            type="range"
            min={80}
            max={260}
            step={10}
            value={size}
            aria-label="Thumbnail size"
            title="Thumbnail size"
            style={{ width: 70 }}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        )}
      </div>

      {menu}

      <PromptDialog
        open={renaming !== null}
        title="Rename prop"
        label="Name"
        defaultValue={renaming?.name ?? ''}
        confirmLabel="Rename"
        onSubmit={(name) => {
          const target = renaming
          if (target && name.trim()) rename(target, name.trim())
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (deleting) remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}
