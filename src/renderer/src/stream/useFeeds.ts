/** The devices a page shows, each opened once and kept while it is wanted (feeds.ts). */
import { useEffect, useRef, useState } from 'react'
import { FeedKeeper, type Feed, type WantedFeed } from './feeds'

/** `wanted`: null while it is not known yet, and nothing is opened or let go. */
export const useFeeds = (wanted: readonly WantedFeed[] | null): ReadonlyMap<string, Feed> => {
  const [feeds, setFeeds] = useState<ReadonlyMap<string, Feed>>(new Map())
  const keeper = useRef<FeedKeeper | null>(null)
  useEffect(() => {
    const k = new FeedKeeper(setFeeds)
    keeper.current = k
    return () => {
      k.close()
      keeper.current = null
    }
  }, [])
  // The same devices asked for in a new list are the same.
  const key = JSON.stringify(wanted)
  useEffect(() => {
    if (wanted) keeper.current?.set(wanted)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return feeds
}
