/**
 * Recorder screen — camera and microphone capture side by side.
 *
 * The transport talks to the main process (`recorder:*`) while the encoder
 * itself lives in the renderer, in useMediaCapture: the browser owns the
 * devices, the main process owns the file. Meters are painted straight from an
 * AnalyserNode inside a rAF loop rather than through React state, so a booth
 * machine is not re-rendering the screen sixty times a second.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import { Button, Modal, Select, Spinner, cx, useMenu, useToast } from '@/components/ui'
import { bytes, hms } from '@/lib/format'
import {
  useMediaCapture,
  useMediaDevices,
  type CaptureError,
  type CaptureNotice,
  type MediaDeviceOption
} from './useMediaCapture'
import { useCaptures } from './CaptureProvider'
import { diskShown, type DiskSpace } from './disk'
import css from './recorder.module.css'

const METER_BARS = 18
const WAVE_BARS = 40

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/* ----------------------------------------------------------- meters */

const LevelMeter: React.FC<{ getLevel: () => number; active: boolean }> = ({ getLevel, active }) => {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = ref.current
    if (!host) return
    const bars = Array.from(host.children) as HTMLElement[]
    if (!active) {
      bars.forEach((b) => {
        b.style.opacity = '0.15'
      })
      return
    }
    let raf = 0
    const paint = (): void => {
      const lit = Math.round(getLevel() * METER_BARS)
      for (let i = 0; i < bars.length; i += 1) bars[i].style.opacity = i < lit ? '1' : '0.15'
      raf = window.requestAnimationFrame(paint)
    }
    raf = window.requestAnimationFrame(paint)
    return () => window.cancelAnimationFrame(raf)
  }, [getLevel, active])

  return (
    <div
      ref={ref}
      className={css.meter}
      title={active ? 'Input level' : 'No audio input'}
      aria-hidden="true"
    >
      {Array.from({ length: METER_BARS }, (_, i) => (
        <span
          key={i}
          className={css.meterBar}
          style={{ background: i > 14 ? 'var(--danger)' : i > 11 ? 'var(--warning)' : 'var(--success)' }}
        />
      ))}
    </div>
  )
}

const Waveform: React.FC<{ getBars: (n: number) => number[]; active: boolean }> = ({ getBars, active }) => {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = ref.current
    if (!host) return
    const bars = Array.from(host.children) as HTMLElement[]
    if (!active) {
      bars.forEach((b) => {
        b.style.height = '8%'
      })
      return
    }
    let raf = 0
    const paint = (): void => {
      const values = getBars(WAVE_BARS)
      for (let i = 0; i < bars.length; i += 1) bars[i].style.height = `${8 + values[i] * 92}%`
      raf = window.requestAnimationFrame(paint)
    }
    raf = window.requestAnimationFrame(paint)
    return () => window.cancelAnimationFrame(raf)
  }, [getBars, active])

  return (
    <div ref={ref} className={css.wave} title={active ? 'Live input' : 'No signal'} aria-hidden="true">
      {Array.from({ length: WAVE_BARS }, (_, i) => (
        <span key={i} className={css.waveBar} style={{ opacity: 0.35 + (i / WAVE_BARS) * 0.65 }} />
      ))}
    </div>
  )
}

/* ------------------------------------------------------ state panel */

const PermissionPanel: React.FC<{
  kind: 'camera' | 'microphone'
  title: string
  detail?: string
  onRetry: () => void
  onExplain?: () => void
  retryLabel: string
}> = ({ kind, title, detail, onRetry, onExplain, retryLabel }) => (
  <>
    <div className={css.glyphBox} aria-hidden="true">
      <div className={kind === 'camera' ? css.glyphCam : css.glyphMic} />
    </div>
    <div>
      <div className={css.panelTitle}>{title}</div>
      {detail && <div className={css.panelDesc}>{detail}</div>}
    </div>
    <div className={css.panelActions}>
      <button type="button" className={css.primaryBtn} onClick={onRetry}>
        {retryLabel}
      </button>
      {onExplain && (
        <button type="button" className={css.smallBtnMuted} onClick={onExplain}>
          Troubleshoot…
        </button>
      )}
    </div>
  </>
)

/* ---------------------------------------------------------- clocks */

/** Ticks locally so the take clock keeps moving between status pushes. */
function useTakeClock(recording: boolean, paused: boolean, reported: number): number {
  const [local, setLocal] = useState(0)
  const was = useRef(recording)

  useEffect(() => {
    if (recording && !was.current) setLocal(0)
    was.current = recording
  }, [recording])

  useEffect(() => {
    if (!recording || paused) return
    const id = window.setInterval(() => setLocal((n) => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [recording, paused])

  return recording ? Math.max(local, reported) : reported
}

/* ------------------------------------------------------------ screen */

export const RecorderScreen: React.FC = () => {
  const recorder = useStore((s) => s.recorder)
  const settings = useStore((s) => s.settings)
  const patchSettings = useStore((s) => s.patchSettings)
  const savePanelSizes = useStore((s) => s.savePanelSizes)
  const setSettingsPage = useStore((s) => s.setSettingsPage)

  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const api = window.autosermon

  const rec = settings?.recorder
  const cameraId = rec?.cameraId ?? 'default'
  const videoAudioId = rec?.videoAudioId ?? 'default'
  const audioId = rec?.audioId ?? 'default'
  const audioEnabled = rec?.audioOnlyEnabled ?? false
  const videoBitrate = rec?.videoBitrate ?? 6_000_000

  const [helpFor, setHelpFor] = useState<null | { kind: 'camera' | 'microphone'; error: CaptureError | null }>(null)
  const [disk, setDisk] = useState<DiskSpace | null>(null)

  const { cameras, microphones, error: deviceError, refresh } = useMediaDevices()

  const notice = useCallback<CaptureNotice>((level, message) => push(level, message), [push])

  /*
   * Consumed, not created. Capture lives in CaptureProvider above the screens,
   * so Shift+R records from anywhere instead of writing an empty file.
   */
  const { video, audio, cameraOn, setCameraOn } = useCaptures()

  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.muted = true
    if (el.srcObject !== video.stream) el.srcObject = video.stream
    return () => {
      el.srcObject = null
    }
  }, [video.stream])

  /* ----------------------------------------------------------- disk */

  /*
   * Asked of the recorder, which measures the folder set in Settings →
   * Recorder, and asked again when that folder changes (another disk) and when
   * a take ends. Only the latest answer is kept.
   */
  const diskAsk = useRef(0)
  const refreshDisk = useCallback(async (): Promise<void> => {
    const n = ++diskAsk.current
    try {
      const status = await api['recorder:status']()
      // Why a take ended is given once, to whoever asks first: said here rather than lost.
      if (status.notice) push('warn', status.notice)
      if (n === diskAsk.current) setDisk({ free: status.diskFree, total: status.diskTotal })
    } catch {
      if (n === diskAsk.current) setDisk(null)
    }
  }, [api, push])

  const outputFolder = rec?.outputFolder
  const takeRunning = recorder.video.state !== 'idle' || recorder.audio.state !== 'idle'
  useEffect(() => {
    void refreshDisk()
    const id = window.setInterval(() => void refreshDisk(), 30_000)
    return () => window.clearInterval(id)
  }, [refreshDisk, outputFolder, takeRunning])

  const shown = diskShown(recorder, disk)
  const total = shown?.total ?? 0
  const free = shown?.free ?? 0
  const usedPct = total > 0 ? Math.min(100, Math.max(0, ((total - free) / total) * 100)) : 0
  const freeRatio = total > 0 ? free / total : 1
  const diskText = total > 0 ? `${bytes(free)} free of ${bytes(total)}` : 'Storage unavailable'

  /* -------------------------------------------------------- panels */

  const panelIds = useMemo(() => ['video', 'audio'], [])
  const { initialSizes, onSizes } = useLocalPanelSizes('recorder', settings?.panels, savePanelSizes, panelIds)

  /* ------------------------------------------------------- actions */

  const setRecorderSetting = async (patch: Partial<NonNullable<typeof rec>>): Promise<void> => {
    try {
      await patchSettings({ recorder: patch })
    } catch (err) {
      push('error', `Could not save the setting. ${errText(err)}`)
    }
  }

  const requestPermission = async (what: 'camera' | 'microphone'): Promise<void> => {
    try {
      const state = await api['system:requestPermission'](what)
      const granted = what === 'camera' ? state.camera : state.microphone
      if (granted === 'granted') {
        push('success', `${what === 'camera' ? 'Camera' : 'Microphone'} access granted.`)
        setHelpFor(null)
        await (what === 'camera' ? video.retry() : audio.retry())
        await refresh()
      } else {
        push('warn', `${what === 'camera' ? 'Camera' : 'Microphone'} access was not granted. Allow it in system settings.`)
      }
    } catch (err) {
      push('error', `The permission request failed. ${errText(err)}`)
    }
  }

  const openFolder = (): void => {
    void api['recorder:openFolder']().catch((err: unknown) =>
      push('error', `The recordings folder could not be opened. ${errText(err)}`)
    )
  }

  const screenMenu = (e: React.MouseEvent): void =>
    openAt(e, [
      {
        label: 'Open recordings folder',
        onSelect: () => openFolder()
      },
      { label: 'Recorder settings…', onSelect: () => setSettingsPage('recorder') },
      { sep: true },
      {
        label: 'Refresh devices',
        onSelect: () => {
          void refresh().then((ok) =>
            ok ? push('success', 'Device list refreshed.') : push('error', 'Could not read the device list.')
          )
          void refreshDisk()
        }
      }
    ])

  const videoElapsed = useTakeClock(video.recording, video.paused, recorder.video.elapsed)
  const audioElapsed = useTakeClock(audio.recording, audio.paused, recorder.audio.elapsed)

  const videoStatus = video.recording
    ? video.paused
      ? 'PAUSED'
      : 'RECORDING'
    : video.status === 'live'
      ? 'READY'
      : video.status === 'starting'
        ? 'OPENING'
        : video.status === 'error'
          ? 'OFFLINE'
          : 'CAMERA OFF'

  const audioStatus = !audioEnabled
    ? 'DISABLED'
    : audio.recording
      ? audio.paused
        ? 'PAUSED'
        : 'RECORDING'
      : audio.status === 'live'
        ? 'READY'
        : audio.status === 'starting'
          ? 'OPENING'
          : audio.status === 'error'
            ? 'OFFLINE'
            : 'IDLE'

  const statusClass = (label: string): string =>
    label === 'RECORDING'
      ? css.statusRecording
      : label === 'READY'
        ? css.statusReady
        : label === 'OFFLINE' || label === 'PAUSED'
          ? css.statusWarn
          : ''

  const deviceOptions = (list: MediaDeviceOption[]): MediaDeviceOption[] => list.filter((d) => d.id !== 'default')

  /* --------------------------------------------------------- render */

  return (
    <main className={css.screen} data-screen-label="Recorder" onContextMenu={screenMenu}>
      <div className={css.header}>
        <span className={css.title}>Recorder</span>
        <span className={css.storageLabel}>Storage</span>
        <div
          className={css.diskBar}
          title={diskText}
          role="progressbar"
          aria-label="Disk space used"
          aria-valuenow={Math.round(usedPct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={cx(
              css.diskFill,
              freeRatio < 0.05 ? css.diskFillCritical : freeRatio < 0.12 ? css.diskFillLow : undefined
            )}
            style={{ width: `${usedPct}%` }}
          />
        </div>
        <span className={css.diskText}>{diskText}</span>
        <Button size="sm" onClick={openFolder} title="Open the recordings folder">
          Open folder
        </Button>
      </div>

      <PanelGroup
        id="recorder"
        style={{ flex: 1, minHeight: 0 }}
        panels={[
          { id: 'video', defaultSize: 620, minSize: 400, maxSize: 1100 },
          { id: 'audio', flex: true }
        ]}
        initialSizes={initialSizes}
        onSizes={onSizes}
      >
        {/* ---------------------------------------------------- video */}
        <section className={css.section} aria-label="Video recording">
          <div className={css.sectionHead}>
            <span className={css.sectionTitle}>Video</span>
            <span className={cx(css.status, statusClass(videoStatus))}>{videoStatus}</span>
            <span className="spacer" />
            <span className={css.format} title="Output format">
              {video.formatLabel}
            </span>
          </div>

          <div className={css.deviceRow}>
            <Select
              title="Camera"
              aria-label="Camera"
              style={{ height: 32 }}
              value={cameraId}
              disabled={video.recording}
              onChange={(e) => void setRecorderSetting({ cameraId: e.target.value })}
            >
              <option value="default">Default camera</option>
              {deviceOptions(cameras).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Select
              title="Microphone mixed into the video"
              aria-label="Microphone mixed into the video"
              style={{ height: 32 }}
              value={videoAudioId}
              disabled={video.recording}
              onChange={(e) => void setRecorderSetting({ videoAudioId: e.target.value })}
            >
              <option value="default">Default microphone (video audio)</option>
              {deviceOptions(microphones).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>

          {deviceError && (
            <div className={css.note}>
              <span aria-hidden="true">⚠</span> Could not list devices: {deviceError}
            </div>
          )}
          {video.audioMissing && (
            <div className={css.note}>
              <span aria-hidden="true">⚠</span> Microphone unavailable. Recording video without sound.
            </div>
          )}

          <div className={css.stage}>
            <div className={css.preview}>
              {video.status === 'live' ? (
                <video ref={videoRef} className={css.video} autoPlay muted playsInline aria-label="Camera preview" />
              ) : video.status === 'starting' ? (
                <>
                  <Spinner />
                  <div className={css.panelDesc}>Starting camera…</div>
                </>
              ) : video.status === 'error' && video.error ? (
                <PermissionPanel
                  kind="camera"
                  title={video.error.title}
                  detail={video.error.detail}
                  retryLabel="Retry camera"
                  onRetry={() => void video.retry()}
                  onExplain={() => setHelpFor({ kind: 'camera', error: video.error })}
                />
              ) : (
                <PermissionPanel
                  kind="camera"
                  title="Camera is off"
                  retryLabel="Turn camera on"
                  onRetry={() => setCameraOn(true)}
                />
              )}

              {video.recording && (
                <span className={css.recPill}>
                  <span className={css.recDot} />
                  REC
                </span>
              )}
            </div>

            <LevelMeter getLevel={video.getLevel} active={video.status === 'live' && video.hasAudio} />
          </div>

          <div className={css.transport}>
            <span className={cx(css.clock, video.recording && css.clockOn)} title="Elapsed recording time">
              {hms(videoElapsed)}
            </span>
            <button
              type="button"
              className={css.round}
              title={video.paused ? 'Resume recording' : 'Pause recording'}
              aria-label={video.paused ? 'Resume recording' : 'Pause recording'}
              disabled={!video.recording}
              onClick={() => void video.togglePause()}
            >
              {video.paused ? '▶' : '▮▮'}
            </button>
            <button
              type="button"
              className={cx(css.record, video.recording && css.recordOn)}
              title="Start / stop recording (Shift+R)"
              aria-label={video.recording ? 'Stop recording' : 'Start recording'}
              aria-pressed={video.recording}
              disabled={!video.recording && video.status !== 'live'}
              onClick={() => void (video.recording ? video.stop() : video.start())}
            >
              <span className={cx(css.recordInner, video.recording && css.recordInnerOn)} />
            </button>
            <button
              type="button"
              className={cx(css.round, !cameraOn && css.roundOff)}
              title={cameraOn ? 'Turn camera off' : 'Turn camera on'}
              aria-label="Toggle camera"
              aria-pressed={cameraOn}
              disabled={video.recording}
              onClick={() => setCameraOn(!cameraOn)}
            >
              CAM
            </button>
          </div>
        </section>

        {/* ---------------------------------------------------- audio */}
        <section className={css.section} aria-label="Audio recording">
          <div className={css.sectionHead}>
            <span className={css.sectionTitle}>Audio</span>
            <span className={cx(css.status, statusClass(audioStatus))}>{audioStatus}</span>
            <span className="spacer" />
            <span className={css.format} title="Output format">
              {audio.formatLabel}
            </span>
          </div>

          <Select
            title="Standalone audio microphone"
            aria-label="Standalone audio microphone"
            style={{ height: 32 }}
            value={audioId}
            disabled={audio.recording}
            onChange={(e) => void setRecorderSetting({ audioId: e.target.value })}
          >
            <option value="default">Default microphone</option>
            {deviceOptions(microphones).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </Select>

          {!audioEnabled ? (
            <div className={css.audioOff}>
              <div>Audio recording is off</div>
              <button
                type="button"
                className={css.smallBtn}
                onClick={() => void setRecorderSetting({ audioOnlyEnabled: true })}
              >
                Enable audio recording
              </button>
            </div>
          ) : audio.status === 'error' && audio.error ? (
            <div className={css.audioOff}>
              <PermissionPanel
                kind="microphone"
                title={audio.error.title}
                detail={audio.error.detail}
                retryLabel="Retry microphone"
                onRetry={() => void audio.retry()}
                onExplain={() => setHelpFor({ kind: 'microphone', error: audio.error })}
              />
            </div>
          ) : (
            <div className={css.audioBox}>
              <Waveform getBars={audio.getBars} active={audio.status === 'live'} />
              <div className={css.waveRow}>
                <span className={css.waveClock} title="Elapsed recording time">
                  {hms(audioElapsed)}
                </span>
                <button
                  type="button"
                  className={css.recordSm}
                  title={audio.recording ? 'Stop the audio recording' : 'Record audio'}
                  aria-label={audio.recording ? 'Stop the audio recording' : 'Record audio'}
                  aria-pressed={audio.recording}
                  disabled={!audio.recording && audio.status !== 'live'}
                  onClick={() => void (audio.recording ? audio.stop() : audio.start())}
                >
                  <span className={cx(css.recordSmInner, audio.recording && css.recordSmInnerOn)} />
                </button>
                <button
                  type="button"
                  className={css.smallBtnMuted}
                  title={audio.recording ? 'Stop recording first' : undefined}
                  disabled={audio.recording}
                  onClick={() => void setRecorderSetting({ audioOnlyEnabled: false })}
                >
                  Disable
                </button>
              </div>
              {audio.status === 'starting' && <div className={css.panelDesc}>Opening the microphone…</div>}
            </div>
          )}
        </section>
      </PanelGroup>

      <Modal
        open={helpFor !== null}
        onClose={() => setHelpFor(null)}
        width={520}
        title={helpFor?.kind === 'microphone' ? 'Microphone access' : 'Camera access'}
        footer={
          <>
            <Button onClick={() => setSettingsPage('permissions')}>Open permission settings</Button>
            <Button
              variant="primary"
              onClick={() => void requestPermission(helpFor?.kind === 'microphone' ? 'microphone' : 'camera')}
            >
              Request access
            </Button>
          </>
        }
      >
        <div className={css.help}>
          <ul className={css.helpList}>
            <li>Grant AutoSermon access in your system privacy settings.</li>
            <li>Close other apps using the device, such as video calls.</li>
            <li>Reconnect the device, then right-click this screen and choose Refresh devices.</li>
            <li>Pick a specific device instead of the default.</li>
          </ul>
          {helpFor?.error?.raw && <div className={css.helpRaw}>{helpFor.error.raw}</div>}
        </div>
      </Modal>

      {menu}
    </main>
  )
}
