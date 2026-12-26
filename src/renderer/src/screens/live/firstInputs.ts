/**
 * The cameras and microphone plugged in, as inputs.
 *
 * The first time the page opens with no video inputs, what is plugged in is
 * added to Settings → Inputs, once: a switcher with nothing on its keys
 * cannot be tried. After that an input is added by hand, there or from an
 * empty key.
 */
import { tr } from '@shared/i18n'
import type { AudioInput, VideoInput } from '@shared/types'
import { makeId } from '@shared/defaults'
import { MAX_INPUTS } from '@shared/switcher'
import { inputDeviceOf, inputDeviceOptions, inputDeviceValue, type InputDeviceOption } from '@/hooks/useDevices'
import type { DeviceChoice } from '@/stream/devices'

/** The cameras plugged in that no input uses yet. */
export const freeCameras = (plugged: DeviceChoice[], video: readonly VideoInput[]): InputDeviceOption[] =>
  inputDeviceOptions(plugged, { device: '' }).filter((o) => !video.some((v) => inputDeviceValue(v) === o.value))

/** The list with a camera added after the others. */
export const withCamera = (video: readonly VideoInput[], camera: InputDeviceOption): VideoInput[] => [
  ...video,
  {
    id: makeId(),
    name: tr('Camera {n}', { n: video.length + 1 }),
    ...inputDeviceOf(camera),
    resolution: 'auto',
    frameRate: 30,
    audioInputId: null,
    mirror: false
  }
]

/** What the first opening adds; nothing while no camera is plugged in. */
export const firstInputs = (
  inputs: { video: readonly VideoInput[]; audio: readonly AudioInput[] },
  cameras: DeviceChoice[],
  microphone: string | null
): { video: VideoInput[]; audio: AudioInput[] } | null => {
  if (inputs.video.length > 0) return null
  const found = freeCameras(cameras, []).slice(0, MAX_INPUTS)
  if (found.length === 0) return null
  return {
    video: found.reduce<VideoInput[]>(withCamera, []),
    audio: inputs.audio.length > 0 || !microphone ? [...inputs.audio] : [{ id: makeId(), name: tr('Microphone'), device: microphone }]
  }
}

/** The name of the microphone the system uses unless told otherwise. */
export const defaultMicrophone = async (): Promise<string | null> => {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.label)
  const own = all.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
  const group = all.find((d) => d.deviceId === 'default')?.groupId
  return (own.find((d) => d.groupId === group) ?? own[0])?.label ?? null
}
