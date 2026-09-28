/**
 * Release notes as the update feed carries them, made into text for the What's new dialog.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * A release's notes as plain text, one change a line.
 *
 * electron-updater hands them over as the feed has them: a string that may be
 * HTML (a GitHub release body) or Markdown (build/release-notes.md), or a list
 * of every version's notes when a machine is several releases behind. The
 * dialog shows text, never markup from the network.
 */
export function notesOf(info: unknown): string | undefined {
  if (!isRecord(info)) return undefined
  const raw = info.releaseNotes
  const text = (value: string): string =>
    value
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<br\s*\/?>|<\/p>|<\/h\d>|<\/li>|<\/[uo]l>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
  let out = ''
  if (typeof raw === 'string') out = text(raw)
  else if (Array.isArray(raw)) {
    out = raw
      .filter(isRecord)
      .map((entry) => {
        const version = typeof entry.version === 'string' ? `${entry.version}\n` : ''
        return `${version}${typeof entry.note === 'string' ? text(entry.note) : ''}`
      })
      .join('\n\n')
  }
  const tidy = out
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return tidy || undefined
}
