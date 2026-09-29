/**
 * What a recording is called on disk.
 *
 * Shared by the recorder, which names the files, and Settings → Recorder,
 * which shows an example. The example used to be typed out by hand
 * ("worship_2026-01-17_10-30-00") and matched no file the recorder ever wrote
 * ("Worship-2026-01-17_10-30-00"); now it is this function's own output.
 */

/** Session name then time, or the time alone. */
export type RecordingNaming = 'session-timestamp' | 'timestamp'

export const RECORDING_NAMINGS: readonly RecordingNaming[] = ['session-timestamp', 'timestamp']

/** A name made safe for every file system: no reserved characters, no trailing dots, hyphens for spaces. */
export function sanitizeRecordingName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .replace(/ /g, '-')
    .slice(0, 60)
  return cleaned.length > 0 ? cleaned : 'Service'
}

/** 2026-01-17_10-30-00, in local time. */
export function recordingStamp(d: Date = new Date()): string {
  const p = (n: number): string => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(
    d.getMinutes()
  )}-${p(d.getSeconds())}`
}

/** The file name before its extension: "Worship-2026-01-17_10-30-00" or "2026-01-17_10-30-00". */
export function recordingBaseName(naming: RecordingNaming, session: string, d: Date = new Date()): string {
  const ts = recordingStamp(d)
  return naming === 'session-timestamp' ? `${sanitizeRecordingName(session)}-${ts}` : ts
}
