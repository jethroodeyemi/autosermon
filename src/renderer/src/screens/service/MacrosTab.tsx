/**
 * Macros, in the rail pane, as ProPresenter's Macros panel: coloured tiles in
 * collections. A click runs a macro's actions (main/services/slide-actions.ts,
 * the same actions a slide can carry); its right-click menu adds it to or
 * moves it between collections, renames it, changes its colour and picture,
 * sets it to run at startup and adds actions to it. Edit… lists its actions.
 */
import { tr, trn } from '@shared/i18n'
import React, { useMemo, useRef, useState } from 'react'
import type { Id, Macro, MacroCollection } from '@shared/types'
import {
  MACRO_COLORS,
  MACRO_ICONS,
  copyOfMacro,
  macrosIn,
  newMacro,
  nextMacroName,
  withMacroAdded,
  withMacroAt,
  withMacroMoved
} from '@shared/macros'
import { actionKey, newAction, summariseSlideActions, type ActionDraft } from '@shared/slide-actions'
import { copyName } from '@shared/copy-name'
import { makeId } from '@shared/defaults'
import { folded } from '@shared/words'
import { useStore } from '@/store'
import { ConfirmDialog, PromptDialog, Select, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { awaitMediaPick } from '@/lib/mediaPick'
import { useActionChoices, useActionNames } from './slideActions'
import { MACRO_ICON_LABEL, MacroGlyph } from './macroIcons'
import { MacroDialog } from './MacroDialog'
import { isNumberIn, isOneOf, usePref } from './railPrefs'
import r from './rail.module.css'
import m from './macros.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const isText = (v: unknown): v is string => typeof v === 'string'

/** Cut and Copy, for Paste: what was taken, and whether it was taken away. */
let clip: { macro: Macro; cut: boolean } | null = null

export const MacrosTab: React.FC = () => {
  const macros = useStore((st) => st.macros)
  const collections = useStore((st) => st.macroCollections)
  const saveMacro = useStore((st) => st.saveMacro)
  const deleteMacro = useStore((st) => st.deleteMacro)
  const saveMacroCollections = useStore((st) => st.saveMacroCollections)
  const triggerMacro = useStore((st) => st.triggerMacro)
  const setOverlay = useStore((st) => st.setOverlay)
  const names = useActionNames()
  const choices = useActionChoices()
  const { push } = useToast()
  const { menu, openAt, openUnder } = useMenu()

  const [picked, setPicked] = usePref<string>('autosermon.macros.collection', '', isText)
  const [view, setView] = usePref<'grid' | 'list'>('autosermon.macros.view', 'grid', isOneOf('grid', 'list'))
  const [size, setSize] = usePref<number>('autosermon.macros.size', 96, isNumberIn(64, 200))
  const [filter, setFilter] = useState('')
  const [fired, setFired] = useState<Id | null>(null)
  const firedTimer = useRef<number | undefined>(undefined)
  const [editing, setEditing] = useState<Id | null>(null)
  const [renaming, setRenaming] = useState<Macro | null>(null)
  const [deleting, setDeleting] = useState<Macro | null>(null)
  const [stageFor, setStageFor] = useState<Id | null>(null)
  const [collectionPrompt, setCollectionPrompt] = useState<'new' | 'rename' | null>(null)
  const [deletingCollection, setDeletingCollection] = useState(false)
  const [drag, setDrag] = useState<{ id: Id; over: Id | null } | null>(null)

  const current: MacroCollection | undefined = collections.find((c) => c.id === picked) ?? collections[0]
  const inCurrent = useMemo(() => macrosIn(current, macros), [current, macros])
  const query = folded(filter.trim())
  const shown = query ? inCurrent.filter((x) => folded(x.name).includes(query)) : inCurrent

  /* ------------------------------------------------------------ doing */

  const fail = (text: (reason: string) => string) => (err: unknown) => push('error', text(errorText(err)))

  const run = (macro: Macro): void => {
    window.clearTimeout(firedTimer.current)
    setFired(macro.id)
    firedTimer.current = window.setTimeout(() => setFired(null), 500)
    void triggerMacro(macro.id).catch(fail((reason) => tr('Could not run “{name}”. {reason}', { name: macro.name, reason })))
  }

  /** Changes a macro as the library has it now and saves it. */
  const update = (id: Id, mutate: (x: Macro) => Macro): void => {
    const latest = useStore.getState().macros.find((x) => x.id === id)
    if (latest) void saveMacro(mutate(latest)).catch(fail((reason) => tr('Could not save “{name}”. {reason}', { name: latest.name, reason })))
  }

  const addAction = (id: Id, draft: ActionDraft): void =>
    update(id, (x) => {
      const action = newAction(draft)
      return x.actions.some((a) => actionKey(a) === actionKey(action)) ? x : { ...x, actions: [...x.actions, action] }
    })

  const pickMedia = (id: Id): void => {
    awaitMediaPick((assetId) => addAction(id, { kind: 'media', assetId }))
    setOverlay({ mediaModal: 'pick' })
  }

  const setCollections = (next: MacroCollection[]): void => {
    void saveMacroCollections(next).catch(fail((reason) => tr('Could not change the collections. {reason}', { reason })))
  }

  const create = async (): Promise<void> => {
    try {
      const saved = await saveMacro(newMacro(nextMacroName(macros)), current?.id)
      setEditing(saved.id)
    } catch (err) {
      fail((reason) => tr('Could not create a macro. {reason}', { reason }))(err)
    }
  }

  const paste = async (): Promise<void> => {
    if (!clip) return
    const { macro, cut } = clip
    // A cut macro comes back as itself, so the slides and macros that run it still do.
    const back = cut && !useStore.getState().macros.some((x) => x.id === macro.id)
    const next = back ? macro : copyOfMacro(macro, copyName(macro.name, macros.map((x) => x.name)))
    try {
      await saveMacro(next, current?.id)
      if (back) clip = { macro, cut: false }
    } catch (err) {
      fail((reason) => tr('Could not paste the macro. {reason}', { reason }))(err)
    }
  }

  /* ------------------------------------------------------------ menus */

  const menuFor = (macro: Macro): MenuItemSpec[] => {
    const others = collections.filter((c) => c.id !== current?.id)
    const homes = collections.filter((c) => c.macroIds.includes(macro.id))
    return [
      { label: tr('Edit…'), onSelect: () => setEditing(macro.id) },
      { sep: true },
      {
        label: tr('Add to'),
        items: others.length
          ? others.map((c) => ({
              label: c.name,
              disabled: c.macroIds.includes(macro.id),
              onSelect: () => setCollections(withMacroAdded(collections, c.id, macro.id))
            }))
          : [{ label: tr('No other collections'), disabled: true }]
      },
      {
        label: tr('Move to'),
        items: others.length
          ? others.map((c) => ({ label: c.name, onSelect: () => current && setCollections(withMacroMoved(collections, current.id, c.id, macro.id)) }))
          : [{ label: tr('No other collections'), disabled: true }]
      },
      // In another collection too: it can leave this one and still be found.
      ...(current && homes.length > 1
        ? [
            {
              label: tr('Remove from “{name}”', { name: current.name }),
              onSelect: () => setCollections(collections.map((c) => (c.id === current.id ? { ...c, macroIds: c.macroIds.filter((id) => id !== macro.id) } : c)))
            }
          ]
        : []),
      { label: tr('Rename'), onSelect: () => setRenaming(macro) },
      {
        label: tr('Change color'),
        items: MACRO_COLORS.map((c) => ({
          label: c.label,
          dot: c.hex,
          checked: macro.color === c.hex,
          onSelect: () => update(macro.id, (x) => ({ ...x, color: c.hex }))
        }))
      },
      {
        label: tr('Change icon'),
        items: MACRO_ICONS.map((icon) => ({
          label: (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <MacroGlyph icon={icon} size={14} />
              {MACRO_ICON_LABEL[icon]}
            </span>
          ),
          checked: macro.icon === icon,
          onSelect: () => update(macro.id, (x) => ({ ...x, icon }))
        }))
      },
      { label: tr('Trigger on startup'), checked: macro.startup, onSelect: () => update(macro.id, (x) => ({ ...x, startup: !x.startup })) },
      { sep: true },
      {
        label: tr('Add action'),
        items: choices({
          to: (draft) => () => addAction(macro.id, draft),
          pickMedia: () => pickMedia(macro.id),
          askStageMessage: () => setStageFor(macro.id),
          clearsSlide: true,
          macroId: macro.id
        })
      },
      { sep: true },
      {
        label: tr('Cut'),
        onSelect: () => {
          clip = { macro, cut: true }
          void deleteMacro(macro.id).catch(fail((reason) => tr('Could not cut “{name}”. {reason}', { name: macro.name, reason })))
        }
      },
      { label: tr('Copy'), onSelect: () => (clip = { macro, cut: false }) },
      { label: tr('Paste'), disabled: !clip, onSelect: () => void paste() },
      { label: tr('Duplicate'), onSelect: () => void saveMacro(copyOfMacro(macro, copyName(macro.name, macros.map((x) => x.name))), current?.id).catch(fail((reason) => tr('Could not duplicate. {reason}', { reason }))) },
      { sep: true },
      { label: tr('Delete'), danger: true, onSelect: () => setDeleting(macro) }
    ]
  }

  const backgroundMenu = (): MenuItemSpec[] => [
    { label: tr('New macro'), onSelect: () => void create() },
    { label: tr('Paste'), disabled: !clip, onSelect: () => void paste() }
  ]

  const collectionMenu = (): MenuItemSpec[] => [
    { label: tr('New collection…'), onSelect: () => setCollectionPrompt('new') },
    { label: tr('Rename collection…'), disabled: !current, onSelect: () => setCollectionPrompt('rename') },
    {
      label: tr('Delete collection'),
      danger: true,
      disabled: collections.length < 2,
      title: collections.length < 2 ? tr('At least one collection is required') : undefined,
      onSelect: () => setDeletingCollection(true)
    }
  ]

  /* ------------------------------------------------------------ tiles */

  const drop = (target: Id | null): void => {
    if (!drag || !current) return
    const rest = current.macroIds.filter((id) => id !== drag.id)
    const at = target === null ? rest.length : Math.max(0, rest.indexOf(target))
    setDrag(null)
    setCollections(withMacroAt(collections, current.id, drag.id, at))
  }

  const tile = (macro: Macro): React.ReactNode => {
    const summary = macro.actions.length ? summariseSlideActions(macro.actions, names) : tr('No actions')
    const list = view === 'list'
    const face = (
      <span className={list ? m.chip : m.face} style={{ background: macro.color }}>
        <MacroGlyph icon={macro.icon} size={list ? 16 : Math.round(Math.min(34, size / 3.2))} />
        {!list && macro.startup && <span className={m.startup} title={tr('Trigger on startup')} />}
      </span>
    )
    return (
      <button
        key={macro.id}
        type="button"
        className={cx(list ? r.row : m.tile, fired === macro.id && m.fired, drag?.over === macro.id && m.dropBefore, list && m.rowDrop)}
        data-macro-tile={macro.id}
        data-macro-startup={macro.startup || undefined}
        title={`${macro.name} · ${summary}`}
        draggable={!query}
        onClick={() => run(macro)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          openAt(e, menuFor(macro))
        }}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/x-autosermon-macro', macro.id)
          setDrag({ id: macro.id, over: null })
        }}
        onDragOver={(e) => {
          if (!drag || drag.id === macro.id) return
          e.preventDefault()
          if (drag.over !== macro.id) setDrag({ ...drag, over: macro.id })
        }}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          drop(macro.id)
        }}
        onDragEnd={() => setDrag(null)}
      >
        {list ? (
          <>
            {face}
            <span className={r.rowText}>
              <span className={r.rowName}>{macro.name}</span>
            </span>
            {macro.startup && <span className={m.meta}>{tr('Startup')}</span>}
            <span className={m.meta}>{trn(macro.actions.length, '{n} action', '{n} actions')}</span>
          </>
        ) : (
          <>
            {face}
            <span className={m.name}>{macro.name}</span>
          </>
        )}
      </button>
    )
  }

  /* ----------------------------------------------------------- render */

  return (
    <>
      <div className={r.toolbar}>
        <Select
          className={m.collection}
          value={current?.id ?? ''}
          aria-label={tr('Collection')}
          data-macro-collection={current?.id}
          onChange={(e) => setPicked(e.target.value)}
          options={collections.map((c) => ({ value: c.id, label: c.name }))}
        />
        <button type="button" className={r.iconBtn} title={tr('Collection')} aria-label={tr('Collection options')} onClick={(e) => openUnder(e, collectionMenu())}>
          ⋯
        </button>
        <input className={r.filter} placeholder={tr('Filter')} aria-label={tr('Filter macros')} value={filter} onChange={(e) => setFilter(e.target.value)} />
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
        <button type="button" className={r.iconBtn} title={tr('New macro')} aria-label={tr('New macro')} onClick={() => void create()}>
          +
        </button>
      </div>

      <div
        className={r.body}
        data-macros={current?.id}
        onContextMenu={(e) => {
          e.preventDefault()
          openAt(e, backgroundMenu())
        }}
        onDragOver={(e) => {
          if (drag) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          drop(null)
        }}
      >
        {shown.length === 0 ? (
          <p className={r.empty}>{inCurrent.length === 0 ? tr('No macros yet') : tr('No macros match “{text}”', { text: filter.trim() })}</p>
        ) : view === 'grid' ? (
          <div className={r.grid} style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
            {shown.map(tile)}
          </div>
        ) : (
          <div className={r.list}>{shown.map(tile)}</div>
        )}
      </div>

      {view === 'grid' && (
        <div className={r.footer}>
          <span className="spacer" />
          <input
            type="range"
            min={64}
            max={200}
            step={8}
            value={size}
            aria-label={tr('Tile size')}
            title={tr('Tile size')}
            style={{ width: 70 }}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        </div>
      )}

      {menu}

      <MacroDialog macroId={editing} onClose={() => setEditing(null)} askStageMessage={setStageFor} />

      <PromptDialog
        open={renaming !== null}
        title={tr('Rename macro')}
        label={tr('Name')}
        defaultValue={renaming?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(name) => {
          const target = renaming
          if (target && name.trim()) update(target.id, (x) => ({ ...x, name: name.trim() }))
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (deleting) void deleteMacro(deleting.id).catch(fail((reason) => tr('Could not delete “{name}”. {reason}', { name: deleting.name, reason })))
        }}
        onClose={() => setDeleting(null)}
      />
      <PromptDialog
        open={stageFor !== null}
        title={tr('Stage message')}
        label={tr('Message')}
        confirmLabel={tr('Add')}
        onSubmit={(text) => {
          if (stageFor) addAction(stageFor, { kind: 'stage-message', text })
        }}
        onClose={() => setStageFor(null)}
      />
      <PromptDialog
        open={collectionPrompt !== null}
        title={collectionPrompt === 'rename' ? tr('Rename collection') : tr('New collection')}
        label={tr('Name')}
        defaultValue={collectionPrompt === 'rename' ? (current?.name ?? '') : ''}
        confirmLabel={collectionPrompt === 'rename' ? tr('Rename') : tr('Create')}
        onSubmit={(name) => {
          const value = name.trim()
          if (!value) return
          if (collectionPrompt === 'rename' && current) {
            setCollections(collections.map((c) => (c.id === current.id ? { ...c, name: value } : c)))
          } else {
            const made: MacroCollection = { id: makeId(), name: value, macroIds: [] }
            setCollections([...collections, made])
            setPicked(made.id)
          }
        }}
        onClose={() => setCollectionPrompt(null)}
      />
      <ConfirmDialog
        open={deletingCollection}
        title={tr('Delete collection “{name}”?', { name: current?.name ?? '' })}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (current) setCollections(collections.filter((c) => c.id !== current.id))
          setPicked('')
        }}
        onClose={() => setDeletingCollection(false)}
      />
    </>
  )
}
