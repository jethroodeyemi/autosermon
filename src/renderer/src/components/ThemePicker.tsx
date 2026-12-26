/**
 * Picking a theme, as ProPresenter's theme menus have it: the categories
 * first, then the themes in each (shared/theme-categories.ts).
 *
 * A church with a few dozen themes could only find one in a long flat list.
 * Every place that lists themes builds its menu here: the header's Themes
 * menu, the Looks table, the defaults in Settings, the presentation's Theme
 * menus, the theme editor's Then move to. `ThemeSelect` is the button that
 * opens it where a dropdown stood; `BoxSelect` picks one of a theme's text
 * boxes, each shown on a picture of the theme, for a look's Verse and
 * Reference (ProPresenter's Bible mapping).
 */
import { shownName } from '@/lib/shownName'
import { tr } from '@shared/i18n'
import React, { useMemo } from 'react'
import type { Id, Slide, Theme, ThemeCategory, ThemeTextSlot } from '@shared/types'
import { themesByCategory } from '@shared/theme-categories'
import { MAIN_SLOT_ID, themeSlots } from '@shared/text-slots'
import { themeSampleSlide } from '@shared/theming'
import { CANVAS } from '@shared/defaults'
import { rectOnScreen, sizeOf } from '@shared/sizes'
import { useStore } from '@/store'
import { cx, useMenu, type MenuItemSpec } from '@/components/ui'
import ui from '@/components/ui/ui.module.css'
import { SlideView } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'

export interface ThemeMenuOptions {
  themes: readonly Theme[]
  categories: readonly ThemeCategory[]
  /** The theme chosen now: it and its category are ticked. */
  current?: Id | null
  onPick: (theme: Theme) => void
  /** An entry above the categories for no theme: "As designed", "None", "Default". */
  none?: { label: string; onPick: () => void } | null
  /** Themes hidden from menus (Show in menus off) are left out, but for the one chosen now. */
  activeOnly?: boolean
  /** Themes not to offer here: a theme's own Then move to cannot name itself. */
  exclude?: (theme: Theme) => boolean
  /** More for a theme's entry: a badge on the right, a reason it cannot be chosen. */
  decorate?: (theme: Theme) => Partial<MenuItemSpec>
}

/**
 * The categories, each a submenu of its themes; one with nothing to offer
 * here is left out. The categories are the church's, in its order: System,
 * My themes, Scripture, AI notes, then its own.
 */
export const themeMenuItems = (o: ThemeMenuOptions): MenuItemSpec[] => {
  const offered = o.themes.filter((t) => (o.activeOnly === false || t.active !== false || t.id === o.current) && !o.exclude?.(t))
  const groups = themesByCategory(offered, o.categories).filter((g) => g.themes.length > 0)
  // A menu that chooses ticks what is chosen; one that only opens a theme (the header's) ticks nothing.
  const ticks = o.current !== undefined
  const items: MenuItemSpec[] = []
  if (o.none) items.push({ label: o.none.label, checked: !o.current, onSelect: o.none.onPick })
  if (o.none && groups.length > 0) items.push({ sep: true })
  for (const group of groups) {
    items.push({
      label: group.category.name,
      checked: group.themes.some((t) => t.id === o.current) || undefined,
      items: group.themes.map((t) => ({
        label: t.name,
        checked: ticks ? t.id === o.current : undefined,
        onSelect: () => o.onPick(t),
        ...o.decorate?.(t)
      }))
    })
  }
  if (groups.length === 0) items.push({ label: tr('No themes'), disabled: true })
  return items
}

type ButtonAttrs = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'children'>

/**
 * A theme, chosen from the categories: a button that reads as the dropdown it
 * replaces, showing the theme chosen. `none` names the choice of no theme,
 * and is offered only when given.
 */
export const ThemeSelect: React.FC<
  ButtonAttrs & {
    value: Id | null
    onChange: (id: Id | null) => void
    none?: string
    /** The themes to choose from; the library's when left out. */
    themes?: readonly Theme[]
    exclude?: (theme: Theme) => boolean
    /** Every theme, those hidden from menus too (a default that must stay reachable). */
    all?: boolean
    size?: 'sm' | 'md'
  }
> = ({ value, onChange, none, themes, exclude, all, size = 'sm', className, style, ...rest }) => {
  const library = useStore((s) => s.themes)
  const categories = useStore((s) => s.themeCategories)
  const list = themes ?? library
  const { menu, openUnder } = useMenu()
  const chosen = value ? list.find((t) => t.id === value) : undefined
  const label = chosen?.name ?? none ?? tr('None')
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        {...rest}
        data-value={value ?? ''}
        className={cx(ui.select, size === 'md' && ui.selectMd, className)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textAlign: 'left', minWidth: 0, ...style }}
        onClick={(e) =>
          openUnder(
            e,
            themeMenuItems({
              themes: list,
              categories,
              current: value,
              activeOnly: !all,
              exclude,
              none: none !== undefined ? { label: none, onPick: () => onChange(null) } : null,
              onPick: (t) => onChange(t.id)
            }),
            Math.max(200, (e.currentTarget as HTMLElement).getBoundingClientRect().width)
          )
        }
      >
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span aria-hidden style={{ flex: 'none', opacity: 0.6, fontSize: 9 }}>
          ▾
        </span>
      </button>
      {menu}
    </>
  )
}

/* ------------------------------------------------------------- boxes */

/** Where a theme's box sits on its sample slide: its own place, else where a slide's words are. */
const boxRect = (sample: Slide, slot: ThemeTextSlot): { x: number; y: number; w: number; h: number } | null => {
  const id = slot.id === MAIN_SLOT_ID ? null : `sample:${slot.id}`
  const layer = sample.layers.find((l) => l.kind === 'text' && (id ? l.id === id : !l.id.startsWith('sample:')))
  return layer ? layer.rect : null
}

/** The theme with one of its boxes picked out: what a look's Verse and Reference menus show for each box. */
export const BoxThumb: React.FC<{ theme: Theme; slot: ThemeTextSlot; width?: number; sample?: Slide }> = ({
  theme,
  slot,
  width = 72,
  sample
}) => {
  const resolveAsset = useAssetResolver()
  const slide = useMemo(() => sample ?? themeSampleSlide(theme), [sample, theme])
  const box = boxRect(slide, slot)
  const rect = box && rectOnScreen(box, sizeOf(slide), CANVAS)
  const k = width / CANVAS.width
  return (
    <span style={{ position: 'relative', display: 'inline-block', width, height: Math.round(width * (CANVAS.height / CANVAS.width)), flex: 'none', lineHeight: 0, borderRadius: 3, overflow: 'hidden', outline: '1px solid var(--border)' }}>
      <SlideView slide={slide} frame={CANVAS} width={width} still transparency resolveAsset={resolveAsset} />
      {rect && (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            left: rect.x * k,
            top: rect.y * k,
            width: Math.max(4, rect.w * k),
            height: Math.max(3, rect.h * k),
            border: '2px solid var(--info)',
            borderRadius: 2,
            boxShadow: '0 0 0 1px rgba(0,0,0,.6)'
          }}
        />
      )}
    </span>
  )
}

/**
 * One of a theme's text boxes, or none: a look's Verse, Reference, Note and
 * Label. The button shows the box in effect; the menu each box on a picture
 * of the theme, as ProPresenter's mapping does.
 */
export const BoxSelect: React.FC<
  ButtonAttrs & {
    theme: Theme
    /** The box in effect now, or null for none. */
    shown: ThemeTextSlot | null
    /** Offer None (Reference, Label). */
    allowNone?: boolean
    /** A box not to offer: a note's label cannot go in the note's own box. */
    omit?: Id
    onChange: (slotId: Id | null) => void
  }
> = ({ theme, shown, allowNone, omit, onChange, className, style, ...rest }) => {
  const { menu, openUnder } = useMenu()
  const sample = useMemo(() => themeSampleSlide(theme), [theme])
  const slots = themeSlots(theme).filter((slot) => slot.id !== omit)
  const label = shown ? shownName(shown.name) : tr('None')
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        {...rest}
        data-value={shown ? shown.id : ''}
        className={cx(ui.select, className)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textAlign: 'left', minWidth: 0, ...style }}
        onClick={(e) =>
          openUnder(
            e,
            [
              ...(allowNone ? [{ label: tr('None'), checked: shown === null, onSelect: () => onChange(null) }] : []),
              ...slots.map(
                (slot): MenuItemSpec => ({
                  label: (
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, lineHeight: 1.2 }} data-box={slot.id}>
                      <BoxThumb theme={theme} slot={slot} sample={sample} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownName(slot.name)}</span>
                    </span>
                  ),
                  title: shownName(slot.name),
                  tall: true,
                  checked: shown?.id === slot.id,
                  onSelect: () => onChange(slot.id)
                })
              )
            ],
            240
          )
        }
      >
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span aria-hidden style={{ flex: 'none', opacity: 0.6, fontSize: 9 }}>
          ▾
        </span>
      </button>
      {menu}
    </>
  )
}
