/**
 * A video input shown live: a camera or capture card from Settings → Inputs,
 * on the Video input layer beneath the media or in a slide's Video input
 * layer.
 *
 * Opened by the device's name (stream/devices.ts), at the input's size and
 * frame rate, and let go of when it is not shown, so the camera's light goes
 * off. Where the surface is not live — a slide's thumbnail, of which a deck
 * has hundreds — it is a placeholder with the input's name instead.
 *
 * A device unplugged, or one that drops out mid-service and comes back, is
 * opened again when the system's devices change; one that would not open for
 * another reason, such as another app having it, is tried again every few
 * seconds.
 *
 * Its picture is framed as the input says (Settings → Inputs → Framing):
 * zoomed, panned and tilted, or following the person in it. Its levels and
 * its focus, shutter and white balance are those set on the Live page.
 */
import { tr } from '@shared/i18n'
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MediaCrop, VideoInput } from '@shared/types'
import { pictureFilter, resolutionSize } from '@shared/inputs'
import { useFramedPicture } from '@/framing/useFramedPicture'
import { applyOwn } from '@/live/ownControls'
import { closeStream, deviceFailure, listDevices, openCamera, type DeviceFailure } from '@/stream/devices'
import { CameraIcon } from '@/components/ui'

/**
 * The video inputs, and whether this surface opens them: the screens, the
 * operator's previews and the editor do; thumbnails do not.
 *
 * `hole`: on the screen plugged into a switcher, the capture device carrying
 * that switcher's program. Shown there it would show the screen inside
 * itself, a picture in a picture without end; it is drawn in the screen's
 * background colour instead, which the switcher's key shows its own
 * picture through.
 */
export const VideoInputs = createContext<{
  inputs: VideoInput[]
  live: boolean
  showMissing?: boolean
  hole?: { device: string; index: number; color: string } | null
}>({ inputs: [], live: false })

const FILL: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

/** How soon a device that would not open, or stopped, is tried again; one unplugged waits to be plugged back in. */
const RETRY_MS = 3000

export const LiveInput: React.FC<{
  inputId: string | null
  fit: 'contain' | 'cover' | 'fill'
  radius?: number
  /** Zoomed and moved in its box, to frame the shot (a slide's Video input layer). */
  crop?: MediaCrop
  style?: React.CSSProperties
}> = ({ inputId, fit, radius = 0, crop, style }) => {
  const { inputs, live, showMissing, hole } = useContext(VideoInputs)
  const input = inputId ? (inputs.find((i) => i.id === inputId) ?? null) : null
  const holed = Boolean(live && hole && input && input.device === hole.device && (input.deviceIndex ?? 0) === hole.index)
  const video = useRef<HTMLVideoElement>(null)
  const [failure, setFailure] = useState<DeviceFailure | null>(null)
  // Counted up to open the device again.
  const [attempt, setAttempt] = useState(0)
  /*
   * The device this surface first opened for its input. Of two identical
   * cards, the other one stands in while this one is out, and gives it back
   * when this one is listed again; a surface on its own device stays put
   * whatever order the system lists them in.
   */
  const home = useRef<{ key: string; id: string } | null>(null)

  // A hole opens nothing.
  const device = holed ? '' : (input?.device ?? '')
  const index = input?.deviceIndex ?? 0
  const resolution = input?.resolution ?? 'auto'
  const frameRate = input?.frameRate ?? 30
  // The camera's own controls, set as it opens and as they are changed.
  const track = useRef<MediaStreamTrack | null>(null)
  const own = useRef(input?.camera)
  own.current = input?.camera
  const ownKey = JSON.stringify(input?.camera ?? null)
  useEffect(() => {
    if (track.current) void applyOwn(track.current, own.current)
  }, [ownKey])
  useFramedPicture(video, input, Boolean(live && input && !holed), fit, crop)
  /*
   * A layout effect, so a page kept hidden (App's Freeze) lets go of the
   * camera as well: React 18 cleans up a layout effect when Suspense hides
   * its tree and runs it again when it shows, and leaves passive ones be.
   */
  useLayoutEffect(() => {
    if (!live || !device) return
    const key = `${device}#${index}`
    const mine = home.current?.key === key ? home.current.id : undefined
    let stream: MediaStream | null = null
    let gone = false
    let open = false
    let timer: number | undefined
    const again = (): void => {
      if (!gone) setAttempt((n) => n + 1)
    }
    const later = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(again, RETRY_MS)
    }
    // Plugged in, or back after dropping out: until it is open, a change to the devices tries again; open on a stand-in, it goes home once home is back.
    const changed = (): void => {
      if (!open) return again()
      const now = stream?.getVideoTracks()[0]?.getSettings().deviceId
      if (!mine || now === mine) return
      void listDevices('videoinput')
        .then((list) => {
          if (!gone && list.some((d) => d.id === mine)) again()
        })
        .catch(() => undefined)
    }
    const ended = (): void => {
      open = false
      later()
    }
    navigator.mediaDevices.addEventListener('devicechange', changed)
    void openCamera(device, { ...resolutionSize(resolution), fps: frameRate }, index, mine)
      .then((opened) => {
        if (gone) {
          closeStream(opened)
          return
        }
        stream = opened
        open = true
        track.current = opened.getVideoTracks()[0] ?? null
        if (track.current) void applyOwn(track.current, own.current)
        const id = track.current?.getSettings().deviceId
        if (id && !mine) home.current = { key, id }
        opened.getVideoTracks().forEach((t) => t.addEventListener('ended', ended))
        setFailure(null)
        if (video.current) video.current.srcObject = opened
      })
      .catch((err: unknown) => {
        if (gone) return
        const why = deviceFailure(err)
        setFailure(why)
        if (why !== 'missing') later()
      })
    return () => {
      gone = true
      window.clearTimeout(timer)
      navigator.mediaDevices.removeEventListener('devicechange', changed)
      stream?.getVideoTracks().forEach((t) => t.removeEventListener('ended', ended))
      if (video.current) video.current.srcObject = null
      track.current = null
      closeStream(stream)
    }
  }, [live, device, index, resolution, frameRate, attempt])

  const box: React.CSSProperties = { ...FILL, overflow: 'hidden', borderRadius: radius, background: '#000', ...style }
  if (holed && hole) return <div style={{ ...box, background: hole.color }} data-key-hole={input?.id} />
  // On the screens, a layer with no input, or one since removed, shows nothing; the operator's previews say where it goes.
  if (!input && live && !showMissing) return null
  if (!input || !live) {
    // A thumbnail, or a layer with no input picked: where it goes, and which.
    return (
      // Its own size container, so the name is sized by the box it is in, not by the window: a thumbnail's was as large as the canvas's.
      <div style={{ ...box, display: 'grid', placeItems: 'center', background: '#111', containerType: 'size' }} data-video-input-placeholder="">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5em', color: '#a1a1aa', fontSize: 'max(10px, 4cqmin)', textAlign: 'center', padding: 4 }}>
          <CameraIcon size={14} />
          {input?.name ?? tr('Video input')}
        </span>
      </div>
    )
  }
  return (
    <div style={box} data-video-input={input.id}>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        // Its transform is the framing's (useFramedPicture): turned round first, then framed, then zoomed in its box, so a mirrored camera still moves the way the operator drags it.
        style={{ ...FILL, objectFit: fit, filter: pictureFilter(input.picture) || undefined }}
      />
      {failure && device && showMissing && (
        <div style={{ ...FILL, display: 'grid', placeContent: 'center', gap: 2, padding: 6, textAlign: 'center', color: '#a1a1aa', fontSize: 12 }} data-video-input-failure={failure}>
          <span>{failure === 'missing' ? tr('{name} is not connected', { name: input.name }) : tr('Could not open {name}', { name: input.name })}</span>
          {failure !== 'missing' && <span style={{ fontSize: 11, color: '#71717a' }}>{failure === 'denied' ? tr('Allow the camera in Settings → Inputs') : tr('Close other apps using it')}</span>}
        </div>
      )}
    </div>
  )
}
