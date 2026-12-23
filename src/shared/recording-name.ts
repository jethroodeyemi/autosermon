/** What a recording is called on disk: the session, then the time. */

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

/** The file name before its extension: "Worship-2026-01-17_10-30-00". */
export function recordingBaseName(session: string, d: Date = new Date()): string {
  return `${sanitizeRecordingName(session)}-${recordingStamp(d)}`
}
