/**
 * The cameras and sound inputs plugged in, by the name the system gives them,
 * for the pages that choose one (Settings → Live, Settings → Inputs).
 */
import { tr } from '@shared/i18n'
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
  ...(current && !list.some((d) => d.label === current) ? [{ value: current, label: tr('{device} (not connected)', { device: current }) }] : [])
]

/** A device as an input keeps it (Settings → Inputs): its name, and which of the devices with that name. */
export interface InputDevice {
  device: string
  deviceIndex?: number
}

export type InputDeviceOption = { value: string; label: string } & Required<InputDevice>

/** The option's value: the name alone for the first of a name, so a single device reads as before. */
export const inputDeviceValue = ({ device, deviceIndex = 0 }: InputDevice): string => (deviceIndex ? `${device}#${deviceIndex + 1}` : device)

const named = (device: string, index: number): string => (index ? `${device} (${index + 1})` : device)

/**
 * The devices an input can be set to: two identical cameras, which share a
 * name, offered apart as "Name" and "Name (2)", and the one saved kept while
 * it is unplugged. Each option carries what the input keeps for it.
 */
export const inputDeviceOptions = (list: DeviceChoice[], current: InputDevice): InputDeviceOption[] => {
  const seen = new Map<string, number>()
  const options = list.map((d): InputDeviceOption => {
    const index = seen.get(d.label) ?? 0
    seen.set(d.label, index + 1)
    return { value: inputDeviceValue({ device: d.label, deviceIndex: index }), label: named(d.label, index), device: d.label, deviceIndex: index }
  })
  const value = inputDeviceValue(current)
  if (current.device && !options.some((o) => o.value === value)) {
    const index = current.deviceIndex ?? 0
    options.push({ value, label: tr('{device} (not connected)', { device: named(current.device, index) }), device: current.device, deviceIndex: index })
  }
  return options
}

/** What an input keeps for a device chosen: the index only past the first, as settings keep it. */
export const inputDeviceOf = (option: InputDeviceOption): InputDevice => ({ device: option.device, deviceIndex: option.deviceIndex || undefined })
