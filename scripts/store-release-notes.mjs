/**
 * The Microsoft Store's "What's new in this version", from build/release-notes.md.
 *
 * The same file electron-builder puts in latest.yml, which the app shows in
 * its own What's new, so the Store and the app say the same thing. Markdown
 * becomes plain text (the Store shows it as typed), within the Store's 1500
 * characters.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIMIT = 1500

export const storeReleaseNotes = (markdown) => {
  const lines = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*]\s+/, '• ')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\[(.+?)\]\((.+?)\)/g, '$1')
    )
  let text = lines.join('\n')
  if (text.length > LIMIT) text = `${text.slice(0, LIMIT - 1).replace(/\s+\S*$/, '')}…`
  return text
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  process.stdout.write(storeReleaseNotes(readFileSync(join(root, 'build/release-notes.md'), 'utf8')))
}
