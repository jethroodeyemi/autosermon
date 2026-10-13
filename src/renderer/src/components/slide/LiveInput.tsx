/**
 * A video input shown live: a camera or capture card from Settings → Inputs,
 * on the Video input layer beneath the media or in a slide's Video input
 * layer.
 *
 * Opened by the device's name (stream/devices.ts), at the input's size and
 * frame rate, and let go of when it is not shown, so the camera's light goes
 * off. Where the surface is not live — a slide's thumbnail, of which a deck
 * has hundreds — it is a placeholder with the input's name instead.
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { VideoInput } from '@shared/types'
import { resolutionSize } from '@shared/inputs'
import { closeStream, openCamera } from '@/stream/devices'
import { CameraIcon } from '@/components/ui'

/**
 * The video inputs, and whether this surface opens them: the screens, the
 * operator's previews and the editor do; thumbnails do not.
 */
export const VideoInputs = createContext<{ inputs: VideoInput[]; live: boolean; showMissing?: boolean }>({ inputs: [], live: false })

const FILL: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

export const LiveInput: React.FC<{
  inputId: string | null
  fit: 'contain' | 'cover' | 'fill'
  radius?: number
  style?: React.CSSProperties
}> = ({ inputId, fit, radius = 0, style }) => {
  const { inputs, live, showMissing } = useContext(VideoInputs)
  const input = inputId ? (inputs.find((i) => i.id === inputId) ?? null) : null
  const video = useRef<HTMLVideoElement>(null)
  const [missing, setMissing] = useState(false)

  const device = input?.device ?? ''
  const resolution = input?.resolution ?? 'auto'
  const frameRate = input?.frameRate ?? 30
  useEffect(() => {
    if (!live || !device) return
    let stream: MediaStream | null = null
    let gone = false
    setMissing(false)
    void openCamera(device, { ...resolutionSize(resolution), fps: frameRate })
      .then((opened) => {
        if (gone) {
          closeStream(opened)
          return
        }
        stream = opened
        if (video.current) video.current.srcObject = opened
      })
      .catch(() => {
        if (!gone) setMissing(true)
      })
    return () => {
      gone = true
      if (video.current) video.current.srcObject = null
      closeStream(stream)
    }
  }, [live, device, resolution, frameRate])

  const box: React.CSSProperties = { ...FILL, overflow: 'hidden', borderRadius: radius, background: '#000', ...style }
  if (!input || !live) {
    // A thumbnail, or a layer with no input picked: where it goes, and which.
    return (
      <div style={{ ...box, display: 'grid', placeItems: 'center', background: '#111' }} data-video-input-placeholder="">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5em', color: '#a1a1aa', fontSize: 'max(10px, 4cqmin)', textAlign: 'center', padding: 4 }}>
          <CameraIcon size={14} />
          {input?.name ?? 'Video input'}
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
        style={{ ...FILL, objectFit: fit, transform: input.mirror ? 'scaleX(-1)' : undefined }}
      />
      {missing && showMissing && (
        <div style={{ ...FILL, display: 'grid', placeItems: 'center', color: '#a1a1aa', fontSize: 12 }}>{input.name} is not connected</div>
      )}
    </div>
  )
}
