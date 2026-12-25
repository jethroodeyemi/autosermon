/**
 * Wakes the encoder a little after the app opens, where the Live page is in
 * use: a recording started from any page then waits for the stream window
 * alone (formats.ts).
 */
import { useEffect } from 'react'
import { useStore } from '@/store'
import { provenFormat } from './formats'

const AFTER_MS = 8000

export const useEncoderAwake = (): void => {
  const inUse = useStore((s) => s.ready && s.settings?.features.live === true && s.settings.stream.inputsAdded)
  useEffect(() => {
    if (!inUse) return
    let idle = 0
    const t = setTimeout(() => {
      idle = requestIdleCallback(() => void provenFormat('video'), { timeout: AFTER_MS })
    }, AFTER_MS)
    return () => {
      clearTimeout(t)
      cancelIdleCallback(idle)
    }
  }, [inUse])
}
