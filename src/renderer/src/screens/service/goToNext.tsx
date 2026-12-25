/**
 * The Go to next timer on the desk: slides that go on by themselves, set as
 * in ProPresenter. The toolbar's menu gives every slide of the open item one
 * time and says whether the last goes on to the first; a slide's right-click
 * menu gives it one of its own; each card says how long its slide stays, and
 * counts down on the one that is up.
 *
 * The times are kept on the item and its slides (shared/go-to-next.ts), and
 * the main process moves the slides on (main/services/go-to-next.ts).
 */
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Id, ServiceItem } from '@shared/types'
import {
  GO_TO_NEXT_PRESETS,
  goToNextLabel,
  goToNextOf,
  goToNextSeconds,
  goesOn,
  withGoToNext,
  withGoToNextLoop,
  withSlideGoToNext
} from '@shared/go-to-next'
import { useStore } from '@/store'
import { ClockIcon, PromptDialog, cx, type MenuItemSpec } from '@/components/ui'
import { LoopIcon } from './transportIcons'
import s from './service.module.css'

/** The time some of an item's slides share: null for none, undefined when they differ. */
const sharedTime = (item: ServiceItem, targets: readonly number[]): number | null | undefined => {
  const times = new Set(targets.flatMap((i) => (item.slides[i] ? [goToNextOf(item, item.slides[i]!)] : [])))
  return times.size === 1 ? [...times][0] : undefined
}

/** None, the times, and Custom…, with the one in use ticked. */
const timeItems = (now: number | null | undefined, set: (seconds: number | null) => void, custom: () => void): MenuItemSpec[] => {
  const own = typeof now === 'number' && !GO_TO_NEXT_PRESETS.includes(now)
  return [
    { label: tr('None'), checked: now === null, onSelect: () => set(null) },
    ...GO_TO_NEXT_PRESETS.map((seconds) => ({ label: trn(seconds, '{n} second', '{n} seconds'), checked: now === seconds, onSelect: () => set(seconds) })),
    { label: tr('Custom…'), checked: own, right: own ? goToNextLabel(now) : undefined, onSelect: custom }
  ]
}

/** What Custom… is asking about: every slide of an item, or some of them by id. */
interface Asking {
  itemId: Id
  slideIds: Id[] | null
  now: string
}

export function useGoToNextMenu(): {
  /** The toolbar's menu: every slide of an item. */
  itemEntries: (item: ServiceItem) => MenuItemSpec[]
  /** The Go to next timer entry of a slide's menu. */
  slideEntry: (item: ServiceItem, targets: number[]) => MenuItemSpec
  /** Mount once beside the menu. */
  dialogs: React.ReactNode
} {
  const updateItem = useStore((st) => st.updateItem)
  const [asking, setAsking] = useState<Asking | null>(null)

  /** By id rather than by place, so a time typed while the deck is reordered is still for the slides it was asked about. */
  const set = useCallback(
    (itemId: Id, slideIds: Id[] | null, seconds: number | null): void => {
      void updateItem(itemId, (item) => {
        if (!slideIds) return withGoToNext(item, seconds)
        const wanted = new Set(slideIds)
        return withSlideGoToNext(
          item,
          item.slides.flatMap((slide, i) => (wanted.has(slide.id) ? [i] : [])),
          seconds
        )
      })
    },
    [updateItem]
  )

  const itemEntries = useCallback(
    (item: ServiceItem): MenuItemSpec[] => {
      const now = sharedTime(item, item.slides.map((_, i) => i))
      const loop = item.goToNext?.loop === true
      return [
        ...timeItems(
          now,
          (seconds) => set(item.id, null, seconds),
          () => setAsking({ itemId: item.id, slideIds: null, now: typeof now === 'number' ? String(now) : '' })
        ),
        { sep: true },
        {
          label: tr('Loop to first slide'),
          checked: loop && goesOn(item),
          disabled: !goesOn(item),
          onSelect: () => void updateItem(item.id, (it) => withGoToNextLoop(it, !loop))
        }
      ]
    },
    [set, updateItem]
  )

  const slideEntry = useCallback(
    (item: ServiceItem, targets: number[]): MenuItemSpec => {
      const slideIds = targets.flatMap((i) => (item.slides[i] ? [item.slides[i]!.id] : []))
      const now = sharedTime(item, targets)
      return {
        label: tr('Go to next timer'),
        items: timeItems(
          now,
          (seconds) => set(item.id, slideIds, seconds),
          () => setAsking({ itemId: item.id, slideIds, now: typeof now === 'number' ? String(now) : '' })
        )
      }
    },
    [set]
  )

  const dialogs = (
    <PromptDialog
      open={asking !== null}
      title={tr('Go to next timer')}
      label={tr('Seconds')}
      defaultValue={asking?.now ?? ''}
      accepts={(value) => goToNextSeconds(value) !== null}
      onSubmit={(value) => {
        const seconds = goToNextSeconds(value)
        if (asking && seconds !== null) set(asking.itemId, asking.slideIds, seconds)
      }}
      onClose={() => setAsking(null)}
    />
  )

  return useMemo(() => ({ itemEntries, slideEntry, dialogs }), [itemEntries, slideEntry, asking]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The time the toolbar's button says, when every slide of the item has the same one. */
export const goToNextTime = (item: ServiceItem | null | undefined): string | null => {
  const now = item && item.slides.length > 0 ? sharedTime(item, item.slides.map((_, i) => i)) : null
  return typeof now === 'number' ? goToNextLabel(now) : null
}

/** The seconds left before the slide that is up goes on, or null while it stays. */
const useLeft = (up: boolean): number | null => {
  const at = useStore((st) => (up ? st.program.nextAt : undefined))
  const [, tick] = useState(0)
  useEffect(() => {
    if (at === undefined) return
    const timer = window.setInterval(() => tick((n) => n + 1), 250)
    return () => window.clearInterval(timer)
  }, [at])
  return at === undefined ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000))
}

export interface SlideTimeProps {
  seconds: number
  /** It goes on to the first slide: the last of a presentation that loops. */
  loops: boolean
  /** It is the slide that is up: counted down. */
  up: boolean
}

/** On a card or a list row: how long its slide stays up before it goes on. */
export const SlideTime: React.FC<SlideTimeProps> = ({ seconds, loops, up }) => {
  const left = useLeft(up)
  return (
    <span
      className={cx(s.slideTime, left !== null && s.slideTimeOn)}
      title={
        loops
          ? tr('Goes to the first slide after {time}', { time: goToNextLabel(seconds) })
          : tr('Goes to the next slide after {time}', { time: goToNextLabel(seconds) })
      }
      data-go-to-next={seconds}
      data-go-to-next-loops={loops || undefined}
    >
      {loops ? <LoopIcon size={11} /> : <ClockIcon size={11} />}
      {goToNextLabel(left ?? seconds)}
    </span>
  )
}
