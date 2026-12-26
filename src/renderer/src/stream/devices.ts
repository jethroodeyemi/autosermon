/**
 * Cameras and sound inputs, by the name the system gives them.
 *
 * A device's id is different in every window that asks for it, and can change
 * when it is plugged into another port; its name does not. Settings keep the
 * name, and each window finds the id it knows the device by when it opens it.
 * Two identical cameras share a name; `index` says which of them, in the
 * order the system lists them. The second of two that is not there is not
 * plugged in: taking the first instead would show the other camera's picture
 * under its name.
 */

import { tr } from '@shared/i18n'

export class MissingDevice extends Error {
  constructor(readonly label: string) {
    super(tr('{name} is not connected.', { name: label }))
  }
}

/** Why a device would not open: unplugged, refused by the system's privacy settings, or anything else, such as another app having it. */
export type DeviceFailure = 'missing' | 'denied' | 'busy'

export const deviceFailure = (err: unknown): DeviceFailure => {
  if (err instanceof MissingDevice) return 'missing'
  const name = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : undefined
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'busy'
}

export interface DeviceChoice {
  id: string
  label: string
}

/** The cameras, or the sound inputs or outputs, plugged in now, by name. */
export const listDevices = async (kind: 'videoinput' | 'audioinput' | 'audiooutput'): Promise<DeviceChoice[]> => {
  const all = await navigator.mediaDevices.enumerateDevices()
  return all
    .filter((d) => d.kind === kind && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d) => ({ id: d.deviceId, label: d.label }))
}

/** A device as the operator reads it: the second of two identical ones is "Name (2)". */
export const deviceName = (label: string, index = 0): string => (index ? `${label} (${index + 1})` : label)

/**
 * The id this window knows a device by, from its name and which of the
 * same-named ones it is; `prefer`, the one a surface had open before, while
 * it is still listed under that name. A device in `taken` is open under
 * another of the same name: with one of two identical cameras unplugged, the
 * other is not its stand-in.
 */
export const idFor = async (
  kind: 'videoinput' | 'audioinput',
  label: string,
  index = 0,
  prefer?: string,
  taken?: ReadonlySet<string>
): Promise<string> => {
  const named = (await listDevices(kind)).filter((d) => d.label === label)
  if (prefer && !taken?.has(prefer) && named.some((d) => d.id === prefer)) return prefer
  const found = named[index]
  if (!found || taken?.has(found.id)) throw new MissingDevice(label)
  return found.id
}

/** A camera or capture card, at about the size the stream needs. */
export const openCamera = async (
  label: string,
  size: { width: number; height: number; fps: number },
  index = 0,
  prefer?: string,
  taken?: ReadonlySet<string>
): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: { exact: await idFor('videoinput', label, index, prefer, taken) },
      width: { ideal: size.width },
      height: { ideal: size.height },
      frameRate: { ideal: size.fps }
    }
  })

/**
 * A sound input as it comes from the desk: no echo cancelling, noise
 * suppression or gain riding, which are for voices on a call and ruin music.
 */
export const openSound = async (label: string, index = 0, prefer?: string): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      deviceId: { exact: await idFor('audioinput', label, index, prefer) },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 }
    }
  })

/** Releases everything a stream holds, so the camera's light goes off. */
export const closeStream = (stream: MediaStream | null | undefined): void => {
  stream?.getTracks().forEach((t) => t.stop())
}
