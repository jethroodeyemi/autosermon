/**
 * Live pictures for the Stream page: each camera, or the ATEM's multiview,
 * opened by name at a size fit for a preview.
 *
 * The stream window opens the same devices for the stream itself; the system
 * hands both windows the same camera, so this costs a picture on screen, not
 * a second camera. A camera that drops out comes back here as it does there
 * (stream/feeds.ts).
 */
import { useEffect, useRef, useState } from 'react'
import { FeedKeeper, feedKey } from '@/stream/feeds'

export type FeedState = { stream: MediaStream } | { error: 'missing' | 'failed' }

/** A device the page shows: its name, and which of the devices with that name. */
export interface FeedDevice {
  label: string
  index: number
}

const PREVIEW = { width: 640, height: 360, fps: 30 }

const sameFeed = (a: FeedState | undefined, b: FeedState): boolean =>
  !!a && ('stream' in a ? 'stream' in b && a.stream === b.stream : 'error' in b && a.error === b.error)

/** The map already held when every device shows as it did: every tile is drawn from it, and redrawn when it changes. */
const keepFeeds = (was: Map<string, FeedState>, next: Map<string, FeedState>): Map<string, FeedState> =>
  was.size === next.size && [...next].every(([key, f]) => sameFeed(was.get(key), f)) ? was : next

/** Each device's picture by feedKey(label, index); none yet while it opens. */
export function useFeeds(devices: readonly FeedDevice[]): Map<string, FeedState> {
  const [feeds, setFeeds] = useState<Map<string, FeedState>>(new Map())
  const keeper = useRef<FeedKeeper | null>(null)
  useEffect(() => {
    const k = new FeedKeeper((now) => {
      const next = new Map<string, FeedState>()
      for (const [key, f] of now) {
        if (f.stream) next.set(key, { stream: f.stream })
        else if (f.status === 'missing' || f.status === 'failed') next.set(key, { error: f.status })
      }
      setFeeds((was) => keepFeeds(was, next))
    })
    keeper.current = k
    return () => {
      k.close()
      keeper.current = null
    }
  }, [])
  const wanted = [...new Map(devices.filter((d) => d.label).map((d) => [feedKey(d.label, d.index), d])).entries()].map(([key, d]) => ({
    key,
    label: d.label,
    index: d.index
  }))
  const wantedKey = JSON.stringify(wanted)
  useEffect(() => {
    keeper.current?.set(wanted, PREVIEW)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey])
  return feeds
}
