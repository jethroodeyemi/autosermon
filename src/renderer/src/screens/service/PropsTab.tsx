/**
 * Props, in the rail pane.
 *
 * A click puts a prop up or takes it down. Several can be up at once, and a
 * prop that is up is marked the way a live slide is: a solid red edge when the
 * congregation can see it, dashed when it is up but the output is off or
 * blacked out.
 */
import { tr } from '@shared/i18n'
import React, { useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Prop } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { useStore } from '@/store'
import { ConfirmDialog, PromptDialog, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { blankProp, copyProp } from '@/lib/overlays'
import { overlayMotion } from '@shared/overlay-transition'
import { folded } from '@shared/words'
import { useAssetResolver } from './SlideCard'
import { TransitionButton, type TransitionSample } from './TransitionButton'
import { isNumberIn, isOneOf, usePref } from './railPrefs'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What a tile does, read when it happens: one object for the tab's life, so a memoised tile never draws again for a new function. */
interface PropHandlers {
  toggle: (prop: Prop) => void
  menu: (e: React.MouseEvent, prop: Prop) => void
}

interface PropTileProps {
  prop: Prop
  list: boolean
  up: boolean
  /** Up and on the screens. */
  live: boolean
  /** Up while the output is off or blacked out. */
  held: boolean
  heldWhy: string
  resolveAsset: (id: string) => string | undefined
  on: PropHandlers
}

/**
 * One prop, a tile in the grid or a row in the list.
 *
 * Memoised: the program is replaced at every slide, verse and volume step,
 * and every prop's picture used to draw again with it. A tile draws again
 * only when its prop or its marks change.
 */
const PropTileView: React.FC<PropTileProps> = ({ prop, list, up, live, held, heldWhy, resolveAsset, on }) => {
  const thumb = (
    <span className={r.thumb}>
      <SlideViewAuto transparency still frame={CANVAS} slide={prop.slide} resolveAsset={resolveAsset} />
    </span>
  )
  return (
    <button
      type="button"
      className={cx(list ? r.row : r.tile, live && r.live, held && r.held)}
      data-prop-tile={prop.id}
      data-prop-live={live || undefined}
      data-prop-held={held || undefined}
      aria-pressed={up}
      title={held ? `${prop.name} · ${heldWhy}` : prop.name}
      onClick={() => on.toggle(prop)}
      onContextMenu={(e) => on.menu(e, prop)}
    >
      {list ? (
        <>
          <span className={r.rowThumb}>{thumb}</span>
          <span className={r.rowText}>
            <span className={r.rowName}>{prop.name}</span>
          </span>
        </>
      ) : (
        <>
          {thumb}
          <span className={r.name}>{prop.name}</span>
        </>
      )}
    </button>
  )
}

const PropTile = React.memo(PropTileView)

export const PropsTab: React.FC = () => {
  const props = useStore((st) => st.props)
  /*
   * The program, a field at a time: it is replaced at every slide, and the
   * tab only cares which props are up and whether the screens show them.
   */
  const upIds = useStore(useShallow((st) => (st.program.props ?? []).map((p) => p.id)))
  const programLive = useStore((st) => st.program.live)
  const programBlackout = useStore((st) => st.program.blackout)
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

  const up = useMemo(() => new Set(upIds), [upIds])
  /** What the Transition preview plays: the first prop with no animations of its own. */
  const sample = useMemo(
    (): TransitionSample => ({ slide: (props.find((p) => !overlayMotion(p.slide).own) ?? blankProp()).slide }),
    [props]
  )
  const someMove = useMemo(() => props.some((p) => overlayMotion(p.slide).own), [props])
  // Held rather than live: up, but nobody can see it. The slide grid's rule.
  const onWall = programLive && !programBlackout
  const heldWhy = programBlackout ? tr('hidden while blacked out') : tr('hidden while the audience screens are off')
  const query = folded(filter.trim())
  const shown = query ? props.filter((p) => folded(p.name).includes(query)) : props

  const toggle = async (prop: Prop): Promise<void> => {
    try {
      await window.autosermon['program:toggleProp'](prop.id)
    } catch (err) {
      push('error', tr('Could not show “{name}”. {reason}', { name: prop.name, reason: errorText(err) }))
    }
  }

  const create = async (): Promise<void> => {
    try {
      const saved = await saveProp(blankProp())
      openOverlayEditor('prop', saved.id)
    } catch (err) {
      push('error', tr('Could not create a prop. {reason}', { reason: errorText(err) }))
    }
  }

  const clear = (): void => {
    void clearProps().catch((err: unknown) => push('error', tr('Could not clear the props. {reason}', { reason: errorText(err) })))
  }

  /** Named as the prop is now: the one the dialog opened on may have been changed since. */
  const rename = (prop: Prop, name: string): void => {
    const latest = props.find((p) => p.id === prop.id) ?? prop
    void saveProp({ ...latest, name }).catch((err: unknown) =>
      push('error', tr('Could not rename “{name}”. {reason}', { name: prop.name, reason: errorText(err) }))
    )
  }

  const remove = (prop: Prop): void => {
    void deleteProp(prop.id).catch((err: unknown) =>
      push('error', tr('Could not delete “{name}”. {reason}', { name: prop.name, reason: errorText(err) }))
    )
  }

  const menuFor = (prop: Prop): MenuItemSpec[] => [
    { label: up.has(prop.id) ? tr('Hide') : tr('Show'), onSelect: () => void toggle(prop) },
    { label: tr('Edit'), onSelect: () => openOverlayEditor('prop', prop.id) },
    {
      label: tr('Duplicate'),
      onSelect: () =>
        void saveProp(copyProp(prop, props)).catch((err: unknown) => push('error', tr('Could not duplicate. {reason}', { reason: errorText(err) })))
    },
    { label: tr('Rename'), onSelect: () => setRenaming(prop) },
    { sep: true },
    { label: tr('Delete'), danger: true, onSelect: () => setDeleting(prop) }
  ]

  const handlers = useRef<PropHandlers | null>(null)
  handlers.current = {
    toggle: (prop) => void toggle(prop),
    menu: (e, prop) => openAt(e, menuFor(prop))
  }
  const on = useMemo<PropHandlers>(
    () => ({
      toggle: (prop) => handlers.current?.toggle(prop),
      menu: (e, prop) => handlers.current?.menu(e, prop)
    }),
    []
  )

  const tile = (prop: Prop, list: boolean): React.ReactNode => {
    const isUp = up.has(prop.id)
    const held = isUp && !onWall
    return (
      <PropTile
        key={prop.id}
        prop={prop}
        list={list}
        up={isUp}
        live={isUp && onWall}
        held={held}
        heldWhy={held ? heldWhy : ''}
        resolveAsset={resolveAsset}
        on={on}
      />
    )
  }

  return (
    <>
      <div className={r.toolbar}>
        <input
          className={r.filter}
          placeholder={tr('Filter')}
          aria-label={tr('Filter props')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          className={cx(r.iconBtn, view === 'grid' && r.iconBtnOn)}
          title={tr('Grid')}
          aria-label={tr('Grid')}
          aria-pressed={view === 'grid'}
          onClick={() => setView('grid')}
        >
          ▦
        </button>
        <button
          type="button"
          className={cx(r.iconBtn, view === 'list' && r.iconBtnOn)}
          title={tr('List')}
          aria-label={tr('List')}
          aria-pressed={view === 'list'}
          onClick={() => setView('list')}
        >
          ☰
        </button>
        <button type="button" className={r.iconBtn} title={tr('New prop')} aria-label={tr('New prop')} onClick={() => void create()}>
          +
        </button>
        <button
          type="button"
          className={r.iconBtn}
          title={tr('Clear props')}
          disabled={up.size === 0}
          onClick={clear}
        >
          {tr('Clear')}
        </button>
      </div>

      <div className={r.body}>
        {shown.length === 0 ? (
          <p className={r.empty}>{props.length === 0 ? tr('No props yet') : tr('No props match “{text}”', { text: filter.trim() })}</p>
        ) : view === 'grid' ? (
          <div className={r.grid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
            {shown.map((prop) => tile(prop, false))}
          </div>
        ) : (
          <div className={r.list}>{shown.map((prop) => tile(prop, true))}</div>
        )}
      </div>

      <div className={r.footer}>
        <TransitionButton
          layer="props"
          sample={sample}
          note={someMove ? tr('Props with animations use their own') : undefined}
        />
        <span style={{ flex: 1 }} />
        {view === 'grid' && (
          <input
            type="range"
            min={80}
            max={260}
            step={10}
            value={size}
            aria-label={tr('Thumbnail size')}
            title={tr('Thumbnail size')}
            style={{ width: 70 }}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        )}
      </div>

      {menu}

      <PromptDialog
        open={renaming !== null}
        title={tr('Rename prop')}
        label={tr('Name')}
        defaultValue={renaming?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(name) => {
          const target = renaming
          if (target && name.trim()) rename(target, name.trim())
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (deleting) remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}
