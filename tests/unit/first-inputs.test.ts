/**
 * What the Live page adds to Settings → Inputs the first time it opens: the
 * cameras plugged in, up to the switcher's eight keys, and the microphone.
 */
import { describe, expect, it } from 'vitest'
import { firstInputs, freeCameras, withCamera } from '../../src/renderer/src/screens/live/firstInputs'
import { MAX_INPUTS } from '../../src/shared/switcher'

const plugged = (...labels: string[]): Array<{ id: string; label: string }> => labels.map((label, i) => ({ id: `d${i}`, label }))
const none = { video: [], audio: [] }

describe('the first inputs', () => {
  it('are the cameras plugged in, by number, and the microphone', () => {
    const found = firstInputs(none, plugged('Cam Link', 'FaceTime'), 'USB Audio')!
    expect(found.video.map((v) => [v.name, v.device, v.deviceIndex])).toEqual([
      ['Camera 1', 'Cam Link', undefined],
      ['Camera 2', 'FaceTime', undefined]
    ])
    expect(found.audio).toEqual([{ id: expect.any(String), name: 'Microphone', device: 'USB Audio' }])
    expect(new Set([...found.video, ...found.audio].map((i) => i.id)).size).toBe(3)
  })

  it('are two of the same camera, told apart', () => {
    const found = firstInputs(none, plugged('Cam Link', 'Cam Link'), null)!
    expect(found.video.map((v) => [v.device, v.deviceIndex])).toEqual([
      ['Cam Link', undefined],
      ['Cam Link', 1]
    ])
    expect(found.audio).toEqual([])
  })

  it('stop at the keys the switcher has', () => {
    const labels = Array.from({ length: MAX_INPUTS + 3 }, (_, i) => `Camera ${i}`)
    expect(firstInputs(none, plugged(...labels), null)!.video).toHaveLength(MAX_INPUTS)
  })

  it('leave a list with a camera in it, and the audio inputs there are, as they were', () => {
    const video = withCamera([], freeCameras(plugged('Cam Link'), [])[0]!)
    expect(firstInputs({ video, audio: [] }, plugged('FaceTime'), 'USB Audio')).toBeNull()
    const audio = [{ id: 'desk', name: 'Desk feed', device: 'USB Audio' }]
    expect(firstInputs({ video: [], audio }, plugged('FaceTime'), 'Built-in')!.audio).toEqual(audio)
  })

  it('are nothing, and may still come later, while no camera is plugged in', () => {
    expect(firstInputs(none, [], 'USB Audio')).toBeNull()
  })
})

describe('an empty key', () => {
  it('offers the cameras no input uses yet', () => {
    const cameras = plugged('Cam Link', 'Cam Link', 'FaceTime')
    const one = withCamera([], freeCameras(cameras, [])[0]!)
    expect(freeCameras(cameras, one).map((c) => c.label)).toEqual(['Cam Link (2)', 'FaceTime'])
    const all = freeCameras(cameras, one).reduce(withCamera, one)
    expect(all.map((v) => v.name)).toEqual(['Camera 1', 'Camera 2', 'Camera 3'])
    expect(freeCameras(cameras, all)).toEqual([])
  })
})
