/**
 * The cameras and sound inputs plugged in, by the name the system gives them,
 * for the pages that choose one (Settings → Stream, Settings → Inputs).
 */
import { useCallback, useEffect, useState } from 'react'
import { listDevices, type DeviceChoice } from '@/stream/devices'

/** The devices plugged in now; asks once for access when the names are hidden, and follows plugging and unplugging. */
export function useDevices(): { cameras: DeviceChoice[]; sound: DeviceChoice[]; refresh: () => void } {
  const [cameras, setCameras] = useState<DeviceChoice[]>([])
  const [sound, setSound] = useState<DeviceChoice[]>([])
  const refresh = useCallback(() => {
    void (async () => {
      try {
        let cams = await listDevices('videoinput')
        let mics = await listDevices('audioinput')
        if (!cams.length && !mics.length) {
          // The system names devices only once the app has been allowed to use them.
          const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).catch(() => null)
          probe?.getTracks().forEach((t) => t.stop())
          cams = await listDevices('videoinput')
          mics = await listDevices('audioinput')
        }
        setCameras(cams)
        setSound(mics)
      } catch {
        setCameras([])
        setSound([])
      }
    })()
  }, [])
  useEffect(() => {
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [refresh])
  return { cameras, sound, refresh }
}

/** A device choice that keeps the one saved, even while it is unplugged. */
export const deviceOptions = (list: DeviceChoice[], current: string, none: string): Array<{ value: string; label: string }> => [
  { value: '', label: none },
  ...list.map((d) => ({ value: d.label, label: d.label })),
  ...(current && !list.some((d) => d.label === current) ? [{ value: current, label: `${current} (not plugged in)` }] : [])
]
