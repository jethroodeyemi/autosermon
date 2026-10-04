/**
 * The window's title bar on Windows and Linux: one row with the menus in it.
 *
 * The system's title bar was a white strip with the app's name, and under it a
 * second strip with File, Edit, View, Output and Help — two rows, neither in
 * the app's design. This row replaces both. The system's minimise, maximise and
 * close are laid over its right end in the app's colours (windows.ts), and the
 * menus are the application menu itself, read from main each time one opens
 * (menu.ts appMenuModel), so an entry, its shortcut and its tick are the ones
 * the system menu would show, and choosing one runs it the same way.
 *
 * Nothing here takes focus. Undo, Cut and Paste act on whatever field the
 * operator was typing in, as a system menu's would, so the buttons and entries
 * keep the page's focus and the keyboard is read at the window: arrows move,
 * Enter chooses, Escape closes, and Alt with a menu's letter opens it.
 *
 * A Mac has its menus at the top of the screen and its window buttons in the
 * header already, so there this row is not drawn at all.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppMenuItem } from '@shared/chrome'
import { TITLE_BAR_HEIGHT } from '@shared/chrome'
import { cx } from '@/components/ui'
import { keyCaptureActive } from '@/lib/keyCapture'
import u from '@/components/ui/ui.module.css'
import s from './titlebar.module.css'

/** Entries a keyboard can land on. */
const choosable = (item: AppMenuItem): boolean => item.type !== 'separator' && item.enabled

const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

/**
 * Where the pointer last really was, noted after each move has been handled.
 * A menu that opens under a resting pointer is sent a mouse event at that same
 * place a moment later; taken as pointing at an entry, it moved the highlight
 * back from where the arrow keys had put it. Only a real move points.
 */
let lastPointer = ''
const pointerMoved = (e: React.MouseEvent): boolean => `${e.clientX},${e.clientY}` !== lastPointer

interface Open {
  /** Which top-level menu. */
  menu: number
  /** The highlighted entry in it, or -1. */
  active: number
  /** The entry whose submenu is showing, or null. */
  sub: number | null
  /** The highlighted entry in that submenu, or -1. */
  subActive: number
}

export const TitleBar: React.FC = () => {
  const [menus, setMenus] = useState<AppMenuItem[]>([])
  const menusNow = useRef(menus)
  menusNow.current = menus
  const [open, setOpen] = useState<Open | null>(null)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ x: 0, y: TITLE_BAR_HEIGHT })

  const load = useCallback(async (): Promise<AppMenuItem[]> => {
    try {
      const next = await window.autosermon['app:menu']()
      setMenus(next)
      return next
    } catch {
      return []
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Layers that fill the window start below this row (global.css --titlebar-h).
  useLayoutEffect(() => {
    document.documentElement.dataset.titlebar = 'custom'
    return () => {
      delete document.documentElement.dataset.titlebar
    }
  }, [])

  const close = useCallback(() => setOpen(null), [])

  /**
   * Opens a menu at once, as it was last read, and reads it afresh behind it:
   * a tick may have moved since. Waiting for that read first left a gap in
   * which the next key (Alt+O, then the arrow) went to whatever was under the
   * menu: a layer in the slide editor, or the live deck.
   */
  const show = useCallback(
    async (menu: number, active = -1) => {
      if (menusNow.current[menu]) {
        setOpen({ menu, active, sub: null, subActive: -1 })
        await load()
        return
      }
      const fresh = await load()
      if (!fresh[menu]) return
      setOpen({ menu, active, sub: null, subActive: -1 })
    },
    [load]
  )

  const run = useCallback(
    (item: AppMenuItem) => {
      if (!choosable(item) || item.type === 'submenu') return
      close()
      void window.autosermon['app:menuClick'](item.path)
    },
    [close]
  )

  // Under the menu's own button.
  useLayoutEffect(() => {
    if (!open) return
    const r = buttons.current[open.menu]?.getBoundingClientRect()
    if (r) setAt({ x: Math.round(r.left), y: TITLE_BAR_HEIGHT })
  }, [open])

  // Outside a menu, or away from the window, closes it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (panel.current?.contains(target)) return
      if (buttons.current.some((b) => b?.contains(target))) return
      close()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', close)
    }
  }, [open, close])

  /*
   * The keyboard: Alt and a menu's letter anywhere; arrows, Enter and Escape while one is open.
   *
   * The listener is added once, when the bar is: a window listener runs in the
   * order it was added, and one re-added each time a menu opened or closed fell
   * behind the slide editor's and the stage and theme editors', which then took
   * the arrows, Enter and Escape meant for the open menu (and Alt+H for the hand
   * tool). The handler it calls is the latest one, so it still sees the state.
   */
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (e: KeyboardEvent): void => {
    if (!open) {
      // A Set button waiting for a key takes Alt+F like any other (lib/keyCapture.ts).
      if (keyCaptureActive()) return
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.key.length !== 1) return
      const i = menus.findIndex((m) => m.mnemonic === e.key.toUpperCase())
      if (i < 0) return
      e.preventDefault()
      e.stopImmediatePropagation()
      void show(i, firstChoosable(menus[i].submenu ?? []))
      return
    }
    const list = menus[open.menu]?.submenu ?? []
    const subList = open.sub !== null ? list[open.sub]?.submenu ?? [] : null
    const step = (items: AppMenuItem[], from: number, by: number): number => {
      for (let n = 1; n <= items.length; n++) {
        const i = (from + by * n + items.length * n) % items.length
        if (choosable(items[i])) return i
      }
      return from
    }
    const handled = (): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    switch (e.key) {
      case 'Escape':
        handled()
        if (open.sub !== null) setOpen({ ...open, sub: null, subActive: -1 })
        else close()
        break
      case 'ArrowDown':
        handled()
        if (subList) setOpen({ ...open, subActive: step(subList, open.subActive, 1) })
        else setOpen({ ...open, active: step(list, open.active, 1) })
        break
      case 'ArrowUp':
        handled()
        if (subList) setOpen({ ...open, subActive: step(subList, open.subActive < 0 ? 0 : open.subActive, -1) })
        else setOpen({ ...open, active: step(list, open.active < 0 ? 0 : open.active, -1) })
        break
      case 'ArrowRight': {
        handled()
        const here = list[open.active]
        if (!subList && here?.type === 'submenu' && here.enabled) {
          setOpen({ ...open, sub: open.active, subActive: firstChoosable(here.submenu ?? []) })
        } else {
          void show((open.menu + 1) % menus.length, firstChoosable(menus[(open.menu + 1) % menus.length]?.submenu ?? []))
        }
        break
      }
      case 'ArrowLeft':
        handled()
        if (subList) setOpen({ ...open, sub: null, subActive: -1 })
        else void show((open.menu - 1 + menus.length) % menus.length, firstChoosable(menus[(open.menu - 1 + menus.length) % menus.length]?.submenu ?? []))
        break
      case 'Enter':
      case ' ': {
        handled()
        if (subList) {
          const item = subList[open.subActive]
          if (item) run(item)
        } else {
          const item = list[open.active]
          if (item?.type === 'submenu') setOpen({ ...open, sub: open.active, subActive: firstChoosable(item.submenu ?? []) })
          else if (item) run(item)
        }
        break
      }
      default:
        // A shortcut pressed with a menu open is still that shortcut; the menu gets out of the way.
        if (e.ctrlKey || e.metaKey) close()
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyHandler.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // After the entries have had the move (the window hears it last), so they compare with the one before.
  useEffect(() => {
    const note = (e: MouseEvent): void => {
      lastPointer = `${e.clientX},${e.clientY}`
    }
    window.addEventListener('mousemove', note)
    return () => window.removeEventListener('mousemove', note)
  }, [])

  const menu = open ? menus[open.menu] : null

  return (
    <div
      className="drag-region"
      role="menubar"
      aria-label="Application menu"
      style={{
        height: TITLE_BAR_HEIGHT,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: '0 6px',
        // The system's window buttons are laid over the right end of this row.
        paddingRight: 'calc(100vw - env(titlebar-area-width, 100vw) + 6px)',
        background: 'var(--bg)',
        position: 'relative',
        zIndex: 95,
        userSelect: 'none'
      }}
    >
      {menus.map((m, i) => (
        <button
          key={m.label}
          ref={(el) => {
            buttons.current[i] = el
          }}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.menu === i}
          className={cx(s.menu, open?.menu === i && s.menuOpen)}
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => (open?.menu === i ? close() : void show(i))}
          // Across the row with one open, the way a menu bar is read.
          onMouseEnter={() => {
            if (open && open.menu !== i) void show(i)
          }}
        >
          {m.label}
        </button>
      ))}

      {menu?.submenu &&
        open &&
        createPortal(
          <div
            ref={panel}
            role="menu"
            aria-label={menu.label}
            className={u.menu}
            onMouseDown={keepFocus}
            style={{ position: 'fixed', left: at.x, top: at.y, minWidth: 250, zIndex: 96 }}
          >
            <Entries
              items={menu.submenu}
              active={open.active}
              openSub={open.sub}
              subActive={open.subActive}
              onHover={(i) =>
                setOpen((o) =>
                  o ? { ...o, active: i, sub: menu.submenu?.[i]?.type === 'submenu' ? i : null, subActive: -1 } : o
                )
              }
              onSubHover={(j) => setOpen((o) => (o ? { ...o, subActive: j } : o))}
              onChoose={run}
            />
          </div>,
          document.body
        )}
    </div>
  )
}

const firstChoosable = (items: AppMenuItem[]): number => items.findIndex(choosable)

/** One menu's entries, and the submenu of the one open. */
const Entries: React.FC<{
  items: AppMenuItem[]
  active: number
  openSub: number | null
  subActive: number
  onHover: (i: number) => void
  onSubHover: (i: number) => void
  onChoose: (item: AppMenuItem) => void
}> = ({ items, active, openSub, subActive, onHover, onSubHover, onChoose }) => (
  <>
    {items.map((item, i) =>
      item.type === 'separator' ? (
        <div key={i} className={u.menuSep} />
      ) : (
        <div key={i} style={{ position: 'relative' }} onMouseMove={(e) => pointerMoved(e) && (active !== i || (item.type === 'submenu' && openSub !== i)) && onHover(i)}>
          <Entry item={item} active={active === i || openSub === i} onChoose={onChoose} />
          {openSub === i && item.submenu && (
            <div
              role="menu"
              aria-label={item.label}
              className={u.menu}
              style={{ position: 'absolute', left: '100%', top: -5, marginLeft: 4, minWidth: 260, maxHeight: 440, overflow: 'auto' }}
            >
              {item.submenu.map((sub, j) =>
                sub.type === 'separator' ? (
                  <div key={j} className={u.menuSep} />
                ) : (
                  <div key={j} onMouseMove={(e) => pointerMoved(e) && subActive !== j && onSubHover(j)}>
                    <Entry item={sub} active={subActive === j} onChoose={onChoose} />
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )
    )}
  </>
)

const Entry: React.FC<{ item: AppMenuItem; active: boolean; onChoose: (item: AppMenuItem) => void }> = ({
  item,
  active,
  onChoose
}) => {
  const ticked = item.type === 'checkbox' || item.type === 'radio'
  return (
    <button
      type="button"
      tabIndex={-1}
      role={item.type === 'checkbox' ? 'menuitemcheckbox' : item.type === 'radio' ? 'menuitemradio' : 'menuitem'}
      aria-checked={ticked ? item.checked === true : undefined}
      aria-haspopup={item.type === 'submenu' ? 'menu' : undefined}
      disabled={!item.enabled}
      className={cx(u.menuItem, active && u.menuItemActive)}
      style={{ color: item.enabled ? undefined : 'var(--fg-faint)' }}
      onMouseDown={keepFocus}
      onClick={(e) => {
        e.stopPropagation()
        onChoose(item)
      }}
    >
      <span style={{ width: 12, flex: 'none', textAlign: 'center', fontSize: 11 }}>{ticked && item.checked ? '✓' : ''}</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
        {item.label}
      </span>
      <span className={u.menuRight}>{item.type === 'submenu' ? '›' : item.accelerator ?? ''}</span>
    </button>
  )
}
