/**
 * Slide actions on the desk: the Add action and Actions entries of a slide's
 * right-click menu, the badges on a slide card, and the names actions are
 * described by everywhere they are listed. A macro's Add action is the same
 * menu (`useActionChoices`), as ProPresenter's is, and so is a timer's.
 *
 * The actions themselves live on the slide and run in the main process when
 * the slide goes live (main/services/slide-actions.ts). Adding or removing one
 * is an edit to the slide like any other, through the store's updateSlides,
 * so it is saved and reaches every window the same way.
 */
import { tr, trx } from '@shared/i18n'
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
import { AUDIO_MIXES, AUTO_LABEL, PLAYER_OPS, switcherOffers, type SwitcherOffers } from '@shared/switcher-actions'
import { PIP_POSITIONS, SUPER_LAYOUTS, SWITCHER_STYLES, type SwitcherView } from '@shared/switcher'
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

/**
 * What the switcher has that an action can name, the same object until that
 * changes: the stream state is replaced many times a second while it sends,
 * and every card with an action on it would be drawn again. Worked out once
 * for each state, however many cards ask.
 */
let offeredBy: SwitcherView | undefined
let offers: SwitcherOffers = switcherOffers(undefined)
let offersKey = JSON.stringify(offers)
const offersOf = (view: SwitcherView | undefined): SwitcherOffers => {
  if (view === offeredBy) return offers
  offeredBy = view
  const next = switcherOffers(view)
  const key = JSON.stringify(next)
  if (key !== offersKey) [offers, offersKey] = [next, key]
  return offers
}
const useSwitcherOffers = (): SwitcherOffers => useStore((s) => offersOf(s.stream?.switcher))

/** The names actions are described by, from the library as the store has it. */
export function useActionNames(): ActionNames {
  const props = useStore((s) => s.props)
  const messages = useStore((s) => s.messages)
  const media = useStore((s) => s.media)
  const sessions = useStore((s) => s.schedule?.sessions)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const looks = useStore((s) => s.settings?.display.looks)
  const macros = useStore((s) => s.macros)
  const timers = useStore((s) => s.timers)
  const videoInputs = useStore((s) => s.settings?.inputs?.video)
  const outputNames = useOutputNames()
  const switcher = useSwitcherOffers()
  return useMemo(() => {
    const atem = lookup(switcher.macros)
    return {
      asset: lookup(media.map((a) => [a.id, a.name])),
      prop: lookup(props.map((p) => [p.id, p.name])),
      message: lookup(messages.map((m) => [m.id, m.name])),
      session: lookup((sessions ?? []).map((x) => [x.id, x.name])),
      timer: lookup(timers.map((t) => [t.id, t.name])),
      stageLayout: lookup((stageLayouts ?? []).map((l) => [l.id, l.name])),
      output: lookup(unpack(outputNames)),
      look: lookup((looks ?? []).map((l) => [l.id, l.name])),
      macro: lookup(macros.map((m) => [m.id, m.name])),
      videoInput: lookup((videoInputs ?? []).map((v) => [v.id, v.name])),
      source: lookup(switcher.sources),
      channel: lookup(switcher.channels),
      atemMacro: (index: number) => atem(String(index))
    }
  }, [looks, macros, media, messages, outputNames, props, sessions, stageLayouts, switcher, timers, videoInputs])
}

/* ------------------------------------------------------------ badges */

type BadgeKind = Exclude<SlideAction['kind'], 'stage-layout' | 'stage-message'> | 'stage'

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
  ),
  macro: glyph(<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />),
  'video-input': glyph(
    <>
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M16 10l6-3v10l-6-3z" />
    </>
  ),
  audio: glyph(
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  capture: glyph(
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
    </>
  ),
  // A cut from one source to the next.
  switcher: glyph(
    <>
      <rect x="2" y="5" width="8" height="14" rx="1.5" />
      <rect x="14" y="5" width="8" height="14" rx="1.5" />
      <path d="M10 12h4" />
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
      aria-label={tr('Actions: {summary}', { summary })}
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

/** What a menu that adds actions needs beyond the actions themselves. */
export interface ActionChoiceHooks {
  /** Adds the drafted action. */
  to: (draft: ActionDraft) => () => void
  /** Media…: the media window, to pick what is put up. */
  pickMedia: () => void
  /** Stage message…: asks for the words. */
  askStageMessage: () => void
  /** Clear offers Slide: not on a slide, which would take itself down. */
  clearsSlide?: boolean
  /** The macro being added to: left out of Macro, so it cannot run itself. */
  macroId?: Id
}

/** The Switcher entry: what the Live page's own keys do, on the switcher as it is now. */
const switcherItems = (has: SwitcherOffers, to: ActionChoiceHooks['to']): MenuItemSpec[] => {
  const none = (label: string): MenuItemSpec[] => [{ label, disabled: true }]
  const numbered = (n: number, item: (i: number) => MenuItemSpec): MenuItemSpec[] => Array.from({ length: n }, (_, i) => item(i))
  const onOff = (label: string, op: 'key' | 'dsk', index: number): MenuItemSpec => ({
    label,
    items: [
      { label: tr('On'), onSelect: to({ kind: 'switcher', op, index, on: true }) },
      { label: tr('Off'), onSelect: to({ kind: 'switcher', op, index, on: false }) }
    ]
  })
  const sources = (op: 'cut' | 'preview'): MenuItemSpec[] =>
    has.sources.length === 0 ? none(tr('No sources')) : has.sources.map(([source, name]) => ({ label: name, onSelect: to({ kind: 'switcher', op, source }) }))
  return [
    { label: tr('Cut to'), items: sources('cut') },
    { label: tr('Preview'), items: sources('preview') },
    { label: AUTO_LABEL, onSelect: to({ kind: 'switcher', op: 'auto' }) },
    {
      label: tr('Transition'),
      items: SWITCHER_STYLES.filter((s) => has.styles.includes(s.id)).map((s) => ({ label: s.label, onSelect: to({ kind: 'switcher', op: 'style', style: s.id }) }))
    },
    {
      label: trx('video switcher', 'Key'),
      items:
        has.keys + has.dsks === 0
          ? none(tr('No keys'))
          : [...numbered(has.keys, (i) => onOff(tr('Key {n}', { n: i + 1 }), 'key', i)), ...numbered(has.dsks, (i) => onOff(`DSK ${i + 1}`, 'dsk', i))]
    },
    ...(has.keys > 0
      ? [
          {
            label: tr('Picture in picture'),
            items: [
              ...PIP_POSITIONS.map((p) => ({ label: p.label, onSelect: to({ kind: 'switcher', op: 'pip', position: p.id }) })),
              { sep: true } as MenuItemSpec,
              { label: tr('Off'), onSelect: to({ kind: 'switcher', op: 'pip', position: null }) }
            ]
          }
        ]
      : []),
    ...(has.layouts
      ? [{ label: tr('Super source'), items: SUPER_LAYOUTS.map((l) => ({ label: l.label, onSelect: to({ kind: 'switcher', op: 'super', layout: l.id }) })) }]
      : []),
    ...(has.players > 0
      ? [
          {
            label: tr('Media player'),
            items: numbered(has.players, (i) => ({
              label: tr('Media player {n}', { n: i + 1 }),
              items: PLAYER_OPS.map((o) => ({ label: o.label, onSelect: to({ kind: 'switcher', op: 'player', index: i, do: o.id }) }))
            }))
          }
        ]
      : []),
    ...(has.channels.length > 0
      ? [
          {
            label: tr('Audio'),
            items: has.channels.map(([channel, name]) => ({
              label: name,
              items: AUDIO_MIXES.map((m) => ({ label: m.label, onSelect: to({ kind: 'switcher', op: 'audio', channel, mix: m.id }) }))
            }))
          }
        ]
      : []),
    ...(has.atem
      ? [
          {
            label: tr('ATEM macro'),
            items: has.macros.length === 0 ? none(tr('No ATEM macros')) : has.macros.map(([index, name]) => ({ label: name, onSelect: to({ kind: 'switcher', op: 'macro', index: Number(index) }) }))
          }
        ]
      : []),
    { label: tr('Fade to black'), onSelect: to({ kind: 'switcher', op: 'black', on: true }) },
    { label: tr('Up from black'), onSelect: to({ kind: 'switcher', op: 'black', on: false }) }
  ]
}

/**
 * The Add action menu, as ProPresenter orders it: Clear, Look, Stage, Timer,
 * the schedule, Props, Message, Media, Audio, Switcher, Video input, Macro and
 * Capture. The slide menu, a macro's and a timer's build theirs with it.
 */
export function useActionChoices(): (hooks: ActionChoiceHooks) => MenuItemSpec[] {
  const props = useStore((s) => s.props)
  const messages = useStore((s) => s.messages)
  const media = useStore((s) => s.media)
  const sessions = useStore((s) => s.schedule?.sessions)
  const stageLayouts = useStore((s) => s.stageLayouts)
  const looks = useStore((s) => s.settings?.display.looks)
  const macros = useStore((s) => s.macros)
  const timers = useStore((s) => s.timers)
  const videoInputs = useStore((s) => s.settings?.inputs?.video)
  const stageNames = useOutputNames(true)
  const switcher = useSwitcherOffers()
  return useCallback(
    ({ to, pickMedia, askStageMessage, clearsSlide, macroId }: ActionChoiceHooks): MenuItemSpec[] => {
      const none = (label: string): MenuItemSpec[] => [{ label, disabled: true }]
      const showHide = (show: ActionDraft, hide: ActionDraft): MenuItemSpec[] => [
        { label: tr('Show'), onSelect: to(show) },
        { label: tr('Hide'), onSelect: to(hide) }
      ]

      const stageScreens = unpack(stageNames).map(([id, name]) => ({ id, name }))
      const stage: MenuItemSpec[] =
        (stageLayouts ?? []).length === 0
          ? none(tr('No stage layouts'))
          : stageLayouts.map((layout) =>
              stageScreens.length > 1
                ? {
                    label: layout.name,
                    items: [
                      {
                        label: tr('All stage screens'),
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

      const audio = media.filter((a) => a.kind === 'audio')
      const others = macros.filter((m) => m.id !== macroId)
      const drive = (timerId: Id): MenuItemSpec[] => [
        { label: tr('Start'), onSelect: to({ kind: 'timer', op: 'start', timerId }) },
        { label: tr('Pause'), onSelect: to({ kind: 'timer', op: 'pause', timerId }) },
        { label: tr('Reset'), onSelect: to({ kind: 'timer', op: 'reset', timerId }) }
      ]

      return [
        {
          label: tr('Clear'),
          items: [
            { label: tr('All'), onSelect: to({ kind: 'clear', target: 'all' }) },
            ...(clearsSlide ? [{ label: tr('Slide'), onSelect: to({ kind: 'clear', target: 'slide' }) }] : []),
            { label: tr('Media'), onSelect: to({ kind: 'clear', target: 'media' }) },
            { label: tr('Props'), onSelect: to({ kind: 'clear', target: 'props' }) },
            { label: tr('Messages'), onSelect: to({ kind: 'clear', target: 'messages' }) },
            { label: tr('Video input'), onSelect: to({ kind: 'clear', target: 'videoInput' }) },
            { label: tr('Audio'), onSelect: to({ kind: 'clear', target: 'audio' }) }
          ]
        },
        {
          label: tr('Look'),
          items:
            (looks ?? []).length === 0
              ? none(tr('No looks'))
              : (looks ?? []).map((l) => ({ label: l.name, onSelect: to({ kind: 'look', lookId: l.id }) }))
        },
        { label: tr('Stage'), items: stage },
        { label: tr('Stage message…'), onSelect: askStageMessage },
        { label: tr('Hide stage message'), onSelect: to({ kind: 'stage-message', text: null }) },
        {
          label: tr('Timer'),
          // One timer needs no naming.
          items: timers.length === 0 ? none(tr('No timers')) : timers.length === 1 ? drive(timers[0].id) : timers.map((t) => ({ label: t.name, items: drive(t.id) }))
        },
        {
          label: tr('Schedule'),
          items: [
            { label: tr('Next session'), onSelect: to({ kind: 'timer', op: 'next' }) },
            ...((sessions ?? []).length > 0 ? [{ sep: true } as MenuItemSpec] : []),
            ...(sessions ?? []).map((s) => ({
              label: tr('Start “{name}”', { name: s.name }),
              onSelect: to({ kind: 'timer', op: 'start', sessionId: s.id })
            }))
          ]
        },
        {
          label: tr('Props'),
          items:
            props.length === 0
              ? none(tr('No props'))
              : props.map((p) => ({
                  label: p.name,
                  items: showHide({ kind: 'prop', propId: p.id, show: true }, { kind: 'prop', propId: p.id, show: false })
                }))
        },
        {
          label: tr('Message'),
          items:
            messages.length === 0
              ? none(tr('No messages'))
              : messages.map((m) => ({
                  label: m.name,
                  items: showHide({ kind: 'message', messageId: m.id, show: true }, { kind: 'message', messageId: m.id, show: false })
                }))
        },
        { label: tr('Media…'), onSelect: pickMedia },
        {
          label: tr('Audio'),
          items: audio.length === 0 ? none(tr('No audio')) : audio.map((a) => ({ label: a.name, onSelect: to({ kind: 'audio', assetId: a.id }) }))
        },
        { label: tr('Switcher'), items: switcherItems(switcher, to) },
        {
          label: tr('Video input'),
          items:
            (videoInputs ?? []).length === 0
              ? none(tr('No video inputs'))
              : (videoInputs ?? []).map((v) => ({ label: v.name, onSelect: to({ kind: 'video-input', inputId: v.id }) }))
        },
        {
          label: tr('Macro'),
          items: others.length === 0 ? none(tr('No macros')) : others.map((m) => ({ label: m.name, dot: m.color, onSelect: to({ kind: 'macro', macroId: m.id }) }))
        },
        {
          label: tr('Capture'),
          items: [
            { label: tr('Start stream'), onSelect: to({ kind: 'capture', target: 'stream', op: 'start' }) },
            { label: tr('End stream'), onSelect: to({ kind: 'capture', target: 'stream', op: 'stop' }) },
            { sep: true },
            { label: tr('Start recording'), onSelect: to({ kind: 'capture', target: 'recording', op: 'start' }) },
            { label: tr('Stop recording'), onSelect: to({ kind: 'capture', target: 'recording', op: 'stop' }) }
          ]
        }
      ]
    },
    [looks, macros, media, messages, props, sessions, stageLayouts, stageNames, switcher, timers, videoInputs]
  )
}

/**
 * The slide menu's action entries, and the prompt one of them opens.
 *
 * Each entry acts on every slide it was opened for — the whole selection when
 * the right-click landed inside one — as the menu's other entries do.
 */
export function useSlideActionMenu(): {
  /** Add action ▸ and, when there are any, Actions ▸. */
  entries: (item: ServiceItem, targets: number[]) => MenuItemSpec[]
  /** Mount once beside the menu. */
  dialogs: React.ReactNode
} {
  const updateSlides = useStore((s) => s.updateSlides)
  const setOverlay = useStore((s) => s.setOverlay)
  const names = useActionNames()
  const choices = useActionChoices()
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
      const addAction: MenuItemSpec = {
        label: tr('Add action'),
        items: choices({
          to: (draft) => (): void => add(item.id, slideIds, draft),
          pickMedia: () => pickMedia(item, targets),
          askStageMessage: () => setStagePrompt({ itemId: item.id, slideIds })
        })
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
                label: tr('Actions'),
                items: [
                  ...[...existing].map(([key, a]) => ({
                    label: describeSlideAction(a, names),
                    items: [{ label: tr('Remove'), danger: true, onSelect: remove(key) }]
                  })),
                  { sep: true },
                  { label: tr('Remove all'), danger: true, onSelect: remove(null) }
                ]
              }
            ]

      return [addAction, ...listed]
    },
    [add, change, choices, names, pickMedia]
  )

  const dialogs = (
    <PromptDialog
      open={stagePrompt !== null}
      title={tr('Stage message')}
      label={tr('Message')}
      confirmLabel={tr('Add')}
      onSubmit={(text) => {
        if (stagePrompt) add(stagePrompt.itemId, stagePrompt.slideIds, { kind: 'stage-message', text })
      }}
      onClose={() => setStagePrompt(null)}
    />
  )

  return { entries, dialogs }
}
