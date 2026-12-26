/**
 * The AutoSermon control set.
 *
 * Every screen composes from these. They are deliberately thin — layout stays
 * in the screens, and these own only the visual language from the design.
 */
import { tr, trn } from '@shared/i18n'
import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { isColorText, swatchHex } from '@/lib/color'
import { addEscapeLayer, nextEscapeOrder } from './escape'
import { beforeLeavingPage } from '@/lib/leavingPage'
import { TOAST_MS, TOAST_SHOWN, addToast, type Toast } from './toasts'
import s from './ui.module.css'

export const cx = (...parts: Array<string | false | null | undefined>): string =>
  parts.filter(Boolean).join(' ')

/* ------------------------------------------------------------- Button */

type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'subtle' | 'golive'
type ControlSize = 'xs' | 'sm' | 'md' | 'lg'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ControlSize
  icon?: boolean
  block?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size, icon, block, className, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        s.btn,
        variant === 'primary' && s.primary,
        variant === 'ghost' && s.ghost,
        variant === 'danger' && s.danger,
        variant === 'subtle' && s.subtle,
        variant === 'golive' && cx(s.golive, s.btn),
        size === 'xs' && s.sizeXs,
        size === 'sm' && s.sizeSm,
        size === 'md' && s.sizeMd,
        size === 'lg' && s.sizeLg,
        icon && s.iconBtn,
        block && s.block,
        className
      )}
      {...rest}
    />
  )
})

/* -------------------------------------------------------------- Input */

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg'
  mono?: boolean
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = 'sm', mono, className, ...rest },
  ref
) {
  return (
    <input
      ref={ref}
      className={cx(
        s.field,
        size === 'md' && s.fieldMd,
        size === 'lg' && s.fieldLg,
        mono && s.fieldMono,
        className
      )}
      {...rest}
    />
  )
})

/** Input with a leading adornment (search icon, label, etc). */
export const InputGroup: React.FC<
  React.PropsWithChildren<{ className?: string; style?: React.CSSProperties }>
> = ({ children, className, style }) => (
  <div className={cx(s.inputWrap, className)} style={{ height: 26, fontSize: 11, ...style }}>
    {children}
  </div>
)

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, spellCheck = false, ...rest }, ref) {
    return <textarea ref={ref} spellCheck={spellCheck} className={cx(s.textarea, className)} {...rest} />
  }
)

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md'
  options?: Array<string | { value: string; label: string; disabled?: boolean }>
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'sm', options, className, children, ...rest },
  ref
) {
  return (
    <select ref={ref} className={cx(s.select, size === 'md' && s.selectMd, className)} {...rest}>
      {options
        ? options.map((o) => {
            const value = typeof o === 'string' ? o : o.value
            const label = typeof o === 'string' ? o : o.label
            return (
              <option key={value} value={value} disabled={typeof o === 'string' ? undefined : o.disabled}>
                {label}
              </option>
            )
          })
        : children}
    </select>
  )
})

/* ------------------------------------------------------------- Toggle */

export interface ToggleProps {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  title?: string
  'aria-label'?: string
}

export const Toggle: React.FC<ToggleProps> = ({ checked, onChange, disabled, title, ...aria }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={aria['aria-label'] ?? title}
    title={title}
    disabled={disabled}
    onClick={(e) => {
      e.stopPropagation()
      onChange(!checked)
    }}
    className={cx(s.toggle, checked && s.toggleOn)}
  >
    <span className={cx(s.knob, checked && s.knobOn)} />
  </button>
)

/** Full-width label + toggle row, as used in the transcription menu. */
export const ToggleRow: React.FC<{
  label: React.ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  title?: string
  right?: React.ReactNode
}> = ({ label, checked, onChange, title, right }) => (
  <button type="button" className={s.toggleRow} title={title} onClick={() => onChange(!checked)}>
    <Toggle checked={checked} onChange={onChange} title={title} />
    <span style={{ flex: 1 }}>{label}</span>
    {right}
  </button>
)

/* ---------------------------------------------------------- Segmented */

export interface SegmentedOption<T extends string> {
  value: T
  label: React.ReactNode
  title?: string
  disabled?: boolean
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
  fill,
  className
}: {
  value: T
  options: Array<SegmentedOption<T>>
  onChange: (next: T) => void
  size?: 'sm' | 'xs' | 'md'
  fill?: boolean
  className?: string
}): React.ReactElement {
  return (
    <div
      className={cx(s.segmented, size === 'sm' && s.segSm, size === 'xs' && s.segXs, fill && s.segFill, className)}
      role="tablist"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          title={o.title ?? (typeof o.label === 'string' ? o.label : undefined)}
          disabled={o.disabled}
          className={cx(s.segItem, o.value === value && s.segOn)}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------- Tabs */

export function Tabs<T extends string>({
  value,
  options,
  onChange,
  bordered,
  height,
  className
}: {
  value: T
  options: Array<{ value: T; label: React.ReactNode; title?: string }>
  onChange: (next: T) => void
  bordered?: boolean
  height?: number
  className?: string
}): React.ReactElement {
  return (
    <div className={cx(s.tabs, bordered && s.tabsBordered, className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          title={o.title}
          className={cx(s.tab, o.value === value && s.tabOn)}
          style={height ? { height } : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.value === value && <span className={s.tabUnderline} />}
        </button>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------- Card */

export const Card: React.FC<
  React.PropsWithChildren<{ title?: React.ReactNode; desc?: React.ReactNode; actions?: React.ReactNode; className?: string }>
> = ({ title, desc, actions, children, className }) => (
  <section className={cx(s.card, className)}>
    {(title || desc || actions) && (
      <header className={s.cardHeader} style={actions ? { flexDirection: 'row', alignItems: 'center' } : undefined}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1 }}>
          {title && <span className={s.cardTitle}>{title}</span>}
          {desc && <span className={s.cardDesc}>{desc}</span>}
        </div>
        {actions}
      </header>
    )}
    {children}
  </section>
)

export const CardBody: React.FC<React.PropsWithChildren<{ className?: string; style?: React.CSSProperties }>> = ({
  children,
  className,
  style
}) => (
  <div className={cx(s.cardBody, className)} style={style}>
    {children}
  </div>
)

/**
 * A settings row: label + description on the left, control on the right.
 *
 * A row a click would normally act on (`onClick`) stays a real `<button>`
 * when `disabled` takes the handler away, so it keeps the disabled semantics
 * (and the native `:disabled` state Playwright's `toBeDisabled()` and a
 * screen reader both look for) instead of silently becoming an inert `<div>`.
 */
export const Row: React.FC<{
  label?: React.ReactNode
  desc?: React.ReactNode
  children?: React.ReactNode
  onClick?: () => void
  disabled?: boolean
  title?: string
  className?: string
  style?: React.CSSProperties
}> = ({ label, desc, children, onClick, disabled, title, className, style }) => {
  const isButton = Boolean(onClick) || disabled
  const Tag = (isButton ? 'button' : 'div') as 'div'
  return (
    <Tag
      className={cx(s.row, isButton && s.rowButton, className)}
      title={title}
      style={style}
      {...(isButton ? { onClick, disabled, type: 'button' as const } : {})}
    >
      {(label || desc) && (
        <span className={s.rowLabel}>
          {label && <span>{label}</span>}
          {desc && <span className={s.rowDesc}>{desc}</span>}
        </span>
      )}
      {children}
    </Tag>
  )
}

/* --------------------------------------------------------------- Kbd */

export const Kbd: React.FC<React.PropsWithChildren<{ className?: string }>> = ({ children, className }) => (
  <kbd className={cx(s.kbd, className)}>{children}</kbd>
)

export const Badge: React.FC<
  React.PropsWithChildren<{ color?: string; mono?: boolean; className?: string; title?: string }>
> = ({ children, color, mono, className, title }) => (
  <span className={cx(s.badge, mono && s.badgeMono, className)} style={color ? { color } : undefined} title={title}>
    {children}
  </span>
)

export const Dot: React.FC<{ color: string; pulse?: boolean; size?: number }> = ({ color, pulse, size = 6 }) => (
  <span
    className={cx(s.dot, pulse && s.dotPulse)}
    style={{ background: color, width: size, height: size }}
  />
)

export const Spinner: React.FC<{ className?: string }> = ({ className }) => (
  <span className={cx(s.spinner, className)} />
)

export const Empty: React.FC<React.PropsWithChildren<{ dashed?: boolean; className?: string }>> = ({
  children,
  dashed,
  className
}) => <div className={cx(s.empty, dashed && s.emptyDashed, className)}>{children}</div>

/* ------------------------------------------------------ Escape layers */

/**
 * Makes something Escape closes one of the layers (./escape.ts) for as long as
 * `open` is true: Escape then closes it, and only it, while it is the newest
 * one open. Menus, dialogs, popovers and the search list already are.
 */
export function useEscapeLayer(open: boolean, onClose: () => void): void {
  const close = useRef(onClose)
  close.current = onClose
  // Counted while rendering, which reaches a dialog before anything opened inside it.
  const order = useRef(0)
  if (!open) order.current = 0
  else if (order.current === 0) order.current = nextEscapeOrder()
  useEffect(() => {
    if (!open) return
    return addEscapeLayer({ order: order.current || nextEscapeOrder(), close: () => close.current() })
  }, [open])
}

/* -------------------------------------------------------------- Menu */

export interface MenuItemSpec {
  /** A separator when true; every other field is ignored. */
  sep?: boolean
  label?: React.ReactNode
  /** Right-aligned shortcut hint. */
  right?: string
  /** Colour swatch on the left. */
  dot?: string
  danger?: boolean
  header?: boolean
  /** Header rendered as-is rather than shouted — for values, not captions. */
  plain?: boolean
  disabled?: boolean
  /** Shown on hover: above all why a disabled entry cannot be chosen. */
  title?: string
  checked?: boolean
  onSelect?: () => void
  /** Nested submenu, opened on hover. */
  items?: MenuItemSpec[]
  /** As tall as its label: an entry with a picture in it (a theme's boxes). */
  tall?: boolean
  /** A switch at the entry's end, turned with the menu still open; `change` answers how it is afterwards. */
  toggle?: { label: string; on: boolean; change: (next: boolean) => Promise<boolean> }
}

export interface MenuPosition {
  x: number
  y: number
}

/** An entry's switch. It moves at once, and goes back if the change did not take. */
const MenuSwitch: React.FC<{ spec: NonNullable<MenuItemSpec['toggle']> }> = ({ spec }) => {
  const [on, setOn] = useState(spec.on)
  const busy = useRef(false)
  return (
    <Toggle
      checked={on}
      aria-label={spec.label}
      onChange={(next) => {
        if (busy.current) return
        busy.current = true
        setOn(next)
        void spec
          .change(next)
          .then(setOn, () => setOn(!next))
          .finally(() => {
            busy.current = false
          })
      }}
    />
  )
}

/**
 * Floating menu used for both dropdowns and right-click menus. Positions
 * itself inside the viewport and closes on outside click / Escape.
 */
export const Menu: React.FC<{
  at: MenuPosition
  items: MenuItemSpec[]
  onClose: () => void
  width?: number
}> = ({ at, items, onClose, width = 236 }) => {
  const ref = useRef<HTMLDivElement>(null)
  const rows = useRef<Array<HTMLDivElement | null>>([])
  const [pos, setPos] = useState(at)
  const [openSub, setOpenSub] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = Math.min(at.x, window.innerWidth - r.width - 8)
    const y = Math.min(at.y, window.innerHeight - r.height - 8)
    setPos({ x: Math.max(8, x), y: Math.max(8, y) })
  }, [at.x, at.y, items.length])

  // Escape closes the menu and leaves open whatever it was opened from.
  useEscapeLayer(true, onClose)

  return createPortal(
    <div
      style={{ position: 'fixed', inset: 0, zIndex: 90, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div
        ref={ref}
        className={s.menu}
        style={{ position: 'absolute', left: pos.x, top: pos.y, width }}
        onClick={(e) => e.stopPropagation()}
        role="menu"
      >
        {items.map((it, i) =>
          it.sep ? (
            <div key={i} className={s.menuSep} />
          ) : it.header ? (
            <div
              key={i}
              className={cx(s.menuLabel, it.plain && s.menuLabelPlain)}
              title={typeof it.label === 'string' ? it.label : undefined}
            >
              {it.label}
            </div>
          ) : (
            <div
              key={i}
              ref={(el) => {
                rows.current[i] = el
              }}
              style={{ position: 'relative' }}
              className={it.toggle && s.menuRowSwitch}
              onMouseEnter={() => setOpenSub(it.items ? i : null)}
            >
              <button
                type="button"
                /*
                 * An entry with a tick is a switch, and it was announced as a
                 * plain command with a check mark glyph nobody reading by
                 * ear ever heard. The role and state say what the ✓ shows.
                 */
                role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={it.checked === undefined ? undefined : it.checked}
                disabled={it.disabled}
                title={it.title}
                className={cx(s.menuItem, it.tall && s.menuItemTall, it.danger && s.menuItemDanger, openSub === i && s.menuItemActive)}
                onClick={(e) => {
                  e.stopPropagation()
                  if (it.items) return
                  // Closed, and drawn closed, before the entry runs: one that leaves the page would otherwise leave it open (lib/leavingPage).
                  flushSync(onClose)
                  it.onSelect?.()
                }}
              >
                {it.dot !== undefined ? (
                  <span className={s.menuDot} style={{ background: it.dot }} />
                ) : (
                  <span className={s.menuDot} style={{ background: 'transparent' }} />
                )}
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</span>
                {it.checked && <span className={s.menuRight}>✓</span>}
                <span className={s.menuRight}>{it.items ? '›' : it.right ?? ''}</span>
              </button>
              {it.toggle && <MenuSwitch spec={it.toggle} />}
              {it.items && openSub === i && (
                <SubMenu anchor={rows.current[i]} label={it.label} items={it.items} onClose={onClose} />
              )}
            </div>
          )
        )}
      </div>
    </div>,
    document.body
  )
}

/**
 * A submenu, opened beside the entry it belongs to, and itself able to hold
 * submenus (Add action › Props › a prop › Show).
 *
 * Placed in window coordinates from that entry rather than inside it, so a
 * submenu of a submenu is not cut off by the scrolling list it opened from,
 * and one with no room on the right opens to the left. Its entries keep the
 * plain menuitem role they have always had.
 */
const SubMenu: React.FC<{
  anchor: HTMLElement | null
  label: React.ReactNode
  items: MenuItemSpec[]
  onClose: () => void
}> = ({ anchor, label, items, onClose }) => {
  const ref = useRef<HTMLDivElement>(null)
  const rows = useRef<Array<HTMLDivElement | null>>([])
  const [pos, setPos] = useState<MenuPosition | null>(null)
  const [openSub, setOpenSub] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !anchor) return
    const a = anchor.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    let x = a.right + 4
    if (x + r.width > window.innerWidth - 8) x = Math.max(8, a.left - r.width - 4)
    const y = Math.max(8, Math.min(a.top, window.innerHeight - r.height - 8))
    setPos({ x, y })
  }, [anchor, items.length])

  return (
    <div
      ref={ref}
      className={s.menu}
      // Same roles as the parent list: without them a screen reader loses every submenu entry.
      role="menu"
      aria-label={typeof label === 'string' ? label : undefined}
      style={{
        position: 'fixed',
        left: pos?.x ?? 0,
        top: pos?.y ?? 0,
        // Measured before it is painted, so it never shows in the wrong place first.
        visibility: pos ? undefined : 'hidden',
        width: 230,
        maxHeight: 440,
        overflow: 'auto',
        zIndex: 1
      }}
    >
      {items.map((sub, j) =>
        sub.sep ? (
          <div key={j} className={s.menuSep} />
        ) : sub.header ? (
          <div key={j} className={cx(s.menuLabel, sub.plain && s.menuLabelPlain)}>
            {sub.label}
          </div>
        ) : (
          <div
            key={j}
            ref={(el) => {
              rows.current[j] = el
            }}
            onMouseEnter={() => setOpenSub(sub.items ? j : null)}
          >
            <button
              type="button"
              // A ticked entry says so to a screen reader too, as the top level does.
              role={sub.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={sub.checked === undefined ? undefined : sub.checked}
              disabled={sub.disabled}
              title={sub.title}
              className={cx(s.menuItem, sub.tall && s.menuItemTall, sub.danger && s.menuItemDanger, openSub === j && s.menuItemActive)}
              onClick={(e) => {
                e.stopPropagation()
                if (sub.items) return
                flushSync(onClose)
                sub.onSelect?.()
              }}
            >
              <span className={s.menuDot} style={{ background: sub.dot ?? 'transparent' }} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub.label}</span>
              {sub.checked && <span className={s.menuRight}>✓</span>}
              {sub.items ? (
                <span className={s.menuRight}>›</span>
              ) : sub.right ? (
                <span className={s.menuRight}>{sub.right}</span>
              ) : null}
            </button>
            {sub.items && openSub === j && (
              <SubMenu anchor={rows.current[j]} label={sub.label} items={sub.items} onClose={onClose} />
            )}
          </div>
        )
      )}
    </div>
  )
}

/* --------------------------------------------------- menu controller */

interface MenuState {
  at: MenuPosition
  items: MenuItemSpec[]
  width?: number
}

/**
 * Hook giving a screen one imperative menu. `openAt` for context menus,
 * `openUnder` to anchor a dropdown beneath the button that was clicked.
 */
export function useMenu(): {
  menu: React.ReactNode
  openAt: (e: React.MouseEvent, items: MenuItemSpec[], width?: number) => void
  openUnder: (e: React.MouseEvent, items: MenuItemSpec[], width?: number) => void
  /**
   * Anchor a dropdown to an element rather than to a click.
   *
   * For a menu whose contents have to be fetched before it can be shown: by the
   * time the answer arrives the click event has been reset and its
   * `currentTarget` is gone, so the element is what survives the wait.
   */
  openBelow: (anchor: HTMLElement, items: MenuItemSpec[], width?: number) => void
  close: () => void
  isOpen: boolean
} {
  const [state, setState] = useState<MenuState | null>(null)
  const close = useCallback(() => setState(null), [])
  // Put away before the app shows another page, while this page can still draw it closed (lib/leavingPage).
  const open = state !== null
  useEffect(() => (open ? beforeLeavingPage(() => flushSync(() => setState(null))) : undefined), [open])

  const openAt = useCallback((e: React.MouseEvent, items: MenuItemSpec[], width?: number) => {
    e.preventDefault()
    e.stopPropagation()
    setState({ at: { x: e.clientX, y: e.clientY }, items, width })
  }, [])

  const openUnder = useCallback((e: React.MouseEvent, items: MenuItemSpec[], width?: number) => {
    e.preventDefault()
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setState({ at: { x: r.left, y: r.bottom + 4 }, items, width })
  }, [])

  const openBelow = useCallback((anchor: HTMLElement, items: MenuItemSpec[], width?: number) => {
    const r = anchor.getBoundingClientRect()
    setState({ at: { x: r.left, y: r.bottom + 4 }, items, width })
  }, [])

  return {
    menu: state ? <Menu at={state.at} items={state.items} width={state.width} onClose={close} /> : null,
    openAt,
    openUnder,
    openBelow,
    close,
    isOpen: state !== null
  }
}

/* ------------------------------------------------------------ Popover */

/** Anchored popover that closes on outside click; used for inline pickers. */
export const Popover: React.FC<
  React.PropsWithChildren<{
    open: boolean
    onClose: () => void
    /** Offsets relative to the positioned ancestor. */
    style?: React.CSSProperties
    className?: string
  }>
> = ({ open, onClose, style, className, children }) => {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    /*
     * On 'click', not 'mousedown': the button that opens this popover is
     * outside `ref`, so mousedown closed it a beat before its own click
     * handler ran — and a toggle button's handler reads the state react just
     * set (now closed) and flips it, reopening the popover the same click
     * was meant to close. 'click' fires on the trigger's own listener first
     * (document order puts a React root below `document`), so a toggle
     * closes there and this only catches an actual outside click.
     */
    /*
     * Heard in the capture phase, so a control that stops its own click (Save,
     * a menu entry) still closes it; and closed a tick later, after that
     * control's handler, so a toggle that has just closed it is not undone.
     */
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setTimeout(onClose, 0)
    }
    // Defer so the click that opened the popover does not immediately close it.
    const t = setTimeout(() => document.addEventListener('click', onDown, true), 0)
    return () => {
      clearTimeout(t)
      document.removeEventListener('click', onDown, true)
    }
  }, [open, onClose])

  // Escape closes it and nothing under it: a dialog it sits in heard the key first and closed instead.
  useEscapeLayer(open, onClose)

  /*
   * Never past the window's bottom edge: a popover taller than the room under
   * it (the editor's Animations with a layer's every step open) scrolls inside
   * instead of running off the window with its last controls out of reach.
   * Only then: one that fits keeps overflow visible, so a picker that opens
   * from inside it is not clipped. scrollHeight is the content's whole height
   * whether it is clipped or not, so setting the limit never feeds back.
   */
  useLayoutEffect(() => {
    const el = ref.current
    if (!open || !el) return
    const fit = (): void => {
      const room = Math.max(160, Math.floor(window.innerHeight - el.getBoundingClientRect().top - 8))
      const tall = el.scrollHeight + 2 > room
      el.style.maxHeight = tall ? `${room}px` : ''
      el.style.overflowY = tall ? 'auto' : ''
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    for (const child of el.children) watch.observe(child)
    window.addEventListener('resize', fit)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [open])

  if (!open) return null
  return (
    <div
      ref={ref}
      data-popover=""
      className={cx('fade-in', className)}
      style={{
        position: 'absolute',
        background: 'var(--surface)',
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--r-lg)',
        boxShadow: 'var(--shadow-menu)',
        zIndex: 60,
        ...style
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  )
}

/* -------------------------------------------------------------- Modal */

type ModalProps = React.PropsWithChildren<{
  open: boolean
  onClose: () => void
  title?: React.ReactNode
  sub?: React.ReactNode
  width?: number
  align?: 'center' | 'top'
  footer?: React.ReactNode
  /** Rendered between the header and the scrolling body. */
  beforeBody?: React.ReactNode
  zIndex?: number
  bodyPadding?: string
}>

export const Modal: React.FC<ModalProps> = (props) => (props.open ? <ModalFrame {...props} /> : null)

/**
 * An open dialog: mounted only while it is open, so what had the keyboard
 * before it can be read before anything inside takes it.
 */
const ModalFrame: React.FC<ModalProps> = ({ onClose, title, sub, width = 640, align = 'center', footer, beforeBody, children, zIndex, bodyPadding }) => {
  const body = useRef<HTMLDivElement>(null)
  // Read at the first render, before a field inside takes the keyboard with autoFocus.
  const [returnTo] = useState(() => document.activeElement)
  // Only a title and buttons: as much space under the title as over it.
  const padding = bodyPadding ?? (children === null || children === undefined || children === false ? '0 0 14px' : undefined)

  useEscapeLayer(true, onClose)

  /*
   * The dialog takes the keyboard when it opens, unless a field in it already
   * has. Opened from a menu entry, the focus fell to the page when the menu
   * went; opened from a button, it stayed on the button. Either way the keys
   * landed outside the dialog, so Space, the arrows and the section letters
   * pressed in it moved the live slide. The body takes it, being what
   * PageDown and the arrows scroll.
   *
   * On closing, the keyboard goes back to what had it, unless something else
   * has taken it since; failing that, to a dialog still open beneath.
   */
  useEffect(() => {
    const el = body.current
    const dialog = el?.closest('[role="dialog"]') ?? null
    if (el && !dialog?.contains(document.activeElement)) el.focus({ preventScroll: true })
    return () => {
      /*
       * Only a dialog that has gone gives the keyboard back. A real close has
       * taken it out of the page by now; StrictMode's rehearsal unmount in dev
       * leaves it there, and handing focus back then stole it from the field
       * that autoFocus had just given it.
       */
      if (dialog?.isConnected) return
      /*
       * On the next turn, not now. A dialog closed by Enter in its field still
       * has that key's press to come, and the button that opened it, given
       * the keyboard back at once, took the press as a click and opened the
       * dialog again, empty.
       */
      window.setTimeout(() => {
        const now = document.activeElement
        // Something else has the keyboard now: a field, or what this dialog opened.
        if (now && now !== document.body && !dialog?.contains(now)) return
        if (returnTo instanceof HTMLElement && returnTo !== document.body && returnTo.isConnected) {
          returnTo.focus({ preventScroll: true })
          return
        }
        const beneath = Array.from(document.querySelectorAll<HTMLElement>('[data-modal-body]')).filter((b) => b !== el)
        beneath[beneath.length - 1]?.focus({ preventScroll: true })
      }, 0)
    }
  }, [returnTo])

  return createPortal(
    <div
      className={cx(s.backdrop, align === 'center' ? s.backdropCenter : s.backdropTop)}
      style={zIndex ? { zIndex } : undefined}
      onClick={onClose}
      role="presentation"
    >
      <div
        className={s.modal}
        style={{ width }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        {(title || sub) && (
          <div className={s.modalHeader}>
            <div style={{ flex: 1 }}>
              {title && <div className={s.modalTitle}>{title}</div>}
              {sub && <div className={s.modalSub}>{sub}</div>}
            </div>
            <Button variant="subtle" size="md" icon onClick={onClose} title={tr('Close')}>
              ×
            </Button>
          </div>
        )}
        {beforeBody}
        <div
          ref={body}
          className={s.modalBody}
          style={padding ? { padding } : undefined}
          tabIndex={-1}
          data-modal-body=""
        >
          {children}
        </div>
        {footer && <div className={s.modalFooter}>{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

/** Yes/no confirmation built on Modal — used before destructive actions. */
export const ConfirmDialog: React.FC<{
  open: boolean
  title: string
  message?: React.ReactNode
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}> = ({ open, title, message, confirmLabel = tr('Confirm'), danger, onConfirm, onClose }) => (
  <Modal
    open={open}
    onClose={onClose}
    title={title}
    width={440}
    zIndex={95}
    footer={
      <>
        {/* Enter answers it, but never with a deletion: a destructive one waits on Cancel. */}
        <Button autoFocus={danger} onClick={onClose}>
          {tr('Cancel')}
        </Button>
        <Button autoFocus={!danger} variant={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose() }}>
          {confirmLabel}
        </Button>
      </>
    }
  >
    {message ? (
      <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: 'var(--fg-muted)' }} className="pretty">
        {message}
      </p>
    ) : null}
  </Modal>
)

/** Single-field prompt — rename, new playlist, new folder. */
export const PromptDialog: React.FC<{
  open: boolean
  title: string
  label?: string
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
  /** Empty is an answer too: a slide's name cleared goes back to its group or its number. */
  allowEmpty?: boolean
  /** Whether what is typed can be confirmed, when it has to be more than some words: a number of seconds. */
  accepts?: (value: string) => boolean
  onSubmit: (value: string) => void
  onClose: () => void
}> = ({ open, title, label, defaultValue = '', placeholder, confirmLabel = tr('Save'), allowEmpty, accepts, onSubmit, onClose }) => {
  const [value, setValue] = useState(defaultValue)
  const ready = (allowEmpty || value.trim() !== '') && (accepts?.(value.trim()) ?? true)
  useEffect(() => {
    if (open) setValue(defaultValue)
  }, [open, defaultValue])
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      width={420}
      zIndex={95}
      footer={
        <>
          <Button onClick={onClose}>{tr('Cancel')}</Button>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={() => {
              onSubmit(value.trim())
              onClose()
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--fg-muted)' }}>
        {label}
        <Input
          size="md"
          autoFocus
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && ready) {
              onSubmit(value.trim())
              onClose()
            }
          }}
        />
      </label>
    </Modal>
  )
}

/* ------------------------------------------------------------- Toasts */

export type { Toast }

const ToastCtx = createContext<{ push: (level: Toast['level'], message: string) => void }>({
  push: () => undefined
})

export const useToast = (): { push: (level: Toast['level'], message: string) => void } => useContext(ToastCtx)

export const ToastProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([])
  // The list as last set, so a burst of toasts in one tick each build on the one before.
  const held = useRef<Toast[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((ids: readonly string[]) => {
    for (const id of ids) {
      clearTimeout(timers.current.get(id))
      timers.current.delete(id)
    }
    held.current = held.current.filter((t) => !ids.includes(t.id))
    setToasts(held.current)
  }, [])

  const push = useCallback(
    (level: Toast['level'], message: string) => {
      const next = addToast(held.current, level, message, Math.random().toString(36).slice(2))
      const kept = new Set(next.map((t) => t.id))
      for (const [id, timer] of timers.current) {
        if (kept.has(id)) continue
        clearTimeout(timer)
        timers.current.delete(id)
      }
      // Said again, it stays its full time from now.
      const said = next[next.length - 1]
      clearTimeout(timers.current.get(said.id))
      timers.current.set(said.id, setTimeout(() => dismiss([said.id]), TOAST_MS))
      held.current = next
      setToasts(next)
    },
    [dismiss]
  )

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [])

  /*
   * One value for the life of the provider. A new object here on every toast
   * re-rendered everything that shows one — the whole app, twice a toast.
   */
  const value = useMemo(() => ({ push }), [push])

  const colorFor = (l: Toast['level']): string =>
    l === 'error' ? 'var(--danger)' : l === 'warn' ? 'var(--warning)' : l === 'success' ? 'var(--success)' : 'var(--info)'

  const shown = toasts.slice(-TOAST_SHOWN)
  const more = toasts.length - shown.length

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className={s.toastStack} data-toast-stack="">
        {more > 0 && (
          <div className={s.toastMore}>
            <span style={{ flex: 1 }}>{trn(more, '{n} more', '{n} more')}</span>
            <Button variant="ghost" size="xs" onClick={() => dismiss(toasts.map((t) => t.id))}>
              {tr('Dismiss all')}
            </Button>
          </div>
        )}
        {shown.map((t) => (
          <div key={t.id} className={s.toast} role="status" data-count={t.count}>
            <Dot color={colorFor(t.level)} />
            <span style={{ flex: 1 }} className="pretty">
              {t.message}
            </span>
            {t.count > 1 && <span className={s.toastCount}>×{t.count}</span>}
            <Button variant="ghost" size="xs" icon title={tr('Dismiss')} onClick={() => dismiss([t.id])}>
              ×
            </Button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* --------------------------------------------------------- misc atoms */

export const SearchIcon: React.FC<{ size?: number; color?: string }> = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} aria-hidden>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)

export const FolderIcon: React.FC<{ size?: number; color?: string }> = ({ size = 14, color = 'var(--fg-muted)' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} aria-hidden>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
)

/** A camera or capture card: Settings → Inputs, the dock's Video inputs, a Video input layer. */
export const CameraIcon: React.FC<{ size?: number; color?: string }> = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="2" y="6" width="14" height="12" rx="2" />
    <path d="M16 10l6-3v10l-6-3z" />
  </svg>
)

/** A slashed circle: a slide that is disabled. */
export const DisabledIcon: React.FC<{ size?: number; color?: string }> = ({ size = 11, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M6 6l12 12" />
  </svg>
)

/** A clock: the Go to next timer. */
export const ClockIcon: React.FC<{ size?: number; color?: string }> = ({ size = 12, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </svg>
)

/** Marks something that comes from outside this church's own library. */
export const GlobeIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 14,
  color = 'currentColor'
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18" />
  </svg>
)

/** Pulling something onto this machine, rather than sending it out. */
export const DownloadIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 14,
  color = 'currentColor'
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5M4 20h16" />
  </svg>
)

/** A padlock, shut or open. */
export const LockIcon: React.FC<{ size?: number; color?: string; open?: boolean }> = ({
  size = 12,
  color = 'currentColor',
  open = false
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d={open ? 'M8 11V7a4 4 0 0 1 7.5-2' : 'M8 11V7a4 4 0 0 1 8 0v4'} />
  </svg>
)

/** Already here. */
export const CheckIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 14,
  color = 'currentColor'
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M20 6L9 17l-5-5" />
  </svg>
)

export const ChevronIcon: React.FC<{ size?: number; color?: string; dir?: 'right' | 'down' }> = ({
  size = 12,
  color = 'var(--fg-subtle)',
  dir = 'right'
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={2.5}
    aria-hidden
    style={dir === 'down' ? { transform: 'rotate(90deg)' } : undefined}
  >
    <path d="m9 6 6 6-6 6" />
  </svg>
)

/**
 * Colour swatch + hex field pair, used across settings and the editors.
 *
 * What is typed stays as typed until it is a whole colour, and only then is
 * it applied: a half-typed "#" is not one, and writing it made the field
 * snap back to black under the cursor (and a slide lose its fill). The
 * swatch shows the nearest #rrggbb, since a native picker shows nothing else.
 */
export const ColorField: React.FC<{
  value: string
  onChange: (hex: string) => void
  title?: string
  width?: number
}> = ({ value, onChange, title, width = 110 }) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <input
        type="color"
        value={swatchHex(value)}
        title={title ?? tr('Pick a color')}
        onChange={(e) => {
          setDraft(null)
          onChange(e.target.value)
        }}
        style={{
          width: 28,
          height: 24,
          padding: 0,
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--r)',
          background: 'transparent',
          cursor: 'pointer'
        }}
      />
      <Input
        mono
        value={draft ?? value}
        title={title ?? tr('Hex color')}
        onChange={(e) => {
          const typed = e.target.value
          setDraft(typed)
          if (isColorText(typed)) onChange(typed.trim())
        }}
        onBlur={() => setDraft(null)}
        style={{ width, height: 24 }}
      />
    </span>
  )
}

/** Range input with a monospace read-out, as used throughout settings. */
export const RangeField: React.FC<{
  value: number
  min?: number
  max?: number
  step?: number
  unit?: string
  onChange: (n: number) => void
  width?: number
  title?: string
  disabled?: boolean
}> = ({ value, min = 0, max = 100, step = 1, unit = '', onChange, width = 220, title, disabled }) => (
  <>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      title={title}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ width }}
    />
    <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)', width: 44, textAlign: 'right' }}>
      {value}
      {unit}
    </span>
  </>
)
