/**
 * The reflow editor, as ProPresenter has it: an item's words, slide by slide,
 * in one list on the left, and the slides they make on the right.
 *
 * Each slide's main text box is typed into in place, keeping its style;
 * Insert slide break (or Alt+Enter) breaks a slide in two at the caret, with
 * the same background, layers and look; Backspace at the very start of a
 * slide's words joins it to the slide before; ↑ on a field's first line and
 * ↓ on its last move to the slide before and after; each slide's bar sets its
 * group. The thumbnails on the right are drawn from the draft as it is typed,
 * and a click on one takes the words to that slide.
 *
 * Like the slide editor, it edits a detached copy of the item through an undo
 * stack (editor/useEditorHistory.ts) and saves it as it is edited
 * (editor/useAutosave.ts). What is on the screens stays as it went up. Only
 * edits that could not be saved are asked about on leaving. The song's order
 * is kept up as slides are split and joined (reflow.ts).
 */
import { tr, trn } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Id, ServiceItem, Slide } from '@shared/types'
import { REFLOW_SIZES, textSlide } from '@shared/defaults'
import { useStore } from '@/store'
import { markUnsavedWork, useUnsavedWork } from '@/hooks/useUnsavedWork'
import { newId } from '@/lib/id'
import { isMac, keyLabel } from '@/lib/chord'
import { sizeOf, slidesInSize } from '@shared/sizes'
import { newSlideTheme, themeById, themeNewSlides } from '@/lib/theme'
import { useStableCallback } from '@/lib/useStableCallback'
import { groupColor as GROUP_COLORS } from '@/theme/tokens'
import {
  Badge,
  Button,
  ConfirmDialog,
  PromptDialog,
  cx,
  useEscapeLayer,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import { useEditorHistory, type EditorDoc } from '../editor/useEditorHistory'
import { SaveStatus } from '../editor/SaveStatus'
import { ownWrites } from '../editor/ownWrites'
import { saveError, useAutosave } from '../editor/useAutosave'
import { discardAndLeave } from '../editor/leave'
import { titleBarKey } from '../editor/titleBarKey'
import e from '../editor/editor.module.css'
import { caretLines } from './caret'
import { groupsIn, joinKeepsOrder, joinUp, setGroup, setWords, splitAt, wordsOf } from './reflow'
import { ReflowList, focusSeq, type FocusRequest } from './ReflowList'
import { ReflowThumbs } from './ReflowThumbs'
import s from './reflow.module.css'

/** What this editor is called to the rest of the app while it holds unsaved edits (hooks/useUnsavedWork.ts). */
const UNSAVED_KEY = 'reflow-editor'

const PANEL_IDS = ['words', 'slides']

/* -------------------------------------------------------------- sizes */

/**
 * One of the two sizes, kept in Settings as the deck's Size is (ui.reflowTextSize,
 * ui.reflowThumbWidth), so the assistant can set it too. It follows the slider
 * while the thumb is held, and is saved once, when it is let go: saved at every
 * step, a drag would write the settings and send them to every window dozens
 * of times.
 */
const useSavedSize = (
  key: 'reflowTextSize' | 'reflowThumbWidth',
  fallback: number
): [value: number, onChange: (v: number) => void, onCommit: () => void] => {
  const saved = useStore((st) => st.settings?.ui[key]) ?? fallback
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()
  // Where the thumb is while it is held; kept until the settings have the size, so it never jumps back.
  const [held, setHeld] = useState<number | null>(null)
  const heldRef = useRef<number | null>(null)
  const onChange = useCallback((v: number) => {
    heldRef.current = v
    setHeld(v)
  }, [])
  const onCommit = useCallback(() => {
    const to = heldRef.current
    if (to === null) return
    heldRef.current = null
    const release = (): void => setHeld((h) => (h === to ? null : h))
    if (to === useStore.getState().settings?.ui[key]) {
      release()
      return
    }
    void patchSettings({ ui: key === 'reflowTextSize' ? { reflowTextSize: to } : { reflowThumbWidth: to } })
      .catch((err: unknown) => push('error', tr('Could not save the size. {reason}', { reason: err instanceof Error ? err.message : String(err) })))
      .finally(release)
  }, [key, patchSettings, push])
  return [held ?? saved, onChange, onCommit]
}

/** A size slider: where the thumb is as it moves, and when it is let go. */
const SizeSlider: React.FC<{
  label: string
  range: { min: number; max: number }
  value: number
  onChange: (v: number) => void
  onCommit: () => void
}> = ({ label, range, value, onChange, onCommit }) => {
  const input = useRef<HTMLInputElement>(null)
  // The browser's own end of a change: a drag let go, a key pressed.
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.addEventListener('change', onCommit)
    return () => el.removeEventListener('change', onCommit)
  }, [onCommit])
  return (
    <input
      ref={input}
      type="range"
      className={s.slider}
      min={range.min}
      max={range.max}
      value={value}
      aria-label={label}
      onChange={(ev) => onChange(Number(ev.target.value))}
    />
  )
}

/* ------------------------------------------------------ doc <-> model */

const docOf = (item: ServiceItem | null): EditorDoc => ({
  slides: item?.slides ?? [],
  name: item?.name ?? '',
  artist: item?.artist ?? '',
  copyright: item?.copyright ?? '',
  ccli: item?.ccli ?? '',
  arrangement: item?.arrangement ?? null
})

/** What the editor writes back, and watches for changes made elsewhere: the slides and the song's order. */
interface Flowed {
  slides: Slide[]
  arrangement: Id[] | null
}

const flowOf = (item: ServiceItem | null): Flowed => ({ slides: item?.slides ?? [], arrangement: item?.arrangement ?? null })

/* ============================================================== shell */

export const ReflowEditor: React.FC = () => {
  const target = useStore((st) => st.reflow)
  if (!target) return null
  return <ReflowShell key={target.itemId} itemId={target.itemId} request={target} />
}

/** Where the editor was asked to open: a new request for the same item (the assistant's) moves the keyboard there. */
interface ReflowRequest {
  slide: number
}

const ReflowShell: React.FC<{ itemId: Id; request: ReflowRequest }> = ({ itemId, request }) => {
  const startAt = request.slide
  const item = useStore((st) => st.items.find((i) => i.id === itemId) ?? null)
  const songGroups = useStore((st) => st.settings?.songs.groups)
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const updateItem = useStore((st) => st.updateItem)
  const setOverlay = useStore((st) => st.setOverlay)
  const { push } = useToast()
  const { menu, openUnder, isOpen: menuOpen } = useMenu()
  // The slide editor opened over this one (the assistant can) has the keyboard, Escape included.
  const editorOver = useStore((st) => st.editorOpen)

  /* ------------------------------------------------------- document */

  const [seed] = useState<EditorDoc>(() => docOf(item))
  const history = useEditorHistory(seed, 'item')
  const { doc, commit, dirty } = history
  const slides = doc.slides

  const latestSlides = useRef<Slide[]>(slides)
  latestSlides.current = slides

  /** The slide the list opens centred on, and the one being typed in since. */
  const [openedAt] = useState<string | null>(() => seed.slides[Math.max(0, Math.min(startAt, seed.slides.length - 1))]?.id ?? null)
  const [currentId, setCurrentId] = useState<string | null>(openedAt)
  /** Where the keyboard goes next: the slide it opened at, to begin with. */
  const [focus, setFocus] = useState<FocusRequest | null>(() =>
    openedAt ? { id: openedAt, caret: 'end', seq: focusSeq() } : null
  )
  const focusOn = useCallback((id: string, caret: number | 'end', top = false) => {
    setCurrentId(id)
    setFocus({ id, caret, top, seq: focusSeq() })
  }, [])

  /*
   * Asked again for this item while open (the assistant's open_reflow_editor
   * at another slide): the keyboard goes to that slide, the draft kept. The
   * number is the saved item's, so the slide is found by its id in the draft,
   * which may have been split or joined since.
   */
  const firstRequest = useRef(request)
  useEffect(() => {
    if (request === firstRequest.current) return
    const list = latestSlides.current
    const savedId = useStore.getState().items.find((i) => i.id === itemId)?.slides[request.slide]?.id
    const to = list.find((sl) => sl.id === savedId) ?? list[Math.max(0, Math.min(request.slide, list.length - 1))]
    if (to) focusOn(to.id, 'end', true)
  }, [focusOn, itemId, request])

  const [textSize, sizeText, keepTextSize] = useSavedSize('reflowTextSize', REFLOW_SIZES.textSize.default)
  const [thumbWidth, sizeThumbs, keepThumbWidth] = useSavedSize('reflowThumbWidth', REFLOW_SIZES.thumbWidth.default)

  /** Leaving over edits that could not be saved. */
  const [confirmClose, setConfirmClose] = useState(false)
  /** The same, with the window being closed or the app quit. */
  const [leaving, setLeaving] = useState<{ quit: boolean } | null>(null)
  /** The slide a new group is being named for, by position. */
  const [naming, setNaming] = useState<number | null>(null)

  /* -------------------------------------------------- external sync */

  /*
   * As in the slide editor: the item changed elsewhere (the assistant, another
   * computer) is taken up while nothing here is unsaved, and said otherwise.
   * The library's answer to this editor's own save is not someone else's change.
   */
  const externalRef = useRef<Flowed>(flowOf(item))
  const [written] = useState(ownWrites)
  const saveInFlight = useRef(false)
  const [saveSettled, setSaveSettled] = useState(0)
  useEffect(() => {
    if (!item || saveInFlight.current) return
    const was = externalRef.current
    if (item.slides === was.slides && (item.arrangement ?? null) === was.arrangement) return
    const now = flowOf(item)
    const incoming = JSON.stringify(now)
    const unchanged = incoming === JSON.stringify(was)
    externalRef.current = now
    if (unchanged) return
    if (written.has(incoming)) return
    if (!history.dirtyNow()) history.reset(docOf(item))
    else push('warn', tr('Changed elsewhere. Your edits will replace those changes.'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.slides, item?.arrangement, saveSettled])

  /* ------------------------------------------------------------ edits */

  const groupColorOf = useCallback(
    (group: string | undefined): string | undefined => {
      if (!group) return undefined
      return songGroups?.find((g) => g.name === group)?.color ?? GROUP_COLORS[group]
    },
    [songGroups]
  )

  // Typing on one slide is one undo step for each pause, as in the slide editor.
  const onWords = useStableCallback((index: number, text: string) => {
    const id = slides[index]?.id
    if (!id) return
    commit((d) => setWords(d, index, text, newId), `words:${id}`)
  })

  /**
   * Slide `index` broken in two at the caret of its field (with any selection
   * taken out, as a typed line break would), or at the end of its words when
   * its field does not have the keyboard. The second part takes the keyboard.
   */
  const breakSlide = useStableCallback((index: number, field: HTMLTextAreaElement | null) => {
    const slide = slides[index]
    if (!slide) return
    const value = field ? field.value : wordsOf(slide)
    const start = field ? field.selectionStart : value.length
    const end = field ? field.selectionEnd : value.length
    const next = splitAt(doc, index, start, newId, value.slice(0, start) + value.slice(end))
    const made = next.slides[index + 1]
    if (next === doc || !made) return
    commit(next)
    focusOn(made.id, 0)
  })

  /** Slide `index` joined onto the one before it; the keyboard goes where the two meet. */
  const joinSlide = useStableCallback((index: number) => {
    const into = slides[index - 1]
    const gone = slides[index]
    if (!into || !gone) return
    // Joined, its words would drop out of the other places the song plays it, or bring the slide before's there.
    if (!joinKeepsOrder(doc.arrangement, into.id, gone.id)) {
      push('warn', tr('This slide is used more than once and can’t be joined.'))
      return
    }
    const joined = joinUp(doc, index, newId)
    if (!joined) return
    commit(joined.doc)
    focusOn(into.id, joined.caret)
  })

  const regroup = useStableCallback((index: number, group: string | null) => {
    commit((d) => setGroup(d, index, group))
  })

  const onFieldKey = useStableCallback((index: number, ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const field = ev.currentTarget
    const mod = ev.metaKey || ev.ctrlKey
    // Option+Return, as in ProPresenter; on Windows and Linux Ctrl+Enter too, as ProPresenter has it there.
    if (ev.key === 'Enter' && !ev.shiftKey && (ev.altKey || (!isMac && ev.ctrlKey))) {
      ev.preventDefault()
      breakSlide(index, field)
      return
    }
    const plainKey = !mod && !ev.altKey && !ev.shiftKey
    const collapsed = field.selectionStart === field.selectionEnd
    if (ev.key === 'Backspace' && plainKey && collapsed && field.selectionStart === 0 && index > 0) {
      ev.preventDefault()
      joinSlide(index)
      return
    }
    if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && plainKey && collapsed) {
      const up = ev.key === 'ArrowUp'
      const to = slides[index + (up ? -1 : 1)]
      if (!to) return
      const lines = caretLines(field)
      if (up ? !lines.first : !lines.last) return
      ev.preventDefault()
      focusOn(to.id, up ? 'end' : 0)
    }
  })

  const onFieldFocus = useCallback((id: string) => setCurrentId(id), [])

  /** The group menu: none, the item's own groups, then the church's (Settings → Songs), then a new one. */
  const groupItems = (index: number): MenuItemSpec[] => {
    const slide = slides[index]
    if (!slide) return []
    const own = groupsIn(slides)
    const library = (songGroups?.map((g) => g.name) ?? Object.keys(GROUP_COLORS)).filter((n) => !own.includes(n))
    const row = (name: string): MenuItemSpec => ({
      label: shownName(name),
      dot: groupColorOf(name) ?? 'var(--fg-ghost)',
      checked: slide.group === name,
      onSelect: () => regroup(index, name)
    })
    return [
      { label: tr('No group'), checked: !slide.group, onSelect: () => regroup(index, null) },
      ...(own.length ? [{ sep: true }, ...own.map(row)] : []),
      ...(library.length ? [{ sep: true }, ...library.map(row)] : []),
      { sep: true },
      { label: tr('New group…'), onSelect: () => setNaming(index) }
    ]
  }
  /*
   * Where the keyboard goes back to once the group menu, or the New group
   * prompt it opens, is done with: the field it was in, at its caret. A menu
   * takes the focus from the field as it is clicked, and leaves it nowhere.
   */
  const returnTo = useRef<{ id: string; caret: number } | null>(null)
  const onGroupMenu = useStableCallback((index: number, ev: React.MouseEvent) => {
    const active = document.activeElement
    const slide = slides[index]
    if (active instanceof HTMLTextAreaElement && active.dataset.reflowField) {
      returnTo.current = { id: active.dataset.reflowField, caret: active.selectionStart }
    } else if (slide) {
      returnTo.current = { id: slide.id, caret: wordsOf(slide).length }
    }
    openUnder(ev, groupItems(index), 220)
  })
  useEffect(() => {
    const back = returnTo.current
    if (menuOpen || naming !== null || !back) return
    returnTo.current = null
    const active = document.activeElement
    if (active && active !== document.body) return
    if (latestSlides.current.some((sl) => sl.id === back.id)) focusOn(back.id, back.caret)
  }, [focusOn, menuOpen, naming])

  const onPick = useStableCallback((index: number) => {
    const slide = slides[index]
    if (slide) focusOn(slide.id, 'end', true)
  })

  /** Insert slide break: the field with the keyboard, else the slide last typed in. */
  const insertBreak = (): void => {
    const active = document.activeElement
    const field = active instanceof HTMLTextAreaElement && active.dataset.reflowField ? active : null
    const id = field?.dataset.reflowField ?? currentId
    const index = slides.findIndex((sl) => sl.id === id)
    if (index >= 0) breakSlide(index, field)
  }

  /** An item with no slides yet: one to type into, in the item's theme. */
  const addFirstSlide = (): void => {
    const st = useStore.getState()
    const theme = newSlideTheme(item?.themeId, st.settings?.ui.defaultThemeId ?? null, (id) => themeById(st.themes, id))
    const [made] = themeNewSlides(slidesInSize([textSlide('')], sizeOf(item)), theme)
    if (!made) return
    commit((d) => (d.slides.length ? d : { ...d, slides: [made] }))
    focusOn(made.id, 0)
  }

  /** Undo and redo, with the keyboard back in the slide it was in, or the nearest one left (an undone break takes its slide away). */
  const stepped = useRef<{ id: string | null; at: number } | null>(null)
  const step = (redo: boolean): void => {
    if (!(redo ? history.canRedo : history.canUndo)) return
    stepped.current = { id: currentId, at: slides.findIndex((sl) => sl.id === currentId) }
    if (redo) history.redo()
    else history.undo()
  }
  useEffect(() => {
    const was = stepped.current
    if (!was) return
    stepped.current = null
    const keep = slides.find((sl) => sl.id === was.id) ?? slides[Math.max(0, Math.min(was.at, slides.length - 1))]
    if (keep) focusOn(keep.id, 'end')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])

  /* ------------------------------------------------------------ save */

  /** Closes this editor; whoever closes it has decided. */
  const close = useCallback((): void => {
    markUnsavedWork(UNSAVED_KEY, false)
    setOverlay({ reflow: null })
  }, [setOverlay])

  /** Writes the draft as it is now. */
  const write = async (): Promise<void> => {
    const draft = history.unsaved()[history.key]
    if (!draft) return
    // Deleted elsewhere, it has nowhere to be saved, and holds nothing back.
    if (item) {
      // What the store holds from the moment updateItem is called: our own write is not someone else's change.
      const flowed: Flowed = { slides: draft.slides, arrangement: draft.arrangement ?? null }
      externalRef.current = flowed
      written.add(JSON.stringify(flowed))
      saveInFlight.current = true
      try {
        const stored = await updateItem(item.id, (it) => ({ ...it, ...flowed }))
        if (stored) written.add(JSON.stringify(flowOf(stored)))
      } catch (err) {
        // The store is back to what the library has, which is no change made elsewhere either.
        externalRef.current = flowOf(useStore.getState().items.find((i) => i.id === item.id) ?? null)
        throw err
      } finally {
        saveInFlight.current = false
        setSaveSettled((n) => n + 1)
      }
    }
    // What was written, not whatever the draft has become since.
    history.markSaved({ [history.key]: draft }, true)
  }
  const autosave = useAutosave({
    asYouWork: item !== null,
    doc,
    unsaved: () => history.key in history.unsaved(),
    write
  })

  /** Ctrl+S: saves at once, and says so. */
  const saveNow = async (): Promise<void> => {
    if (!item) return
    try {
      await autosave.save(write)
      push('success', trn(doc.slides.length, 'Saved {n} slide', 'Saved {n} slides'))
    } catch (err) {
      push('error', saveError(err))
    }
  }

  /** Done and Escape: saved and gone. Only edits that could not be saved are asked about. */
  const attemptClose = useStableCallback((): void => {
    void autosave.flush().then((ok) => (ok ? close() : setConfirmClose(true)))
  })

  // Escape leaves; a menu or dialog opened over the editor closes before it (components/ui/escape.ts).
  useEscapeLayer(!editorOver, attemptClose)

  /*
   * Closing the window, or Exit: saved first in the same way, with the same
   * question when it cannot be, answered by quitting rather than by closing
   * the editor (main/closeGuard.ts).
   */
  const [released, setReleased] = useState<EditorDoc | null>(null)
  useUnsavedWork(UNSAVED_KEY, dirty && doc !== released, {
    save: autosave.flush,
    ask: (quit) => {
      setConfirmClose(false)
      setLeaving({ quit })
    }
  })

  /* -------------------------------------------------------- keyboard */

  /*
   * Save, undo and redo are the editor's, in a field too: a field's own undo
   * knows nothing of slides split and joined. Every other key outside a field
   * is kept from the service's hotkeys, so Space or an arrow on a button here
   * cannot move the live slide. Escape is left to the escape layers above.
   */
  const dialogOpen = confirmClose || leaving !== null || naming !== null
  const keyHandler = useRef<(ev: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (ev: KeyboardEvent): void => {
    const st = useStore.getState()
    // Anything stacked above the editor owns the keyboard.
    if (dialogOpen || st.mediaModal || st.searchOpen || st.editorOpen) return
    if (titleBarKey(ev)) return
    const mod = ev.metaKey || ev.ctrlKey
    const key = ev.key.toLowerCase()
    const stop = (): void => {
      ev.preventDefault()
      ev.stopImmediatePropagation()
    }
    if (mod && !ev.altKey && key === 's') {
      stop()
      void saveNow()
      return
    }
    if (mod && !ev.altKey && key === 'z') {
      stop()
      step(ev.shiftKey)
      return
    }
    // Ctrl+Y redoes too, as it does in most Windows software and the slide editor.
    if (mod && !ev.altKey && !ev.shiftKey && key === 'y') {
      stop()
      step(true)
      return
    }
    const el = ev.target as HTMLElement | null
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
    if (typing || ev.key === 'Escape' || ev.key === 'Tab') return
    // The command palette and Settings stay global.
    if (mod && (key === 'k' || ev.key === ',')) return
    ev.stopImmediatePropagation()
  }
  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => keyHandler.current(ev)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // A dialog of the editor's owns the keyboard: its keys stop at the document, before the service's hotkeys hear them.
  const dialogRef = useRef(false)
  dialogRef.current = dialogOpen
  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.ctrlKey || ev.metaKey) return
      if (dialogRef.current) ev.stopPropagation()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  /* ---------------------------------------------------------- panels */

  const { initialSizes, onSizes } = useLocalPanelSizes('reflow', panels, savePanelSizes, PANEL_IDS)

  /* ----------------------------------------------------------- render */

  const breakLabel = keyLabel('Alt+Enter')
  return (
    <div className={e.overlay} data-screen-label="Reflow editor">
      <header className={e.header}>
        <div className={e.titleWrap}>
          <span className={e.title}>{tr('Reflow editor')}</span>
          <span className={cx(e.sub, 'truncate')}>{item ? item.name || tr('Untitled presentation') : tr('Nothing to edit')}</span>
        </div>

        <div className="spacer" />

        <div className={e.toolGroup}>
          <button
            type="button"
            className={e.toolBtn}
            title={tr('Undo ({key})', { key: keyLabel('Mod+Z') })}
            aria-label={tr('Undo')}
            disabled={!history.canUndo}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => step(false)}
          >
            ↶
          </button>
          <button
            type="button"
            className={e.toolBtn}
            title={tr('Redo ({key})', { key: keyLabel('Mod+Shift+Z') })}
            aria-label={tr('Redo')}
            disabled={!history.canRedo}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => step(true)}
          >
            ↷
          </button>
        </div>

        <SaveStatus unsaved={dirty} asYouWork autosave={autosave} />
        <button type="button" className={e.doneBtn} title={tr('Done (Esc)')} onClick={attemptClose}>
          {tr('Done')}
        </button>
      </header>

      {!item ? (
        <div className={s.empty}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <Badge mono>{tr('Nothing to edit')}</Badge>
            <p className={e.note}>{tr('This presentation may have been deleted')}</p>
            <Button variant="primary" onClick={close}>
              {tr('Back to service')}
            </Button>
          </div>
        </div>
      ) : (
        <PanelGroup
          id="reflow"
          className={s.panes}
          panels={[
            { id: 'words', flex: true, minSize: 320 },
            { id: 'slides', defaultSize: 520, minSize: 240, maxSize: 1400 }
          ]}
          initialSizes={initialSizes}
          onSizes={onSizes}
        >
          <section
            className={s.pane}
            aria-label={tr('Words')}
            style={{ '--reflow-text': `${textSize}px` } as React.CSSProperties}
          >
            {slides.length === 0 ? (
              <div className={s.empty}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                  <p className={e.note}>{tr('No slides yet')}</p>
                  <Button variant="primary" onClick={addFirstSlide}>
                    {tr('Add slide')}
                  </Button>
                </div>
              </div>
            ) : (
              <ReflowList
                slides={slides}
                openedAt={openedAt}
                focus={focus}
                groupColorOf={groupColorOf}
                onWords={onWords}
                onFieldKey={onFieldKey}
                onFieldFocus={onFieldFocus}
                onGroupMenu={onGroupMenu}
              />
            )}
            <div className={e.footer}>
              <span>{tr('Text size')}</span>
              <SizeSlider
                label={tr('Text size')}
                range={REFLOW_SIZES.textSize}
                value={textSize}
                onChange={sizeText}
                onCommit={keepTextSize}
              />
              <span className="spacer" />
              <button
                type="button"
                className={e.footBtn}
                title={tr('Insert slide break ({key})', { key: breakLabel })}
                disabled={slides.length === 0}
                // The field keeps the keyboard, and its caret is where the break goes.
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={insertBreak}
              >
                {tr('Insert slide break')}
              </button>
            </div>
          </section>

          <section
            className={cx(s.pane, s.thumbPane)}
            aria-label={tr('Slides')}
            style={{ '--reflow-thumb': `${thumbWidth}px` } as React.CSSProperties}
          >
            <ReflowThumbs slides={slides} currentId={currentId} groupColorOf={groupColorOf} onPick={onPick} />
            <div className={e.footer}>
              <span className="spacer" />
              <span>{tr('Size')}</span>
              <SizeSlider
                label={tr('Thumbnail size')}
                range={REFLOW_SIZES.thumbWidth}
                value={thumbWidth}
                onChange={sizeThumbs}
                onCommit={keepThumbWidth}
              />
            </div>
          </section>
        </PanelGroup>
      )}

      {menu}

      <ConfirmDialog
        open={confirmClose}
        title={tr('Discard changes?')}
        confirmLabel={tr('Discard')}
        danger
        onConfirm={() => {
          autosave.letGo()
          close()
        }}
        onClose={() => setConfirmClose(false)}
      />

      <ConfirmDialog
        open={leaving !== null}
        title={tr('Discard changes?')}
        confirmLabel={leaving?.quit ? tr('Discard and quit') : tr('Discard')}
        danger
        onConfirm={() => {
          autosave.letGo()
          setReleased(doc)
          // Another editor holding edits asks next (editor/leave.ts).
          discardAndLeave(UNSAVED_KEY, leaving?.quit ?? true)
        }}
        onClose={() => setLeaving(null)}
      />

      <PromptDialog
        open={naming !== null}
        title={tr('New group')}
        label={tr('Group name')}
        confirmLabel={tr('Set group')}
        onSubmit={(name) => {
          const at = naming
          if (at !== null && name.trim()) regroup(at, name.trim())
        }}
        onClose={() => setNaming(null)}
      />
    </div>
  )
}
