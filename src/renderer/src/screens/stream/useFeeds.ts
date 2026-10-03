/**
 * Live pictures for the Stream page: each camera, or the ATEM's multiview,
 * opened by name at a size fit for a preview.
 *
 * The stream window opens the same devices for the stream itself; the system
 * hands both windows the same camera, so this costs a picture on screen, not
 * a second camera.
 */
import { useEffect, useState } from 'react'
import { MissingDevice, closeStream, openCamera } from '@/stream/devices'

export type FeedState = { stream: MediaStream } | { error: 'missing' | 'failed' }

const PREVIEW = { width: 640, height: 360, fps: 30 }

export function useFeeds(labels: readonly string[]): Map<string, FeedState> {
  const [feeds, setFeeds] = useState<Map<string, FeedState>>(new Map())
  const key = JSON.stringify(labels)
  useEffect(() => {
    let cancelled = false
    const opened: MediaStream[] = []
    void (async () => {
      const next = new Map<string, FeedState>()
      for (const label of labels) {
        try {
          const stream = await openCamera(label, PREVIEW)
          if (cancelled) {
            closeStream(stream)
            return
          }
          opened.push(stream)
          next.set(label, { stream })
        } catch (err) {
          next.set(label, { error: err instanceof MissingDevice ? 'missing' : 'failed' })
        }
        if (!cancelled) setFeeds(new Map(next))
      }
    })()
    return () => {
      cancelled = true
      opened.forEach(closeStream)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return feeds
}
