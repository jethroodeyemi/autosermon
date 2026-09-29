/**
 * What's new in the update on offer, and the one button that installs it.
 *
 * Opened from the header's update button. The notes are the release's own,
 * carried in the update feed (build/release-notes.md when the release is
 * built), shown as text. Installing downloads the build if it is not already
 * down, then closes AutoSermon and reopens it on the new version — so a
 * service running on this machine is said out loud before the button is. A
 * Mac that cannot install its own updates (no Developer ID signature) is
 * given the download instead.
 */
import React from 'react'
import { useStore } from '@/store'
import { Button, Modal } from '@/components/ui'
import s from '@/components/update.module.css'

/** Where every release is described in full. Each one is anchored by its version. */
const CHANGELOG = 'https://autosermon.app/changelog'

type Block = { kind: 'heading' | 'text'; text: string } | { kind: 'list'; items: string[] }

/** Release notes as headings, paragraphs and lists; Markdown's markers, nothing more. */
export const noteBlocks = (notes: string): Block[] => {
  const blocks: Block[] = []
  for (const raw of notes.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const item = /^[-*•]\s+(.*)$/.exec(line)
    const text = (heading?.[1] ?? item?.[1] ?? line).replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
    if (item) {
      const last = blocks[blocks.length - 1]
      if (last?.kind === 'list') last.items.push(text)
      else blocks.push({ kind: 'list', items: [text] })
    } else blocks.push({ kind: heading ? 'heading' : 'text', text })
  }
  return blocks
}

export const WhatsNewModal: React.FC = () => {
  const open = useStore((st) => st.updateOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const update = useStore((st) => st.update)
  const listening = useStore((st) => st.transcription.state !== 'idle')
  const live = useStore((st) => st.program.live)

  const close = (): void => setOverlay({ updateOpen: false })
  const version = update.version ?? ''
  const date = update.releaseDate ? new Date(update.releaseDate) : null
  const released = date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { dateStyle: 'medium' }) : null
  const blocks = update.notes ? noteBlocks(update.notes) : []
  const downloading = update.state === 'downloading'
  const percent = Math.max(0, Math.min(100, Math.round(update.percent ?? 0)))

  const install = (): void => {
    void window.autosermon['app:installUpdate']()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      width={520}
      title={version ? `What's new in AutoSermon ${version}` : "What's new in AutoSermon"}
      sub={[released ? `Released ${released}` : null, `You have ${__APP_VERSION__}`].filter(Boolean).join(' · ')}
      footer={
        <>
          <button
            type="button"
            className={s.link}
            onClick={() => void window.autosermon['app:openExternal'](version ? `${CHANGELOG}#v${version}` : CHANGELOG)}
          >
            More on autosermon.app
          </button>
          <div className="spacer" />
          <Button onClick={close}>Later</Button>
          <Button variant="primary" disabled={downloading} onClick={install}>
            {update.download
              ? 'Download'
              : update.state === 'ready'
                ? 'Restart and update'
                : downloading
                  ? `Downloading ${percent}%`
                  : update.state === 'error'
                    ? 'Try again'
                    : 'Update and restart'}
          </Button>
        </>
      }
    >
      {(listening || live) && !update.download && (
        <p className={s.warning} role="note">
          {live ? 'The output is on air' : 'AutoSermon is listening'}. Updating closes the app and reopens it, which
          takes the screens and the transcript down for a moment — after the service is the better time.
        </p>
      )}

      {blocks.length ? (
        <div className={s.notes}>
          {blocks.map((block, i) =>
            block.kind === 'list' ? (
              <ul key={i}>
                {block.items.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            ) : block.kind === 'heading' ? (
              <h3 key={i}>{block.text}</h3>
            ) : (
              <p key={i}>{block.text}</p>
            )
          )}
        </div>
      ) : (
        <p className={s.notes}>This release came without notes here; everything it changes is on autosermon.app.</p>
      )}

      {downloading && (
        <span className={s.track} aria-label={`Downloaded ${percent}%`}>
          <span className={s.fill} style={{ width: `${Math.max(2, percent)}%` }} />
        </span>
      )}
      {update.state === 'error' && update.message && <p className={s.error}>{update.message}</p>}
      <p className={s.restart}>
        {update.download
          ? 'The new version downloads in your browser. Quit AutoSermon, open the download and drag AutoSermon into Applications to replace this one. Your library and settings stay as they are.'
          : 'AutoSermon closes and reopens on the new version. Your library and settings stay as they are.'}
      </p>
    </Modal>
  )
}
