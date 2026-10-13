/**
 * Slide actions on the desk: the Add action and Actions entries of a slide's
 * right-click menu, the badges on a slide card, and the names actions are
 * described by everywhere they are listed.
 *
 * The actions themselves live on the slide and run in the main process when
 * the slide goes live (main/services/slide-actions.ts). Adding or removing one
 * is an edit to the slide like any other, through the store's updateSlides,
 * so it is saved and reaches every window the same way.
 */
import React, { useCallback, useMemo, useState } from 'react'
import type { Id, ServiceItem, Slide, SlideAction } from '@shared/types'
import {
  actionKey,
  describeSlideAction,
  newAction,
  summariseSlideActions,
  withActions,
  type ActionDraft,
  type ActionNames
} from '@shared/slide-actions'
import { useStore } from '@/store'
import { PromptDialog, cx, type MenuItemSpec } from '@/components/ui'
import { awaitMediaPick } from '@/lib/mediaPick'
import st from './slideActions.module.css'

/* ------------------------------------------------------------- names */

const SEP = '\u0000'
const ROW = '\u0001'

/** id → name for a list, as a lookup an action can be described with. */
const lookup = (pairs: Array<[Id, string]>): ((id: Id) => string | undefined) => {
  const map = new Map(pairs)
  return (id) => map.get(id)
}

/**
 * The screens' names, as a string that only changes when one does.
 *
 * The program state is replaced on every change to the screens, so selecting
 * its outputs directly would repaint every card with actions on every slide
 * change.
 */
const useOutputNames = (stageOnly = false): string =>
  useStore((s) =>
    s.program.outputs
      .filter((o) => !stageOnly || o.role === 'stage')
      .map((o) => `${o.id}${SEP}${o.name}`)
      .join(ROW)
  )

/** The pairs `useOutputNames` packed. */
const unpack = (packed: string): Array<[Id, string]> =>
  packed
    ? packed.split(ROW).map((row) => {
        const at = row.indexOf(SEP)
        return [row.slice(0, at), row.slice(at + 1)]
      })
    : []

/** The names actions are described by, from the library as the store has it. */
export function useActionNames(): ActionNames {
  const props = useStore((s) => s.props)
  const messages = useStore((s) => s.messages)
  const media = useStore((s) => s.media)
  const sessions = useStore((s) => s.schedule?.sessions)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const looks = useStore((s) => s.settings?.display.looks)
  const outputNames = useOutputNames()
  return useMemo(
    () => ({
      asset: lookup(media.map((a) => [a.id, a.name])),
      prop: lookup(props.map((p) => [p.id, p.name])),
      message: lookup(messages.map((m) => [m.id, m.name])),
      session: lookup((sessions ?? []).map((x) => [x.id, x.name])),
      stageLayout: lookup((stageLayouts ?? []).map((l) => [l.id, l.name])),
      output: lookup(unpack(outputNames)),
      look: lookup((looks ?? []).map((l) => [l.id, l.name]))
    }),
    [looks, media, messages, outputNames, props, sessions, stageLayouts]
  )
}

/* ------------------------------------------------------------ badges */

type BadgeKind = 'clear' | 'media' | 'prop' | 'message' | 'timer' | 'stage' | 'look'

const badgeOf = (a: SlideAction): BadgeKind =>
  a.kind === 'stage-layout' || a.kind === 'stage-message' ? 'stage' : a.kind

const glyph = (children: React.ReactNode): React.JSX.Element => (
  <svg
    width="11"
    height="11"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
)

const ICONS: Record<BadgeKind, React.JSX.Element> = {
  clear: glyph(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>
  ),
  media: glyph(
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5-5-9 9" />
    </>
  ),
  prop: glyph(
    <>
      <path d="M12 3l9 5-9 5-9-5 9-5z" />
      <path d="M3 13l9 5 9-5" />
    </>
  ),
  message: glyph(<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
  timer: glyph(
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2M10 2h4" />
    </>
  ),
  stage: glyph(
    <>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
  // Two screens, one behind the other: every screen switched together.
  look: glyph(
    <>
      <rect x="7" y="3" width="14" height="10" rx="2" />
      <rect x="3" y="9" width="14" height="10" rx="2" />
    </>
  )
}

/** The most icons a card shows before it says "+". */
const MAX_ICONS = 4

/**
 * A slide's actions as small icons, one per kind, with every action named in
 * the tooltip. Over a thumbnail by default; `inline` for a list row.
 */
export const SlideActionBadges: React.FC<{ actions: SlideAction[]; inline?: boolean }> = ({ actions, inline }) => {
  const names = useActionNames()
  if (actions.length === 0) return null
  const summary = summariseSlideActions(actions, names)
  const kinds = [...new Set(actions.map(badgeOf))]
  return (
    <span
      className={cx(st.badges, inline && st.badgesInline)}
      title={summary}
      aria-label={`Actions: ${summary}`}
      data-slide-actions={actions.length}
    >
      {kinds.slice(0, MAX_ICONS).map((kind) => (
        <span key={kind} className={st.icon} data-action-badge={kind}>
          {ICONS[kind]}
        </span>
      ))}
      {kinds.length > MAX_ICONS && <span className={st.more}>+</span>}
    </span>
  )
}

/* -------------------------------------------------------------- menu */

/** The ids of the slides at these places. */
const idsOf = (item: ServiceItem, targets: number[]): Id[] =>
  targets.flatMap((i) => (item.slides[i] ? [item.slides[i].id] : []))

/**
 * The slide menu's action entries, and the prompt one of them opens.
 *
 * Each entry acts on every slide it was opened for — the whole selection when
 * the right-click landed inside one — as the menu's other entries do.
 */
export function useSlideActionMenu(): {
  /** Add action ▸, Media action… and, when there are any, Actions ▸. */
  entries: (item: ServiceItem, targets: number[]) => MenuItemSpec[]
  /** Media action… from anywhere else, such as a toolbar. */
  pickMedia: (item: ServiceItem, targets: number[]) => void
  /** Mount once beside the menu. */
  dialogs: React.ReactNode
} {
  const updateSlides = useStore((s) => s.updateSlides)
  const setOverlay = useStore((s) => s.setOverlay)
  const props = useStore((s) => s.props)
  const messages = useStore((s) => s.messages)
  const sessions = useStore((s) => s.schedule?.sessions)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const looks = useStore((s) => s.settings?.display.looks)
  const stageNames = useOutputNames(true)
  const names = useActionNames()
  const [stagePrompt, setStagePrompt] = useState<{ itemId: Id; slideIds: Id[] } | null>(null)

  /**
   * Changes the slides by id rather than by place, so a picker or a prompt
   * left open while the deck is reordered still changes the slides it was
   * opened for.
   */
  const change = useCallback(
    (itemId: Id, slideIds: Id[], mutate: (slide: Slide) => Slide): void => {
      const item = useStore.getState().items.find((i) => i.id === itemId)
      if (!item) return
      const wanted = new Set(slideIds)
      const indices = item.slides.flatMap((s, i) => (wanted.has(s.id) ? [i] : []))
      if (indices.length > 0) void updateSlides(itemId, indices, mutate)
    },
    [updateSlides]
  )

  /** Adds the action to each slide that does not already do exactly that. */
  const add = useCallback(
    (itemId: Id, slideIds: Id[], draft: ActionDraft): void => {
      change(itemId, slideIds, (slide) => {
        const list = slide.actions ?? []
        const action = newAction(draft)
        if (list.some((a) => actionKey(a) === actionKey(action))) return slide
        return withActions(slide, [...list, action])
      })
    },
    [change]
  )

  const pickMedia = useCallback(
    (item: ServiceItem, targets: number[]): void => {
      const slideIds = idsOf(item, targets)
      awaitMediaPick((assetId) => add(item.id, slideIds, { kind: 'media', assetId }))
      setOverlay({ mediaModal: 'pick' })
    },
    [add, setOverlay]
  )

  const entries = useCallback(
    (item: ServiceItem, targets: number[]): MenuItemSpec[] => {
      const slideIds = idsOf(item, targets)
      const to = (draft: ActionDraft) => (): void => add(item.id, slideIds, draft)
      const showHide = (show: ActionDraft, hide: ActionDraft): MenuItemSpec[] => [
        { label: 'Show', onSelect: to(show) },
        { label: 'Hide', onSelect: to(hide) }
      ]

      const stageScreens = unpack(stageNames).map(([id, name]) => ({ id, name }))
      const stage: MenuItemSpec[] =
        (stageLayouts ?? []).length === 0
          ? [{ label: 'No stage layouts', disabled: true }]
          : stageLayouts.map((layout) =>
              stageScreens.length > 1
                ? {
                    label: layout.name,
                    items: [
                      {
                        label: 'All stage screens',
                        onSelect: to({ kind: 'stage-layout', outputId: null, layoutId: layout.id })
                      },
                      { sep: true },
                      ...stageScreens.map((o) => ({
                        label: o.name,
                        onSelect: to({ kind: 'stage-layout', outputId: o.id, layoutId: layout.id })
                      }))
                    ]
                  }
                : { label: layout.name, onSelect: to({ kind: 'stage-layout', outputId: null, layoutId: layout.id }) }
            )

      const addAction: MenuItemSpec = {
        label: 'Add action',
        items: [
          {
            label: 'Clear',
            items: [
              { label: 'All', onSelect: to({ kind: 'clear', target: 'all' }) },
              { label: 'Media', onSelect: to({ kind: 'clear', target: 'media' }) },
              { label: 'Props', onSelect: to({ kind: 'clear', target: 'props' }) },
              { label: 'Messages', onSelect: to({ kind: 'clear', target: 'messages' }) },
              { label: 'Video input', onSelect: to({ kind: 'clear', target: 'videoInput' }) },
              { label: 'Audio', onSelect: to({ kind: 'clear', target: 'audio' }) }
            ]
          },
          { label: 'Media…', onSelect: () => pickMedia(item, targets) },
          {
            label: 'Props',
            items:
              props.length === 0
                ? [{ label: 'No props', disabled: true }]
                : props.map((p) => ({
                    label: p.name,
                    items: showHide({ kind: 'prop', propId: p.id, show: true }, { kind: 'prop', propId: p.id, show: false })
                  }))
          },
          {
            label: 'Message',
            items:
              messages.length === 0
                ? [{ label: 'No messages', disabled: true }]
                : messages.map((m) => ({
                    label: m.name,
                    items: showHide(
                      { kind: 'message', messageId: m.id, show: true },
                      { kind: 'message', messageId: m.id, show: false }
                    )
                  }))
          },
          {
            label: 'Timer',
            items: [
              { label: 'Start', onSelect: to({ kind: 'timer', op: 'start' }) },
              { label: 'Pause', onSelect: to({ kind: 'timer', op: 'pause' }) },
              { label: 'Reset', onSelect: to({ kind: 'timer', op: 'reset' }) },
              { label: 'Next session', onSelect: to({ kind: 'timer', op: 'next' }) },
              ...((sessions ?? []).length > 0 ? [{ sep: true } as MenuItemSpec] : []),
              ...(sessions ?? []).map((s) => ({
                label: `Start “${s.name}”`,
                onSelect: to({ kind: 'timer', op: 'start', sessionId: s.id })
              }))
            ]
          },
          {
            label: 'Look',
            items:
              (looks ?? []).length === 0
                ? [{ label: 'No looks', disabled: true }]
                : (looks ?? []).map((l) => ({ label: l.name, onSelect: to({ kind: 'look', lookId: l.id }) }))
          },
          { label: 'Stage', items: stage },
          { label: 'Stage message…', onSelect: () => setStagePrompt({ itemId: item.id, slideIds }) },
          { label: 'Hide stage message', onSelect: to({ kind: 'stage-message', text: null }) }
        ]
      }

      /*
       * What the slides already do. Across a selection an action is listed
       * once however many of the slides have it, and Remove takes it off all
       * of them.
       */
      const existing = new Map<string, SlideAction>()
      for (const id of slideIds) {
        for (const a of item.slides.find((s) => s.id === id)?.actions ?? []) {
          if (!existing.has(actionKey(a))) existing.set(actionKey(a), a)
        }
      }
      const remove = (key: string | null) => (): void =>
        change(item.id, slideIds, (slide) =>
          slide.actions?.length
            ? withActions(slide, key === null ? [] : slide.actions.filter((a) => actionKey(a) !== key))
            : slide
        )
      const listed: MenuItemSpec[] =
        existing.size === 0
          ? []
          : [
              {
                label: 'Actions',
                items: [
                  ...[...existing].map(([key, a]) => ({
                    label: describeSlideAction(a, names),
                    items: [{ label: 'Remove', danger: true, onSelect: remove(key) }]
                  })),
                  { sep: true },
                  { label: 'Remove all', danger: true, onSelect: remove(null) }
                ]
              }
            ]

      return [addAction, { label: 'Media action…', onSelect: () => pickMedia(item, targets) }, ...listed]
    },
    [add, change, looks, messages, names, pickMedia, props, sessions, stageLayouts, stageNames]
  )

  const dialogs = (
    <PromptDialog
      open={stagePrompt !== null}
      title="Stage message"
      label="Message"
      confirmLabel="Add"
      onSubmit={(text) => {
        if (stagePrompt) add(stagePrompt.itemId, stagePrompt.slideIds, { kind: 'stage-message', text })
      }}
      onClose={() => setStagePrompt(null)}
    />
  )

  return { entries, pickMedia, dialogs }
}
