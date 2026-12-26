/**
 * Stage layout editor.
 *
 * A full-screen overlay like the theme editor: the layouts down the
 * left, the canvas in the middle — painted by the same StageView a stage
 * screen uses, so what is arranged here is what the platform sees — and the
 * objects and the inspector on the right. Edits happen on a working copy with
 * its own undo history; Done, Ctrl+S and opening another layout write it
 * through the store, as leaving the slide editor does, and Discard changes
 * puts back the one the library has.
 *
 * It behaves like the slide editor: the same keys (Delete, Ctrl+C/X/V, Ctrl+D,
 * Ctrl+Z and Ctrl+Y, Ctrl+A, arrows, Ctrl+S, Esc), Shift- and Ctrl-click to
 * select several, and none of the service's own keys reaching the program
 * while it is open. The inspector has ProPresenter's two tabs: Shape (where
 * the box is and how it looks, and when it shows) and Text (the slide
 * editor's own text controls).
 */
import { tr, trn, trx } from '@shared/i18n'
import { settledValue, shownValue } from './editor/numberDraft'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  Id,
  LayoutRegion,
  Output,
  Rect,
  SlideCanvas,
  StageCondition,
  StageLayout,
  StageObject,
  StageObjectKind,
  StageShowWhen,
  TextLayer,
  TextStyle,
  TimerFormat
} from '@shared/types'
import { resizeObjects, resizeStageLayout, sizeOf, withSize } from '@shared/sizes'
import { SizeSelect } from '@/components/SizePicker'
import { SESSION_TIMER_ID, newTimerId, timerIdOf } from '@shared/timers'
import {
  STAGE_CONDITION_SOURCES,
  STAGE_CONDITION_TESTS,
  STAGE_OBJECT_LABELS,
  alignObjects,
  blankStageLayout,
  copyObjects,
  isSlidePicture,
  isAudienceOutput,
  isStageOutput,
  newStageObject,
  nudgeObjects,
  reorderObjects,
  restackObjects,
  stageLayoutFor
} from '@shared/stage'
import { useStore } from '@/store'
import { useUnsavedWork } from '@/hooks/useUnsavedWork'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import {
  Button,
  ConfirmDialog,
  Input,
  PromptDialog,
  Segmented,
  Select,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { StageView } from '@/components/slide/StageView'
import { TimerSelect } from '@/components/TimerSelect'
import { useAssetResolver } from '@/lib/assets'
import { keyLabel } from '@/lib/chord'
import { clipFrom, clipStageObjects, copyStageObjects } from '@/lib/editorClipboard'
import { NO_SNAP, RegionBox, SnapLines, type SnapState } from './layout/RegionBox'
import { HexField, toHex, withAlpha } from './layout/HexField'
import { InspectorText } from './editor/InspectorText'
import { SaveStatus } from './editor/SaveStatus'
import { discardAndLeave } from './editor/leave'
import s from './layout/layout.module.css'
import st from './layout/stage.module.css'
import { intersects } from '@shared/snap'
import ed from './editor/editor.module.css'

/** Objects that are pictures, with no words to style. */
const PICTURES: ReadonlySet<StageObjectKind> = new Set(['current-slide', 'next-slide', 'output'])

const GLYPH: Record<StageObjectKind, string> = {
  'current-slide': '▣',
  'next-slide': '▣',
  'current-text': 'T',
  'next-text': 'T',
  notes: '¶',
  clock: '◷',
  timer: '◔',
  message: '!',
  item: '≡',
  group: '#',
  text: 'Aa',
  output: '▭'
}

/** Rapid edits under one key, closer together than this, are one undo step. */
const COALESCE_MS = 500
const HISTORY_LIMIT = 100

/**
 * Copied objects, kept for as long as the window is open: a paste goes into
 * whichever layout is open then, so objects move between layouts.
 */
/** What a dragged object row carries, so a layout in the list can take a copy. */
export const STAGE_OBJECTS_DRAG = 'application/x-autosermon-stage-objects'

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** The rule the app's own shortcuts use (hooks/useHotkeys.ts): no shortcut steals a keystroke being typed. */
const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** Takes the keyboard back from an inspector field, so the editor's keys work on what was just picked. */
const releaseField = (): void => {
  const el = document.activeElement as HTMLElement | null
  if (el && isTypingTarget(el)) el.blur()
}

/** Canvas units to the percentages RegionBox works in, and back. */
const toPercent = (r: Rect, page: SlideCanvas): Rect => ({
  x: (r.x / page.width) * 100,
  y: (r.y / page.height) * 100,
  w: (r.w / page.width) * 100,
  h: (r.h / page.height) * 100
})
const toCanvas = (r: Rect, page: SlideCanvas): Rect => {
  const w = clamp(Math.round((r.w / 100) * page.width), 8, page.width)
  const h = clamp(Math.round((r.h / 100) * page.height), 8, page.height)
  return {
    x: clamp(Math.round((r.x / 100) * page.width), 0, page.width - w),
    y: clamp(Math.round((r.y / 100) * page.height), 0, page.height - h),
    w,
    h
  }
}

/**
 * An object as a region RegionBox can drag. Only its frame is drawn there; the
 * object itself is painted underneath by StageView, so its box colour is left
 * out rather than painted twice.
 */
const asRegion = (obj: StageObject, page: SlideCanvas): LayoutRegion => ({
  kind: 'message',
  rect: toPercent(obj.rect, page),
  style: { ...obj.style, boxBackground: null, stroke: null, shadow: null },
  visible: obj.visible
})

/** What an object is called in the list: a text object by its words, an output or a slide picture by its screen. */
const objectName = (obj: StageObject, outputs: readonly Output[]): string => {
  if (obj.kind === 'text' && obj.text?.trim()) return obj.text.trim().split('\n')[0]!
  if ((obj.kind === 'output' || isSlidePicture(obj.kind)) && obj.outputId) {
    return `${STAGE_OBJECT_LABELS[obj.kind]} · ${outputs.find((o) => o.id === obj.outputId)?.name ?? tr('not found')}`
  }
  return STAGE_OBJECT_LABELS[obj.kind]
}

/** A stage object as the slide editor's text controls see a text box. */
const asTextLayer = (obj: StageObject): TextLayer => ({
  id: obj.id,
  kind: 'text',
  name: STAGE_OBJECT_LABELS[obj.kind],
  rect: obj.rect,
  rotation: obj.rotation ?? 0,
  opacity: obj.opacity ?? 1,
  visible: obj.visible,
  locked: false,
  text: obj.text ?? '',
  style: obj.style,
  highlights: [],
  linkedKey: null
})

interface History {
  past: StageLayout[]
  present: StageLayout | null
  future: StageLayout[]
}

export const StageLayoutEditor: React.FC = () => {
  const target = useStore((x) => x.stageEditor)
  if (!target) return null
  return <Editor initialId={target.layoutId} hostId={target.outputId ?? null} />
}

const Editor: React.FC<{ initialId: Id | null; hostId: Id | null }> = ({ initialId, hostId }) => {
  const stageLayouts = useStore((x) => x.stageLayouts)
  const saveStageLayout = useStore((x) => x.saveStageLayout)
  const deleteStageLayout = useStore((x) => x.deleteStageLayout)
  const duplicateStageLayout = useStore((x) => x.duplicateStageLayout)
  const closeStageEditor = useStore((x) => x.closeStageEditor)
  const program = useStore((x) => x.program)
  const themes = useStore((x) => x.themes)
  const timer = useStore((x) => x.timer)
  const items = useStore((x) => x.items)
  const panels = useStore((x) => x.settings?.panels)
  const savePanelSizes = useStore((x) => x.savePanelSizes)
  const resolveAsset = useAssetResolver()
  const toast = useToast()
  const { menu, openAt, openUnder } = useMenu()

  const itemName = useCallback((id: string) => items.find((i) => i.id === id)?.name, [items])
  const stageScreens = program.outputs.filter((o) => isStageOutput(o))

  const find = (id: Id | null): StageLayout | null =>
    (id ? stageLayouts.find((l) => l.id === id) : undefined) ?? stageLayouts[0] ?? null

  /* --------------------------------------------------- the working copy */

  const [hist, setHist] = useState<History>(() => {
    const first = find(initialId)
    return { past: [], present: first ? clone(first) : null, future: [] }
  })
  // The layout the editor landed on because the one asked for was not in the list yet (see the effect after `load`).
  const fellBackTo = useRef<Id | null>(initialId && !stageLayouts.some((l) => l.id === initialId) ? (stageLayouts[0]?.id ?? null) : null)
  const draft = hist.present
  /*
   * The screen the editor was opened for, while the layout it was opened on is
   * the one being edited. Painted as that screen (so an Output object showing
   * it is named, not nested). Another layout in the list is not on that screen.
   */
  const onOpened = draft !== null && draft.id === find(initialId)?.id
  const host = onOpened ? (program.outputs.find((o) => o.id === hostId) ?? null) : null
  /** The layout as the library has it. State, not a ref: a second Save in a row changes nothing else, and the header kept saying "Unsaved changes". */
  const [kept, setKept] = useState<string>(() => JSON.stringify(draft))
  const dirty = draft !== null && JSON.stringify(draft) !== kept
  const coalesceRef = useRef<{ key: string; at: number } | null>(null)

  /**
   * Every change goes through here, onto the undo history. Changes under the
   * same `coalesce` key in quick succession — a drag, a run of arrow presses,
   * typing in a field — are one step.
   */
  const commit = useCallback((mutate: (l: StageLayout) => StageLayout, coalesce?: string): void => {
    const now = Date.now()
    const prev = coalesceRef.current
    const merge = !!coalesce && !!prev && prev.key === coalesce && now - prev.at < COALESCE_MS
    coalesceRef.current = coalesce ? { key: coalesce, at: now } : null
    setHist((h) => {
      if (!h.present) return h
      const next = mutate(h.present)
      if (next === h.present) return h
      return { past: merge ? h.past : [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] }
    })
  }, [])

  const undo = useCallback((): void => {
    coalesceRef.current = null
    setHist((h) =>
      h.present && h.past.length
        ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] }
        : h
    )
  }, [])

  const redo = useCallback((): void => {
    coalesceRef.current = null
    setHist((h) =>
      h.present && h.future.length
        ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) }
        : h
    )
  }, [])

  const [selection, setSelection] = useState<string[]>([])
  /** The layout in the list a dragged object is over. */
  const [dropOn, setDropOn] = useState<string | null>(null)

  /** Loads a layout into the editor as it is saved, with a fresh history. */
  const load = (layout: StageLayout | null): void => {
    const copy = layout ? clone(layout) : null
    coalesceRef.current = null
    setKept(JSON.stringify(copy))
    setHist({ past: [], present: copy, future: [] })
    setSelection([])
  }

  // The library arrives after the editor can open: land on the layout asked for once there is one, else the first.
  useEffect(() => {
    if (stageLayouts.length === 0) return
    if (!draft) {
      const layout = find(initialId)
      if (initialId && layout?.id !== initialId) fellBackTo.current = layout?.id ?? null
      load(layout)
      return
    }
    /*
     * A layout saved from the main process a moment before the editor is
     * opened on it (the assistant, a peer, the LAN API) can reach the list
     * after the editor, which had landed on the first layout and stayed there
     * (12 Dec 2026, a slow Mac). It moves to the one asked for, unless a
     * change has been made or another layout chosen since.
     */
    const fallback = fellBackTo.current
    const asked = fallback === null ? undefined : stageLayouts.find((l) => l.id === initialId)
    if (!asked) return
    fellBackTo.current = null
    if (draft.id === fallback && !dirty) load(asked)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageLayouts])

  // An undo, a delete or another layout can take selected objects away.
  useEffect(() => {
    setSelection((sel) => {
      const keep = sel.filter((id) => draft?.objects.some((o) => o.id === id))
      return keep.length === sel.length ? sel : keep
    })
  }, [draft])

  const objects = draft?.objects ?? []
  const chosen = objects.filter((o) => selection.includes(o.id))
  /** The one the inspector shows: the last picked. */
  const primary = objects.find((o) => o.id === selection[selection.length - 1]) ?? null

  const [snap, setSnap] = useState<SnapState>(NO_SNAP)
  /** A box being swept over the canvas, in percent of it, to pick the objects it touches. */
  const [sweep, setSweep] = useState<{ from: { x: number; y: number }; to: { x: number; y: number }; adding: boolean } | null>(null)
  /** Something has been saved since the editor opened. */
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What waits on "Discard changes?": the menu's, or going on over changes that could not be saved. */
  const [confirmFor, setConfirmFor] = useState<{ then: () => void } | null>(null)
  const [renaming, setRenaming] = useState<StageLayout | null>(null)
  const [deleting, setDeleting] = useState<StageLayout | null>(null)
  /** The window is being closed (or the app quit) over edits that could not be saved. */
  const [leaving, setLeaving] = useState<{ quit: boolean } | null>(null)
  const [tab, setTab] = useState<'shape' | 'text'>('shape')
  /** Keeps width:height while a selected object resizes, by typed fields or by a handle on the canvas. */
  const [locked, setLocked] = useState(false)

  /** Runs `then` once the changes are saved. Only changes that could not be are asked about. */
  const guard = (then: () => void): void => {
    if (!dirty) then()
    else void store().then((ok) => (ok ? then() : setConfirmFor({ then })))
  }

  const close = useCallback((): void => closeStageEditor(), [closeStageEditor])
  /** Done and Escape. */
  const requestClose = (): void => guard(close)

  /*
   * Closing the window, Exit, or the assistant closing windows saves the
   * changes first, as the slide editor does (hooks/useUnsavedWork.ts). The
   * draft agreed to be discarded is let go, and an edit after it holds again.
   */
  const [released, setReleased] = useState<StageLayout | null>(null)
  useUnsavedWork('stage-editor', dirty && draft !== released, {
    save: () => store(),
    ask: (quit) => {
      setConfirmFor(null)
      setRenaming(null)
      setDeleting(null)
      setLeaving({ quit })
    }
  })

  /* ------------------------------------------------------- geometry */

  const stageRef = useRef<HTMLDivElement>(null)
  const [stageWidth, setStageWidth] = useState(0)
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return undefined
    const read = (): void => setStageWidth(el.clientWidth)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [draft === null])
  /** The layout's own size: what its objects are placed in, and the shape it is edited in, whatever its screen's is. */
  const page = sizeOf(draft)
  const canvasOutput = useMemo(
    () => host && withSize(host, { width: page.width, height: page.height }),
    [host, page.width, page.height]
  )
  const scale = stageWidth > 0 ? stageWidth / page.width : 0.5

  /** Where a pointer is on the canvas, in percent of it (outside 0..100 beyond its edges). */
  const pctOf = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    const box = stageRef.current?.getBoundingClientRect()
    if (!box || box.width === 0 || box.height === 0) return null
    return { x: ((e.clientX - box.left) / box.width) * 100, y: ((e.clientY - box.top) / box.height) * 100 }
  }

  /** The boxes a drag of `id` lines up with: every shown object it does not carry along. */
  const snapTargets = (id: string): Rect[] => {
    const carried = selection.includes(id) ? selection : [id]
    return objects.filter((o) => o.visible !== false && !carried.includes(o.id)).map((o) => toPercent(o.rect, page))
  }

  const sweepRef = useRef(sweep)
  sweepRef.current = sweep
  const objectsRef = useRef(objects)
  objectsRef.current = objects
  const pageRef = useRef(page)
  pageRef.current = page
  const sweeping = sweep !== null
  useEffect(() => {
    if (!sweeping) return undefined
    const move = (e: PointerEvent): void => {
      const at = pctOf(e)
      if (at) setSweep((cur) => (cur ? { ...cur, to: at } : cur))
    }
    const up = (): void => {
      const cur = sweepRef.current
      setSweep(null)
      if (!cur) return
      const box = {
        x: Math.min(cur.from.x, cur.to.x),
        y: Math.min(cur.from.y, cur.to.y),
        w: Math.abs(cur.to.x - cur.from.x),
        h: Math.abs(cur.to.y - cur.from.y)
      }
      // A click, not a sweep.
      if (box.w < 0.4 && box.h < 0.4) return
      const hits = objectsRef.current
        .filter((o) => o.visible !== false && intersects(toPercent(o.rect, pageRef.current), box))
        .map((o) => o.id)
      setSelection((sel) => (cur.adding ? Array.from(new Set([...sel, ...hits])) : hits))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [sweeping])

  /* -------------------------------------------------------- editing */

  const editObjects = (ids: readonly string[], mutate: (o: StageObject) => StageObject, coalesce?: string): void => {
    const set = new Set(ids)
    commit((l) => ({ ...l, objects: l.objects.map((o) => (set.has(o.id) ? mutate(o) : o)) }), coalesce)
  }

  /** The words' style, on every selected object that has words. */
  const setStyle = (patch: Partial<TextStyle>, coalesce?: string): void =>
    editObjects(
      chosen.filter((o) => !PICTURES.has(o.kind)).map((o) => o.id),
      (o) => ({ ...o, style: { ...o.style, ...patch } }),
      coalesce ? `style:${coalesce}` : undefined
    )

  /** The box, on every selected object. */
  const setBox = (patch: Partial<StageObject>, coalesce?: string): void =>
    editObjects(selection, (o) => ({ ...o, ...patch }), coalesce ? `box:${coalesce}` : undefined)

  /** Something only one object can have: its place, its words, its screen, its conditions. */
  const setOwn = (patch: Partial<StageObject>, coalesce?: string): void => {
    if (primary) editObjects([primary.id], (o) => ({ ...o, ...patch }), coalesce ? `own:${coalesce}` : undefined)
  }

  /** Adds objects at the front, selected. */
  const insert = (added: StageObject[]): void => {
    if (!draft || added.length === 0) return
    commit((l) => ({ ...l, objects: [...l.objects, ...added] }))
    setSelection(added.map((o) => o.id))
  }

  const add = (kind: StageObjectKind): void => {
    if (!draft) return
    const obj = newStageObject(kind, page)
    const timerId = kind === 'timer' ? newTimerId(useStore.getState().timers) : undefined
    if (timerId) obj.timer = { timerId }
    // Not exactly on top of one already there, so a second one can be seen and grabbed.
    for (let i = 0; i < 8 && draft.objects.some((o) => o.rect.x === obj.rect.x && o.rect.y === obj.rect.y); i += 1) {
      obj.rect.x = Math.min(page.width - obj.rect.w, obj.rect.x + 40)
      obj.rect.y = Math.min(page.height - obj.rect.h, obj.rect.y + 40)
    }
    insert([obj])
    if (PICTURES.has(kind)) setTab('shape')
  }

  /*
   * Each acts on the selection, or on the objects a right-click menu was
   * opened for (which become the selection as it opens, a render too late for
   * the menu's own actions to see).
   */
  const objectsOf = (ids: readonly string[]): StageObject[] => objects.filter((o) => ids.includes(o.id))

  const removeObjects = (ids: readonly string[] = selection): void => {
    if (ids.length === 0) return
    const gone = new Set(ids)
    commit((l) => ({ ...l, objects: l.objects.filter((o) => !gone.has(o.id)) }))
    setSelection([])
  }

  // The editors' clipboard (lib/editorClipboard.ts): a text box copied here pastes into a theme or a slide, and back.
  const copyObjectsOf = (ids: readonly string[] = selection): void => copyStageObjects(objectsOf(ids), draft?.id ?? null, page)
  const cutObjects = (ids: readonly string[] = selection): void => {
    copyObjectsOf(ids)
    removeObjects(ids)
  }
  const paste = (): void => {
    const held = clipStageObjects(page)
    if (!held || !draft) return
    // Into the layout they came from, a step on so they do not hide the originals; anywhere else, where they were.
    const copies = copyObjects(held, clipFrom() === draft.id ? 40 : 0, page)
    // The next paste lands a step further on, so pasted copies never hide each other.
    copyStageObjects(copies, draft.id, page)
    insert(copies)
  }

  /*
   * Copies of objects into another layout, which the editor then opens with
   * them selected: from an object's Copy to menu, or dragged from the
   * objects list onto a layout. A layout with unsaved changes asks first,
   * as opening another one always does.
   */
  const carried = useRef<{ objects: StageObject[]; page: SlideCanvas } | null>(null)
  const copyToLayout = (target: Id, ids: readonly string[] = selection): void => {
    const picked = objectsOf(ids)
    const into = find(target)
    if (picked.length === 0 || !into || target === draft?.id) return
    guard(() => {
      carried.current = { objects: clone(picked), page }
      load(into)
    })
  }
  useEffect(() => {
    const src = carried.current
    if (!src || !draft) return
    carried.current = null
    insert(copyObjects(resizeObjects(src.objects, src.page, page), 0, page))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id])
  const duplicateObjects = (ids: readonly string[] = selection): void => insert(copyObjects(objectsOf(ids), 40, page))
  const selectAll = (): void => setSelection(objects.map((o) => o.id))
  const restack = (to: 'forward' | 'backward' | 'front' | 'back', ids: readonly string[] = selection): void => {
    if (ids.length) commit((l) => ({ ...l, objects: restackObjects(l.objects, ids, to) }))
  }
  const align = (edge: Parameters<typeof alignObjects>[2]): void => {
    if (selection.length) commit((l) => ({ ...l, objects: alignObjects(l.objects, selection, edge, page) }))
  }
  const nudge = (dx: number, dy: number): void => {
    if (selection.length) commit((l) => ({ ...l, objects: nudgeObjects(l.objects, selection, dx, dy, page) }), 'nudge')
  }
  const removeSelection = (): void => removeObjects()

  /** Picks an object: alone, or added to (or taken from) the selection with Shift or Ctrl. */
  const pick = (id: string, additive: boolean, keepGroup: boolean): void => {
    releaseField()
    setSelection((sel) => {
      if (additive) return sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]
      // Pressing on one of several selected keeps them together, so they drag as one.
      return keepGroup && sel.includes(id) ? sel : [id]
    })
  }

  /**
   * A box dragged or resized on the canvas. A move of one of several selected
   * moves them all; a resize is that box alone.
   */
  const moveFrom = (id: string, rect: Rect): void =>
    commit((l) => {
      const cur = l.objects.find((o) => o.id === id)
      if (!cur) return l
      const next = toCanvas(rect, page)
      const moved = next.w === cur.rect.w && next.h === cur.rect.h
      if (moved && selection.length > 1 && selection.includes(id)) {
        return { ...l, objects: nudgeObjects(l.objects, selection, next.x - cur.rect.x, next.y - cur.rect.y, page) }
      }
      return { ...l, objects: l.objects.map((o) => (o.id === id ? { ...o, rect: next } : o)) }
    }, `rect:${id}`)

  /* ------------------------------------------------------- layouts */

  const open = (id: Id): void => {
    if (id === draft?.id) return
    guard(() => load(find(id)))
  }

  const create = (): void =>
    guard(() => {
      const layout = blankStageLayout()
      layout.objects = [newStageObject('current-text')]
      void saveStageLayout(layout).then(load, (err: unknown) =>
        toast.push('error', tr('Could not make a layout. {reason}', { reason: errorText(err) }))
      )
    })

  const duplicateLayout = (l: StageLayout): void =>
    guard(() => {
      void duplicateStageLayout(l.id).then(load, (err: unknown) =>
        toast.push('error', tr('Could not duplicate “{name}”. {reason}', { name: l.name, reason: errorText(err) }))
      )
    })

  const rename = async (l: StageLayout, name: string): Promise<void> => {
    const stored = stageLayouts.find((x) => x.id === l.id)
    if (!stored || !name.trim()) return
    try {
      const saved = await saveStageLayout({ ...stored, name: name.trim() })
      // The open copy takes the new name without losing what is being edited.
      if (draft?.id === saved.id) {
        setKept((k) => JSON.stringify({ ...(JSON.parse(k) as StageLayout), name: saved.name }))
        setHist((h) => ({
          past: h.past.map((x) => ({ ...x, name: saved.name })),
          present: h.present ? { ...h.present, name: saved.name } : h.present,
          future: h.future.map((x) => ({ ...x, name: saved.name }))
        }))
      }
    } catch (err) {
      toast.push('error', tr('Could not rename “{name}”. {reason}', { name: l.name, reason: errorText(err) }))
    }
  }

  /** Deletes a layout; stage screens on it go back to the first. */
  const deleteLayout = async (l: StageLayout): Promise<void> => {
    try {
      for (const o of program.outputs.filter((x) => x.stageLayoutId === l.id)) {
        await window.autosermon['program:updateOutput'](o.id, { stageLayoutId: null })
      }
      await deleteStageLayout(l.id)
      if (draft?.id === l.id) load(stageLayouts.find((x) => x.id !== l.id) ?? null)
      toast.push('info', tr('“{name}” deleted', { name: l.name }))
    } catch (err) {
      toast.push('error', tr('Could not delete “{name}”. {reason}', { name: l.name, reason: errorText(err) }))
    }
  }

  /** The names of the stage screens showing a layout. */
  const screensOn = (l: StageLayout): string =>
    stageScreens
      .filter((o) => stageLayoutFor(stageLayouts, o)?.id === l.id)
      .map((o) => o.name)
      .join(', ')

  const layoutMenu = (l: StageLayout): MenuItemSpec[] => [
    { label: tr('Duplicate'), onSelect: () => duplicateLayout(l) },
    { label: tr('Rename'), onSelect: () => setRenaming(l) },
    { sep: true },
    // One stays, for a stage screen to fall back to.
    { label: tr('Delete'), danger: true, disabled: stageLayouts.length <= 1, title: stageLayouts.length <= 1 ? tr('At least one layout is required') : undefined, onSelect: () => setDeleting(l) }
  ]

  /** Writes the layout to the library; false when it could not, with why above the canvas. */
  const store = async (): Promise<boolean> => {
    if (!draft || !dirty) return true
    setError(null)
    try {
      await saveStageLayout(draft)
      setKept(JSON.stringify(draft))
      setSaved(true)
      return true
    } catch (err) {
      setError(tr('Could not save the layout. {reason}', { reason: errorText(err) }))
      return false
    }
  }

  /** Ctrl+S, and Save in the ⋯ menu: sends the changes to the stage screens, and keeps the editor open. */
  const save = async (): Promise<void> => {
    if (!draft) return
    const wrote = dirty
    if (!(await store())) return
    if (wrote) toast.push('success', tr('“{name}” saved', { name: draft.name }))
  }

  const moreItems = (): MenuItemSpec[] => [
    { label: tr('Save'), right: keyLabel('Mod+S'), disabled: !dirty, onSelect: () => void save() },
    { sep: true },
    {
      label: tr('Discard changes'),
      danger: true,
      disabled: !dirty,
      onSelect: () => setConfirmFor({ then: () => load(find(draft?.id ?? null)) })
    }
  ]

  /* ------------------------------------------------------- keyboard */

  /*
   * The slide editor's keys, on the capture phase so they are handled before
   * anything else, and everything else kept from the app's own shortcuts — a
   * Backspace here must not step the live deck back, nor Shift+B black out the
   * room. Only the command palette and Settings stay global, as they do in the
   * slide editor.
   */
  const rootRef = useRef<HTMLDivElement>(null)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent): void => {
    const typing = isTypingTarget(e.target)
    const mod = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    const stop = (): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    // A menu or a dialog owns the keyboard while it is open.
    const blocked =
      confirmFor !== null ||
      renaming !== null ||
      deleting !== null ||
      leaving !== null ||
      document.querySelector('[role="menu"],[role="dialog"]') !== null
    if (blocked) {
      /*
       * The editor's own keys wait, and so do the app's: an arrow or Shift+B
       * with a menu open is not the live deck's. What the menu or the dialog
       * takes itself — Escape, a field's typing — and the palette and Settings
       * pass. The key is not cancelled, so Tab and a focused button still work.
       */
      if (!typing && e.key !== 'Escape' && !(mod && (key === 'k' || e.key === ','))) e.stopImmediatePropagation()
      return
    }

    if (e.key === 'Escape') {
      stop()
      if (selection.length) setSelection([])
      else requestClose()
      return
    }
    if (mod && key === 's') {
      stop()
      void save()
      return
    }
    // Bold, italic and underline, as the Text tab's buttons promise; also while typing in a field.
    if (mod && !e.altKey && !e.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
      stop()
      const lead = primary && !PICTURES.has(primary.kind) ? primary : chosen.find((o) => !PICTURES.has(o.kind))
      if (lead) {
        if (key === 'b') setStyle({ fontWeight: lead.style.fontWeight >= 600 ? 400 : 700 })
        else if (key === 'i') setStyle({ italic: !lead.style.italic })
        else setStyle({ underline: !lead.style.underline })
      }
      return
    }
    if (typing) return

    if (mod && key === 'z') {
      stop()
      if (e.shiftKey) redo()
      else undo()
      return
    }
    if (mod && key === 'y') {
      stop()
      redo()
      return
    }
    if (mod && key === 'a') {
      stop()
      selectAll()
      return
    }
    if (mod && key === 'c') {
      stop()
      copyObjectsOf()
      return
    }
    if (mod && key === 'x') {
      stop()
      cutObjects()
      return
    }
    if (mod && key === 'v') {
      stop()
      paste()
      return
    }
    if (mod && key === 'd') {
      stop()
      duplicateObjects()
      return
    }
    // By the key's place, not its character: Shift turns ] into } on most layouts.
    if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
      stop()
      const up = e.code === 'BracketRight'
      restack(e.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward')
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      stop()
      removeSelection()
      return
    }
    if (e.key.startsWith('Arrow')) {
      stop()
      const step = e.shiftKey ? 10 : 1
      nudge(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
      )
      return
    }
    if (mod && (key === 'k' || e.key === ',')) return
    /*
     * Anything else is not the app's either. Inside the editor it goes on to
     * the control that has focus (a button's Space, a box's Enter) and the
     * editor's own handler keeps it from the app's; from anywhere else, such as
     * the page after a click on the canvas, it stops here.
     */
    const root = rootRef.current
    if (root && e.target instanceof Node && root.contains(e.target)) return
    e.stopImmediatePropagation()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ---------------------------------------------------------- menus */

  const { initialSizes, onSizes } = useLocalPanelSizes('stageLayout', panels, savePanelSizes, ['inspector'])

  const addItems = (kinds: Array<[StageObjectKind, string]>): MenuItemSpec[] =>
    kinds.map(([kind, label]) => ({ label, onSelect: () => add(kind) }))
  const currentMenu = addItems([
    ['current-text', tr('Text')],
    ['current-slide', tr('Picture')],
    ['notes', tr('Notes')]
  ])
  const nextMenu = addItems([
    ['next-text', tr('Text')],
    ['next-slide', tr('Picture')]
  ])
  const canvasMenu = (): MenuItemSpec[] => [
    { label: tr('Paste'), right: keyLabel('Mod+V'), disabled: !clipStageObjects(page), onSelect: paste },
    { label: tr('Select all'), right: keyLabel('Mod+A'), disabled: objects.length === 0, onSelect: selectAll },
    { sep: true },
    { label: tr('Current slide'), items: currentMenu },
    { label: tr('Next slide'), items: nextMenu },
    ...addItems([
      ['clock', tr('Clock')],
      ['timer', tr('Timer')],
      ['message', tr('Stage message')],
      ['item', tr('Presentation name')],
      ['group', tr('Group')],
      ['text', tr('Text')],
      ['output', tr('Output')]
    ])
  ]

  const objectMenu = (ids: string[]): MenuItemSpec[] => {
    const hidden = objectsOf(ids).every((o) => !o.visible)
    return [
      { label: tr('Cut'), right: keyLabel('Mod+X'), onSelect: () => cutObjects(ids) },
      { label: tr('Copy'), right: keyLabel('Mod+C'), onSelect: () => copyObjectsOf(ids) },
      { label: tr('Paste'), right: keyLabel('Mod+V'), disabled: !clipStageObjects(page), onSelect: paste },
      { label: tr('Duplicate'), right: keyLabel('Mod+D'), onSelect: () => duplicateObjects(ids) },
      { sep: true },
      { label: tr('Bring forward'), right: keyLabel('Mod+]'), onSelect: () => restack('forward', ids) },
      { label: tr('Send backward'), right: keyLabel('Mod+['), onSelect: () => restack('backward', ids) },
      { label: tr('Bring to front'), right: keyLabel('Mod+Shift+]'), onSelect: () => restack('front', ids) },
      { label: tr('Send to back'), right: keyLabel('Mod+Shift+['), onSelect: () => restack('back', ids) },
      { sep: true },
      { label: hidden ? tr('Show') : tr('Hide'), onSelect: () => editObjects(ids, (o) => ({ ...o, visible: hidden })) },
      { label: tr('Delete'), right: keyLabel('Del'), danger: true, onSelect: () => removeObjects(ids) }
    ]
  }

  /** Right-click on an object: it, or the selection when it is one of them. */
  const menuOn = (id: string, e: React.MouseEvent): void => {
    const ids = selection.includes(id) ? selection : [id]
    if (!selection.includes(id)) setSelection([id])
    openAt(e, objectMenu(ids))
  }

  const tool = (label: string, kind: StageObjectKind): React.ReactNode => (
    <Button size="sm" variant="subtle" data-stage-add={kind} onClick={() => add(kind)}>
      {label}
    </Button>
  )

  const words = primary !== null && !PICTURES.has(primary.kind)
  const shownTab = words ? tab : 'shape'

  /* --------------------------------------------------------- render */

  return (
    <div
      ref={rootRef}
      className={s.overlay}
      data-screen-label="Stage layout editor"
      data-stage-editor=""
      onKeyDown={(e) => {
        // What a control in here did not take is not the app's: no Space stepping the deck. The palette and Settings stay.
        const mod = e.metaKey || e.ctrlKey
        if (!(mod && (e.key.toLowerCase() === 'k' || e.key === ','))) e.stopPropagation()
      }}
    >
      <header className={s.header}>
        <span className={s.title}>{tr('Stage layout')}</span>
        <span className="spacer" />
        <Button
          variant="subtle"
          size="sm"
          title={tr('Undo ({key})', { key: keyLabel('Mod+Z') })}
          aria-label={tr('Undo')}
          disabled={hist.past.length === 0}
          onClick={undo}
        >
          ↶
        </Button>
        <Button
          variant="subtle"
          size="sm"
          title={tr('Redo ({key})', { key: keyLabel('Mod+Shift+Z') })}
          aria-label={tr('Redo')}
          disabled={hist.future.length === 0}
          onClick={redo}
        >
          ↷
        </Button>
        <SaveStatus unsaved={dirty} asYouWork={false} autosave={{ failed: error !== null, saved }} />
        <Button variant="subtle" icon title={tr('More')} aria-label={tr('More')} disabled={!draft} onClick={(e) => openUnder(e, moreItems(), 200)}>
          ⋯
        </Button>
        <Button variant="primary" title={tr('Done (Esc)')} onClick={requestClose}>
          {tr('Done')}
        </Button>
      </header>

      {error && (
        <div className={s.errorBar} role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <Button size="md" variant="subtle" onClick={() => void save()}>
            {tr('Try again')}
          </Button>
          <Button size="md" variant="subtle" icon title={tr('Dismiss')} onClick={() => setError(null)}>
            ×
          </Button>
        </div>
      )}

      <PanelGroup
        id="stageLayout"
        panels={[
          { id: 'layouts', defaultSize: 200, minSize: 150, maxSize: 300 },
          { id: 'stage', flex: true },
          { id: 'inspector', defaultSize: 320, minSize: 270, maxSize: 560 }
        ]}
        initialSizes={initialSizes}
        onSizes={onSizes}
      >
        <aside className={s.screens} aria-label={tr('Stage layouts')}>
          <div className={s.screensHeadRow}>
            <span className={s.screensHead}>{tr('LAYOUTS ({count})', { count: stageLayouts.length })}</span>
            <button type="button" className={s.themeAdd} title={tr('New layout')} onClick={create}>
              +
            </button>
          </div>
          {stageLayouts.map((l) => (
            <button
              key={l.id}
              type="button"
              className={l.id === draft?.id ? s.screenOn : s.screen}
              aria-pressed={l.id === draft?.id}
              title={l.name}
              data-stage-layout={l.id}
              data-drop-target={dropOn === l.id || undefined}
              onClick={() => open(l.id)}
              onContextMenu={(e) => openAt(e, layoutMenu(l))}
              onDragOver={(e) => {
                // Objects dragged from the list: a copy goes into this layout.
                if (l.id === draft?.id || !e.dataTransfer.types.includes(STAGE_OBJECTS_DRAG)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDropOn(l.id)
              }}
              onDragLeave={() => setDropOn((cur) => (cur === l.id ? null : cur))}
              onDrop={(e) => {
                setDropOn(null)
                const raw = e.dataTransfer.getData(STAGE_OBJECTS_DRAG)
                if (!raw) return
                e.preventDefault()
                try {
                  copyToLayout(l.id, JSON.parse(raw) as string[])
                } catch {
                  // Not ours.
                }
              }}
            >
              <span className={s.screenName}>{l.id === draft?.id ? draft.name : l.name}</span>
              <span className={s.screenSub}>{screensOn(l) || (l.system ? tr('Built-in') : tr('Not in use'))}</span>
            </button>
          ))}
        </aside>

        <section className={s.stageWrap}>
          {draft ? (
            <>
              <div className={st.toolbar} role="toolbar" aria-label={tr('Add')}>
                <Button size="sm" variant="subtle" onClick={(e) => openUnder(e, currentMenu, 180)}>
                  {tr('Current slide ▾')}
                </Button>
                <Button size="sm" variant="subtle" onClick={(e) => openUnder(e, nextMenu, 180)}>
                  {tr('Next slide ▾')}
                </Button>
                {tool(tr('Clock'), 'clock')}
                {tool(tr('Timer'), 'timer')}
                {tool(tr('Stage message'), 'message')}
                {tool(tr('Presentation name'), 'item')}
                {tool(tr('Group'), 'group')}
                {tool(tr('Text'), 'text')}
                {tool(tr('Output'), 'output')}
              </div>

              <div
                ref={stageRef}
                className={s.stage}
                data-stage-canvas=""
                style={{ background: draft.background || '#000', '--page': page.width / page.height } as React.CSSProperties}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget || e.button !== 0) return
                  releaseField()
                  // A press on bare canvas sweeps a box; Shift or Ctrl keeps what is picked and adds to it.
                  const adding = e.shiftKey || e.ctrlKey || e.metaKey
                  if (!adding) setSelection([])
                  const at = pctOf(e)
                  if (at) setSweep({ from: at, to: at, adding })
                }}
                onContextMenu={(e) => {
                  if (e.target === e.currentTarget) openAt(e, canvasMenu())
                }}
              >
                {stageWidth > 0 && (
                  <StageView
                    className={st.canvasView}
                    layout={draft}
                    state={program}
                    width={stageWidth}
                    themes={themes}
                    timerSeconds={timer.remaining}
                    timerActive={timer.running}
                    timerLabel={timer.label ?? undefined}
                    resolveAsset={resolveAsset}
                    itemName={itemName}
                    preview
                    placeholders
                    output={canvasOutput}
                    stageLayouts={stageLayouts}
                    style={{ position: 'absolute', inset: 0, background: 'transparent' }}
                  />
                )}
                {draft.objects.map((obj) => (
                  <RegionBox
                    key={obj.id}
                    region={asRegion(obj, page)}
                    label={objectName(obj, program.outputs)}
                    selected={selection.includes(obj.id)}
                    base={8}
                    scale={scale}
                    stage={stageRef.current}
                    onSelect={(e) => pick(obj.id, Boolean(e && (e.shiftKey || e.ctrlKey || e.metaKey)), true)}
                    onChange={(rect) => moveFrom(obj.id, rect)}
                    onSnap={setSnap}
                    // What moves with it is not a line to meet: the rest of a picked group goes along.
                    others={snapTargets(obj.id)}
                    step={0}
                    locked={locked}
                    onContextMenu={(e) => menuOn(obj.id, e)}
                  >
                    {null}
                  </RegionBox>
                ))}
                {snap.v && <span className={s.guideV} data-snap-guide="v" />}
                {snap.h && <span className={s.guideH} data-snap-guide="h" />}
                <SnapLines lines={snap.lines} />
                {sweep && (
                  <span
                    className={s.sweep}
                    data-stage-sweep=""
                    style={{
                      left: `${Math.min(sweep.from.x, sweep.to.x)}%`,
                      top: `${Math.min(sweep.from.y, sweep.to.y)}%`,
                      width: `${Math.abs(sweep.to.x - sweep.from.x)}%`,
                      height: `${Math.abs(sweep.to.y - sweep.from.y)}%`
                    }}
                  />
                )}
              </div>

              <p className={s.caption}>
                {primary && (
                  <span className={s.captionKeys} data-stage-rect="">
                    {`x ${primary.rect.x} y ${primary.rect.y} w ${primary.rect.w} h ${primary.rect.h}`}
                    {selection.length > 1 ? ` · ${trn(selection.length, '{n} selected', '{n} selected')}` : ''}
                  </span>
                )}
              </p>
            </>
          ) : (
            <div className={st.empty}>
              {tr('No stage layouts')}
              <Button variant="primary" onClick={create}>
                {tr('New layout')}
              </Button>
            </div>
          )}
        </section>

        <aside className={s.inspector} data-stage-inspector="">
          {draft && (
            <>
              <div className={s.section}>
                <div className={s.label}>{tr('Layout')}</div>
                <Input
                  value={draft.name}
                  aria-label={tr('Layout name')}
                  onChange={(e) => {
                    const name = e.target.value
                    commit((l) => ({ ...l, name }), 'name')
                  }}
                  onBlur={() => commit((l) => (l.name.trim() ? l : { ...l, name: tr('Untitled layout') }))}
                  style={{ height: 28 }}
                />
                <div className={s.rowLine}>
                  <span style={{ fontSize: 12, color: 'var(--fg-subtle)', flex: 1 }}>{tr('Size')}</span>
                  <SizeSelect
                    screens
                    value={page}
                    aria-label={tr('Size')}
                    onChange={(size) => commit((l) => resizeStageLayout(l, size))}
                  />
                </div>
                <div className={s.rowLine}>
                  <span style={{ fontSize: 12, color: 'var(--fg-subtle)', flex: 1 }}>{tr('Background')}</span>
                  <HexField
                    value={toHex(draft.background, '#000000')}
                    width={92}
                    title={tr('Background color')}
                    onChange={(background) => commit((l) => ({ ...l, background }), 'background')}
                  />
                </div>
              </div>

              <ObjectList
                objects={objects}
                outputs={program.outputs}
                selection={selection}
                onPick={(id, additive) => {
                  if (additive) pick(id, true, false)
                  else setSelection([id])
                }}
                onToggleVisible={(id) => editObjects([id], (o) => ({ ...o, visible: !o.visible }))}
                onReorder={(from, to) => commit((l) => ({ ...l, objects: reorderObjects(l.objects, from, to) }))}
                onMenu={menuOn}
              />

              {primary && (
                <>
                  <Segmented
                    fill
                    value={shownTab}
                    options={[
                      { value: 'shape', label: tr('Shape') },
                      { value: 'text', label: tr('Text'), disabled: !words }
                    ]}
                    onChange={(v) => setTab(v)}
                  />
                  {shownTab === 'text' ? (
                    <TextTab key={`text:${primary.id}`} obj={primary} onStyle={setStyle} />
                  ) : (
                    <ShapeTab
                      key={`shape:${primary.id}`}
                      obj={primary}
                      page={page}
                      count={selection.length}
                      outputs={program.outputs.filter((o) => o.id !== host?.id)}
                      locked={locked}
                      onLockedChange={setLocked}
                      onOwn={setOwn}
                      onBox={setBox}
                      // The box's fill is every selected object's, pictures' too.
                      onStyle={(patch, coalesce) =>
                        editObjects(
                          selection,
                          (o) => ({ ...o, style: { ...o.style, ...patch } }),
                          coalesce ? `fill:${coalesce}` : undefined
                        )
                      }
                      onAlign={align}
                      onRestack={restack}
                      onDelete={removeSelection}
                    />
                  )}
                </>
              )}
            </>
          )}
        </aside>
      </PanelGroup>

      <ConfirmDialog
        open={confirmFor !== null}
        title={tr('Discard changes?')}
        confirmLabel={tr('Discard')}
        danger
        onConfirm={() => {
          const next = confirmFor
          setConfirmFor(null)
          next?.then()
        }}
        onClose={() => setConfirmFor(null)}
      />
      <ConfirmDialog
        open={leaving !== null}
        title={tr('Discard changes?')}
        confirmLabel={leaving?.quit ? tr('Discard and quit') : tr('Discard')}
        danger
        onConfirm={() => {
          const quit = leaving?.quit ?? true
          setLeaving(null)
          setReleased(draft)
          discardAndLeave('stage-editor', quit)
        }}
        onClose={() => setLeaving(null)}
      />
      <PromptDialog
        open={renaming !== null}
        title={tr('Rename layout')}
        label={tr('Name')}
        defaultValue={renaming?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(name) => {
          if (renaming) void rename(renaming, name)
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        message={deleting && screensOn(deleting) ? tr('Used by {screens}', { screens: screensOn(deleting) }) : undefined}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (deleting) void deleteLayout(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
      {menu}
    </div>
  )
}

/* ------------------------------------------------------------ objects */

/**
 * The objects, front-most at the top as ProPresenter lists them (the paint
 * order, read from the top down). Drag a row to restack; Shift- or Ctrl-click
 * to select several; the eye hides one without deleting it.
 */
const ObjectList: React.FC<{
  objects: StageObject[]
  outputs: Output[]
  selection: string[]
  onPick: (id: string, additive: boolean) => void
  onToggleVisible: (id: string) => void
  onReorder: (from: number, to: number) => void
  onMenu: (id: string, e: React.MouseEvent) => void
}> = ({ objects, outputs, selection, onPick, onToggleVisible, onReorder, onMenu }) => {
  // Rows are the paint order reversed: row 0 is painted last, on top.
  const rows = [...objects].reverse()
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null)

  const drop = (): void => {
    if (drag === null || !over) {
      setDrag(null)
      setOver(null)
      return
    }
    const to = over.after ? over.i + 1 : over.i
    const target = to > drag ? to - 1 : to
    // Back from rows to paint positions.
    if (target !== drag) onReorder(objects.length - 1 - drag, objects.length - 1 - target)
    setDrag(null)
    setOver(null)
  }

  return (
    <div className={s.section}>
      <div className={s.label}>
        <span>{tr('Objects')}</span>
        <span className={s.labelValue}>{tr('front → back')}</span>
      </div>
      {rows.length === 0 ? (
        <p className={s.hint}>{tr('Add one from the toolbar')}</p>
      ) : (
        <div className={ed.layersScroll} data-stage-object-list="" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
          {rows.map((obj, i) => (
            <div
              key={obj.id}
              className={cx(
                ed.layerRow,
                selection.includes(obj.id) && ed.layerRowOn,
                !obj.visible && ed.layerHidden,
                drag === i && ed.dragging,
                over?.i === i && (over.after ? ed.dropAfter : ed.dropBefore)
              )}
              data-stage-object-row={obj.kind}
              data-stage-object-row-id={obj.id}
              aria-selected={selection.includes(obj.id)}
              draggable
              onDragStart={(e) => {
                setDrag(i)
                e.dataTransfer.effectAllowed = 'copyMove'
                e.dataTransfer.setData('text/plain', obj.id)
                // Dropped on another layout, it and the rest of the selection are copied there.
                e.dataTransfer.setData(STAGE_OBJECTS_DRAG, JSON.stringify(selection.includes(obj.id) ? selection : [obj.id]))
              }}
              onDragOver={(e) => {
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                setOver({ i, after: e.clientY > r.top + r.height / 2 })
              }}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
              onContextMenu={(e) => onMenu(obj.id, e)}
            >
              <span className={ed.grip} aria-hidden>
                ⋮⋮
              </span>
              <button
                type="button"
                className={ed.eyeBtn}
                title={obj.visible ? tr('Hide') : tr('Show')}
                aria-label={obj.visible ? tr('Hide') : tr('Show')}
                aria-pressed={!obj.visible}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleVisible(obj.id)
                }}
              >
                {obj.visible ? '◉' : '◌'}
              </button>
              <button
                type="button"
                className={ed.layerMain}
                title={objectName(obj, outputs)}
                onClick={(e) => onPick(obj.id, e.shiftKey || e.ctrlKey || e.metaKey)}
              >
                <span className={ed.layerGlyph}>{GLYPH[obj.kind]}</span>
                <span className={ed.layerName}>{objectName(obj, outputs)}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- fields */

/**
 * A number typed in full and then applied: on Enter or when the field is
 * left. Applying each keystroke would clamp "1" on the way to "100".
 */
const NumField: React.FC<{
  label: string
  value: number
  onCommit: (n: number) => void
  suffix?: string
}> = ({ label, value, onCommit, suffix }) => {
  const [text, setText] = useState<string | null>(null)
  const commitText = (): void => {
    if (text === null) return
    const n = settledValue(text)
    setText(null)
    if (n !== null && n !== value) onCommit(n)
  }
  return (
    <label className={ed.fieldLabel}>
      {label}
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input
          className={ed.numInput}
          aria-label={label}
          inputMode="decimal"
          value={text ?? shownValue(value, 1)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitText()
              e.currentTarget.blur()
            }
          }}
        />
        {suffix && <span className={ed.mono}>{suffix}</span>}
      </span>
    </label>
  )
}

const Check: React.FC<{ label: string; checked: boolean; onChange: (on: boolean) => void }> = ({
  label,
  checked,
  onChange
}) => (
  <label className={ed.check}>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
)

/* --------------------------------------------------------- shape tab */

const alignments = (): Array<[Parameters<typeof alignObjects>[2], string, string]> => [
  ['left', '⇤', tr('Align left')],
  ['center', '↔', tr('Align center')],
  ['right', '⇥', tr('Align right')],
  ['top', '⤒', tr('Align top')],
  ['middle', '↕', tr('Align middle')],
  ['bottom', '⤓', tr('Align bottom')]
]

/** A condition on a timer, as its value in the source list: this and the timer's id. */
const ON_TIMER = 'timer:'
const timerSource = (id: Id | null | undefined): string => `${ON_TIMER}${timerIdOf(id)}`

/**
 * Where the box is and how it looks, and when it shows: ProPresenter's Shape
 * tab. Place and size, the object's own words, screen and conditions are the
 * one in view; the rest apply to everything selected.
 */
const ShapeTab: React.FC<{
  obj: StageObject
  /** The layout's size. */
  page: SlideCanvas
  count: number
  outputs: Output[]
  locked: boolean
  onLockedChange: (on: boolean) => void
  onOwn: (patch: Partial<StageObject>, coalesce?: string) => void
  onBox: (patch: Partial<StageObject>, coalesce?: string) => void
  onStyle: (patch: Partial<TextStyle>, coalesce?: string) => void
  onAlign: (edge: Parameters<typeof alignObjects>[2]) => void
  onRestack: (to: 'forward' | 'backward' | 'front' | 'back') => void
  onDelete: () => void
}> = ({ obj, page, count, outputs, locked, onLockedChange, onOwn, onBox, onStyle, onAlign, onRestack, onDelete }) => {
  const r = obj.rect
  const ratio = r.w / Math.max(1, r.h)

  const setRect = (patch: Partial<Rect>): void => {
    let next = { ...r, ...patch }
    if (locked && patch.w !== undefined && patch.h === undefined) next.h = Math.round(next.w / ratio)
    if (locked && patch.h !== undefined && patch.w === undefined) next.w = Math.round(next.h * ratio)
    const w = clamp(Math.round(next.w), 8, page.width)
    const h = clamp(Math.round(next.h), 8, page.height)
    next = { x: clamp(Math.round(next.x), 0, page.width - w), y: clamp(Math.round(next.y), 0, page.height - h), w, h }
    onOwn({ rect: next })
  }

  const timers = useStore((x) => x.timers)
  const box = obj.style.boxBackground
  const border = obj.border ?? null
  const shadow = obj.boxShadow ?? null
  const showWhen: StageShowWhen | null = obj.showWhen ?? null

  const setConditions = (next: StageShowWhen | null): void =>
    onOwn({ showWhen: next && next.conditions.length ? next : null })
  const condition = (i: number, patch: Partial<StageCondition>): void => {
    if (!showWhen) return
    const conditions = showWhen.conditions.map((c, j) => {
      if (j !== i) return c
      const merged = { ...c, ...patch }
      // A new source keeps a test that makes sense for it.
      const tests = STAGE_CONDITION_SOURCES.find((x) => x.source === merged.source)?.tests ?? []
      return tests.includes(merged.test) ? merged : { ...merged, test: tests[0]! }
    })
    setConditions({ ...showWhen, conditions })
  }

  return (
    <>
      <div className={s.section}>
        <div className={s.label}>
          <span>{STAGE_OBJECT_LABELS[obj.kind]}</span>
          {count > 1 && <span className={s.labelValue}>{trn(count, '{n} selected', '{n} selected')}</span>}
        </div>
        <Check label={tr('Show on screen')} checked={obj.visible} onChange={(visible) => onBox({ visible })} />
        {obj.kind === 'text' && (
          <textarea
            className={st.textarea}
            aria-label={tr('Text')}
            value={obj.text ?? ''}
            onChange={(e) => onOwn({ text: e.target.value }, 'text')}
          />
        )}
        {obj.kind === 'output' && (
          <>
            <Select
              title={tr('Output')}
              aria-label={tr('Output')}
              value={obj.outputId ?? ''}
              onChange={(e) => onOwn({ outputId: e.target.value || null })}
              options={[
                { value: '', label: tr('None') },
                ...outputs.map((o) => ({ value: o.id, label: o.windowed ? tr('{name} · placeholder', { name: o.name }) : o.name })),
                // One that has gone, or the screen being edited, stays named rather than silently changing.
                ...(obj.outputId && !outputs.some((o) => o.id === obj.outputId)
                  ? [{ value: obj.outputId, label: tr('Not available') }]
                  : [])
              ]}
              style={{ width: '100%', height: 32 }}
            />
            <Check label={tr('Show name')} checked={obj.caption !== false} onChange={(caption) => onOwn({ caption })} />
          </>
        )}
        {isSlidePicture(obj.kind) && (
          <label className={ed.fieldLabel}>
            {tr('Screen')}
            <Select
              title={tr('Screen to preview')}
              aria-label={tr('Screen')}
              value={obj.outputId ?? ''}
              onChange={(e) => onOwn({ outputId: e.target.value || undefined })}
              options={[
                { value: '', label: tr('First screen that’s on') },
                ...outputs
                  .filter(isAudienceOutput)
                  .map((o) => ({ value: o.id, label: o.windowed ? tr('{name} · placeholder', { name: o.name }) : o.name })),
                ...(obj.outputId && !outputs.some((o) => o.id === obj.outputId && isAudienceOutput(o))
                  ? [{ value: obj.outputId, label: tr('Not available') }]
                  : [])
              ]}
              style={{ width: '100%', height: 32 }}
            />
          </label>
        )}
        {obj.kind === 'clock' && (
          <div className={ed.two}>
            <label className={ed.fieldLabel}>
              {tr('Format')}
              <Select
                title={tr('Clock format')}
                value={obj.clock?.hours ? String(obj.clock.hours) : ''}
                onChange={(e) => {
                  const v = e.target.value
                  onOwn({ clock: { ...obj.clock, hours: v === '12' ? 12 : v === '24' ? 24 : undefined } })
                }}
                options={[
                  { value: '', label: tr('This computer') },
                  { value: '12', label: tr('12 hour') },
                  { value: '24', label: tr('24 hour') }
                ]}
                style={{ height: 28 }}
              />
            </label>
            <Check
              label={tr('Seconds')}
              checked={obj.clock?.seconds === true}
              onChange={(seconds) => onOwn({ clock: { ...obj.clock, seconds } })}
            />
          </div>
        )}
        {obj.kind === 'timer' && (
          <>
            <TimerSelect
              value={obj.timer?.timerId}
              onChange={(timerId) => onOwn({ timer: { ...obj.timer, timerId: timerId ?? undefined } })}
              style={{ width: '100%', height: 32 }}
            />
            <div className={ed.two}>
              <label className={ed.fieldLabel}>
                {tr('Format')}
                <Select
                  title={tr('Timer format')}
                  value={obj.timer?.format ?? 'ms'}
                  onChange={(e) => onOwn({ timer: { ...obj.timer, format: e.target.value as TimerFormat } })}
                  options={[
                    { value: 'ms', label: '5:00' },
                    { value: 'hms', label: '0:05:00' },
                    { value: 's', label: '300' }
                  ]}
                  style={{ height: 28 }}
                />
              </label>
              <label className={ed.fieldLabel}>
                {tr('Overrun')}
                <HexField
                  value={toHex(obj.timer?.overrunColor ?? '#e5484d', '#e5484d')}
                  width={80}
                  title={tr('Overrun color')}
                  onChange={(overrunColor) => onOwn({ timer: { ...obj.timer, overrunColor } }, 'overrun')}
                />
              </label>
            </div>
            <Check
              label={tr('Show name')}
              checked={obj.timer?.showName !== false}
              onChange={(showName) => onOwn({ timer: { ...obj.timer, showName } })}
            />
          </>
        )}
        {obj.kind === 'message' && (
          <div className={ed.inline}>
            <Check
              label={tr('Flash when shown')}
              checked={obj.flash?.on === true}
              onChange={(on) => onOwn({ flash: { on, color: obj.flash?.color ?? '#e5484d' } })}
            />
            {obj.flash?.on && (
              <HexField
                value={toHex(obj.flash.color, '#e5484d')}
                width={80}
                title={tr('Flash color')}
                onChange={(color) => onOwn({ flash: { on: true, color } }, 'flash')}
              />
            )}
          </div>
        )}
      </div>

      <div className={s.section}>
        <div className={s.label}>{tr('Arrange')}</div>
        <div className={ed.group}>
          {alignments().map(([edge, glyph, title]) => (
            <button key={edge} type="button" className={ed.groupBtn} title={title} aria-label={title} onClick={() => onAlign(edge)}>
              {glyph}
            </button>
          ))}
        </div>
        <div className={ed.group}>
          <button type="button" className={ed.groupBtn} title={tr('Bring to front ({key})', { key: keyLabel('Mod+Shift+]') })} onClick={() => onRestack('front')}>
            {tr('Front')}
          </button>
          <button type="button" className={ed.groupBtn} title={tr('Bring forward ({key})', { key: keyLabel('Mod+]') })} onClick={() => onRestack('forward')}>
            {trx('order', 'Forward')}
          </button>
          <button type="button" className={ed.groupBtn} title={tr('Send backward ({key})', { key: keyLabel('Mod+[') })} onClick={() => onRestack('backward')}>
            {tr('Backward')}
          </button>
          <button type="button" className={ed.groupBtn} title={tr('Send to back ({key})', { key: keyLabel('Mod+Shift+[') })} onClick={() => onRestack('back')}>
            {trx('order', 'Back')}
          </button>
        </div>
      </div>

      <div className={s.section}>
        <div className={s.label}>{tr('Position and size')}</div>
        <div className={ed.two}>
          <NumField label="X" value={r.x} onCommit={(x) => setRect({ x })} />
          <NumField label="Y" value={r.y} onCommit={(y) => setRect({ y })} />
          <NumField label={tr('Width')} value={r.w} onCommit={(w) => setRect({ w })} />
          <NumField label={tr('Height')} value={r.h} onCommit={(h) => setRect({ h })} />
        </div>
        <Check label={tr('Lock ratio')} checked={locked} onChange={onLockedChange} />
        <div className={ed.two}>
          <NumField
            label={tr('Rotation')}
            value={obj.rotation ?? 0}
            suffix="°"
            onCommit={(rotation) => onBox({ rotation: Math.round((rotation % 360) * 10) / 10 })}
          />
          <label className={ed.fieldLabel}>
            <span className={ed.rowBetween}>
              {tr('Opacity')}
              <span className={ed.mono}>{Math.round((obj.opacity ?? 1) * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              aria-label={tr('Opacity')}
              value={Math.round((obj.opacity ?? 1) * 100)}
              onChange={(e) => onBox({ opacity: Number(e.target.value) / 100 }, 'opacity')}
              style={{ width: '100%' }}
            />
          </label>
        </div>
      </div>

      <div className={s.section}>
        <div className={s.label}>{tr('Box')}</div>
        <Check
          label={tr('Fill')}
          checked={box !== null}
          onChange={(on) => onStyle({ boxBackground: on ? withAlpha('#020617', obj.style.boxOpacity / 100) : null })}
        />
        {box !== null && (
          <div className={ed.inline}>
            <HexField
              value={toHex(box, '#020617')}
              width={80}
              title={tr('Fill color')}
              onChange={(color) => onStyle({ boxBackground: withAlpha(color, obj.style.boxOpacity / 100) }, 'fill')}
            />
            <input
              type="range"
              min={0}
              max={100}
              aria-label={tr('Fill opacity')}
              title={tr('Fill opacity')}
              value={obj.style.boxOpacity}
              onChange={(e) => {
                const boxOpacity = Number(e.target.value)
                onStyle({ boxOpacity, boxBackground: withAlpha(box, boxOpacity / 100) }, 'fillop')
              }}
              style={{ flex: 1, minWidth: 60 }}
            />
          </div>
        )}
        <Check label={tr('Border')} checked={border !== null} onChange={(on) => onBox({ border: on ? { width: 4, color: '#ffffff' } : null })} />
        {border && (
          <div className={ed.inline}>
            <NumField label={tr('Border width')} value={border.width} onCommit={(width) => onBox({ border: { ...border, width: clamp(width, 0, 200) } })} />
            <HexField
              value={toHex(border.color, '#ffffff')}
              width={80}
              title={tr('Border color')}
              onChange={(color) => onBox({ border: { ...border, color } }, 'border')}
            />
          </div>
        )}
        <Check
          label={tr('Shadow')}
          checked={shadow !== null}
          onChange={(on) => onBox({ boxShadow: on ? { x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.6)' } : null })}
        />
        {shadow && (
          <>
            <div className={ed.two}>
              <NumField label={tr('Shadow X')} value={shadow.x} onCommit={(x) => onBox({ boxShadow: { ...shadow, x } })} />
              <NumField label={tr('Shadow Y')} value={shadow.y} onCommit={(y) => onBox({ boxShadow: { ...shadow, y } })} />
              <NumField label={tr('Blur')} value={shadow.blur} onCommit={(blur) => onBox({ boxShadow: { ...shadow, blur: Math.max(0, blur) } })} />
            </div>
            <HexField
              value={toHex(shadow.color, '#000000')}
              width={80}
              title={tr('Shadow color')}
              onChange={(color) => onBox({ boxShadow: { ...shadow, color } }, 'shadow')}
            />
          </>
        )}
        <NumField
          label={tr('Corner radius')}
          value={obj.radius ?? 0}
          onCommit={(radius) => onBox({ radius: clamp(radius, 0, Math.min(page.width, page.height) / 2) })}
        />
      </div>

      <div className={s.section} data-stage-conditions="">
        <div className={s.label}>{tr('Visibility')}</div>
        <Select
          title={tr('Shown')}
          aria-label={tr('Shown')}
          value={showWhen ? showWhen.match : 'always'}
          onChange={(e) => {
            const v = e.target.value
            if (v === 'always') setConditions(null)
            else
              setConditions({
                match: v === 'any' ? 'any' : 'all',
                conditions: showWhen?.conditions.length ? showWhen.conditions : [{ source: 'current-text', test: 'has-text' }]
              })
          }}
          options={[
            { value: 'always', label: tr('Always') },
            { value: 'all', label: tr('When all of these are met') },
            { value: 'any', label: tr('When any of these is met') }
          ]}
          style={{ width: '100%', height: 30 }}
        />
        {showWhen?.conditions.map((c, i) => {
          const source = STAGE_CONDITION_SOURCES.find((x) => x.source === c.source)
          return (
            <div key={i} className={ed.inline} data-stage-condition={i}>
              <Select
                title={tr('Condition source')}
                aria-label={tr('Condition source')}
                value={c.source === 'timer' ? timerSource(c.timerId) : c.source}
                onChange={(e) => {
                  const v = e.target.value
                  const id = v.startsWith(ON_TIMER) ? v.slice(ON_TIMER.length) : null
                  condition(i, { source: id ? 'timer' : (v as StageCondition['source']), timerId: id === SESSION_TIMER_ID ? undefined : (id ?? undefined) })
                }}
                options={[
                  ...STAGE_CONDITION_SOURCES.flatMap((x) =>
                    x.source === 'timer' ? timers.map((t) => ({ value: timerSource(t.id), label: t.name })) : [{ value: x.source, label: x.label }]
                  ),
                  ...(c.source === 'timer' && !timers.some((t) => t.id === timerIdOf(c.timerId))
                    ? [{ value: timerSource(c.timerId), label: tr('Not available') }]
                    : [])
                ]}
                style={{ flex: 1, minWidth: 0, height: 28 }}
              />
              <Select
                title={tr('Condition')}
                aria-label={tr('Condition')}
                value={c.test}
                onChange={(e) => condition(i, { test: e.target.value as StageCondition['test'] })}
                options={(source?.tests ?? []).map((t) => ({ value: t, label: STAGE_CONDITION_TESTS[t] }))}
                style={{ flex: 1, minWidth: 0, height: 28 }}
              />
              <button
                type="button"
                className={ed.groupBtn}
                title={tr('Remove condition')}
                aria-label={tr('Remove condition')}
                onClick={() => setConditions({ ...showWhen, conditions: showWhen.conditions.filter((_, j) => j !== i) })}
              >
                ×
              </button>
            </div>
          )
        })}
        {showWhen && (
          <Button
            size="sm"
            variant="subtle"
            onClick={() =>
              setConditions({ ...showWhen, conditions: [...showWhen.conditions, { source: 'message', test: 'has-text' }] })
            }
          >
            {tr('+ Condition')}
          </Button>
        )}
      </div>

      <div className={s.section}>
        <Button size="sm" variant="subtle" title={tr('Delete (Del)')} onClick={onDelete}>
          <span className={s.dangerText}>{trn(count, 'Delete object', 'Delete {n} objects')}</span>
        </Button>
      </div>
    </>
  )
}

/* ---------------------------------------------------------- text tab */

/**
 * The words: the slide editor's own text controls, without what a stage
 * object has no use for, and the outline and shadow of the letters.
 */
const TextTab: React.FC<{
  obj: StageObject
  onStyle: (patch: Partial<TextStyle>, coalesce?: string) => void
}> = ({ obj, onStyle }) => {
  const layer = useMemo(() => asTextLayer(obj), [obj])
  const stroke = obj.style.stroke
  const shadow = obj.style.shadow
  return (
    <div data-stage-text-tab="">
      <InspectorText
        layer={layer}
        onStyle={onStyle}
        onTimer={() => undefined}
        onLinked={() => undefined}
        onDuplicate={() => undefined}
        onDelete={() => undefined}
        onAddText={() => undefined}
        hide={{ linked: true, list: true, actions: true }}
      />
      <div className={ed.section}>
        <div className={ed.secLabel}>{tr('Outline and shadow')}</div>
        <Check
          label={trx('text', 'Outline')}
          checked={stroke !== null}
          onChange={(on) => onStyle({ stroke: on ? { width: 2, color: '#000000' } : null })}
        />
        {stroke && (
          <div className={ed.inline}>
            <NumField label={tr('Outline width')} value={stroke.width} onCommit={(width) => onStyle({ stroke: { ...stroke, width: clamp(width, 0, 40) } })} />
            <HexField
              value={toHex(stroke.color, '#000000')}
              width={80}
              title={tr('Outline color')}
              onChange={(color) => onStyle({ stroke: { ...stroke, color } }, 'stroke')}
            />
          </div>
        )}
        <Check
          label={tr('Text shadow')}
          checked={shadow !== null}
          onChange={(on) => onStyle({ shadow: on ? { x: 0, y: 2, blur: 12, color: 'rgba(0,0,0,.75)' } : null })}
        />
        {shadow && (
          <>
            <div className={ed.two}>
              <NumField label={tr('Text shadow X')} value={shadow.x} onCommit={(x) => onStyle({ shadow: { ...shadow, x } })} />
              <NumField label={tr('Text shadow Y')} value={shadow.y} onCommit={(y) => onStyle({ shadow: { ...shadow, y } })} />
              <NumField label={tr('Text shadow blur')} value={shadow.blur} onCommit={(blur) => onStyle({ shadow: { ...shadow, blur: Math.max(0, blur) } })} />
            </div>
            <HexField
              value={toHex(shadow.color, '#000000')}
              width={80}
              title={tr('Text shadow color')}
              onChange={(color) => onStyle({ shadow: { ...shadow, color } }, 'tshadow')}
            />
          </>
        )}
      </div>
    </div>
  )
}
