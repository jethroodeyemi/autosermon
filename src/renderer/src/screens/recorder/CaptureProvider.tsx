/**
 * The camera and microphone, owned above the screen that shows them.
 *
 * Capture used to be created inside RecorderScreen, which meant it only
 * existed while that tab was open. The Shift+R hotkey works from anywhere, so
 * pressing it from Service or Bible started the main process writing a file
 * with no MediaRecorder attached to feed it: the take finished, the file was
 * closed at zero bytes, and the sermon was gone. An operator recording a
 * service is rarely sitting on the Recorder tab.
 *
 * So the two captures live here, mounted for the life of the window, and the
 * Recorder screen consumes them instead of creating them.
 */
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useStore } from '@/store'
import { useToast } from '@/components/ui'
import { useMediaCapture, type CaptureNotice, type MediaCapture } from './useMediaCapture'

interface Captures {
  video: MediaCapture
  audio: MediaCapture
  /** Whether the Recorder screen is holding the camera open for its preview. */
  cameraOn: boolean
  setCameraOn: (on: boolean) => void
}

const CaptureContext = createContext<Captures | null>(null)

export const CaptureProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const settings = useStore((st) => st.settings)
  const recorder = useStore((st) => st.recorder)
  const screen = useStore((st) => st.screen)
  const { push } = useToast()

  /** The Recorder screen's own camera release button. */
  const [cameraOn, setCameraOn] = useState(true)

  const notice = useCallback<CaptureNotice>((level, message) => push(level, message), [push])

  const cfg = settings?.recorder
  // The Recorder screen is showing, not "switched off" in Settings → Features.
  const onRecorder = screen === 'recorder' && settings?.features?.recorder !== false
  /*
   * The camera opens for the Recorder screen's preview, and for any take
   * wherever it was started from. It is not held open the rest of the time:
   * that would light the recording lamp on the webcam for the whole service.
   * The microphone follows the same rule, or the system would show it in use
   * all service long; a take started elsewhere opens it as it starts.
   */
  const wantVideo = (onRecorder && cameraOn) || recorder.video.state !== 'idle'
  const wantAudio = (onRecorder && (cfg?.audioOnlyEnabled ?? false)) || recorder.audio.state !== 'idle'

  const video = useMediaCapture({
    kind: 'video',
    active: wantVideo,
    videoDeviceId: cfg?.cameraId ?? 'default',
    audioDeviceId: cfg?.videoAudioId ?? 'default',
    videoBitrate: cfg?.videoBitrate,
    desired: recorder.video.state,
    onNotice: notice
  })

  const audio = useMediaCapture({
    kind: 'audio',
    active: wantAudio,
    audioDeviceId: cfg?.audioId ?? 'default',
    desired: recorder.audio.state,
    onNotice: notice
  })

  const value = useMemo(() => ({ video, audio, cameraOn, setCameraOn }), [video, audio, cameraOn])
  return <CaptureContext.Provider value={value}>{children}</CaptureContext.Provider>
}

/** The shared captures. Throws if used outside the provider, which is a bug. */
export function useCaptures(): Captures {
  const found = useContext(CaptureContext)
  if (!found) throw new Error('useCaptures must be used inside CaptureProvider')
  return found
}
