/**
 * Cameras and sound inputs, by the name the system gives them.
 *
 * A device's id is different in every window that asks for it, and can change
 * when it is plugged into another port; its name does not. Settings keep the
 * name, and each window finds the id it knows the device by when it opens it.
 */

export class MissingDevice extends Error {
  constructor(readonly label: string) {
    super(`${label} is not plugged in.`)
  }
}

export interface DeviceChoice {
  id: string
  label: string
}

/** The cameras or sound inputs plugged in now, by name. */
export const listDevices = async (kind: 'videoinput' | 'audioinput'): Promise<DeviceChoice[]> => {
  const all = await navigator.mediaDevices.enumerateDevices()
  return all
    .filter((d) => d.kind === kind && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d) => ({ id: d.deviceId, label: d.label }))
}

const idFor = async (kind: 'videoinput' | 'audioinput', label: string): Promise<string> => {
  const found = (await listDevices(kind)).find((d) => d.label === label)
  if (!found) throw new MissingDevice(label)
  return found.id
}

/** A camera or capture card, at about the size the stream needs. */
export const openCamera = async (label: string, size: { width: number; height: number; fps: number }): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: { exact: await idFor('videoinput', label) },
      width: { ideal: size.width },
      height: { ideal: size.height },
      frameRate: { ideal: size.fps }
    }
  })

/**
 * A sound input as it comes from the desk: no echo cancelling, noise
 * suppression or gain riding, which are for voices on a call and ruin music.
 */
export const openSound = async (label: string): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      deviceId: { exact: await idFor('audioinput', label) },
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
