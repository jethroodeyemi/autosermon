/**
 * What's new in the update on offer, and the one button that installs it.
 *
 * Opened from the header's update button, or by itself when the check at
 * launch finds a release (hooks/useUpdateAtLaunch.ts). The notes are the release's own,
 * carried in the update feed (build/release-notes.md when the release is
 * built), shown as text. Installing downloads the build if it is not already
 * down, then closes AutoSermon and reopens it on the new version — so a
 * service running on this machine is said out loud before the button is. A
 * Mac that cannot install its own updates (no Developer ID signature) is
 * given the download instead. Opened with no release on offer, it says so
 * and its button checks for one.
 */
import { appLocale, tr } from '@shared/i18n'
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
  const released = date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(appLocale(), { dateStyle: 'medium' }) : null
  const blocks = update.notes ? noteBlocks(update.notes) : []
  const downloading = update.state === 'downloading'
  const percent = Math.max(0, Math.min(100, Math.round(update.percent ?? 0)))
  /*
   * Whether there is a release to install. The assistant can open this window
   * with none found, and installing then failed as a download error: with
   * nothing on offer the window checks instead.
   */
  const offered =
    !!version || !!update.download || ['available', 'downloading', 'ready', 'installing'].includes(update.state)
  const checking = update.state === 'checking'

  const install = (): void => {
    void window.autosermon['app:installUpdate']()
  }

  const check = async (): Promise<void> => {
    useStore.setState({ update: { state: 'checking' } })
    try {
      await window.autosermon['app:checkUpdates']()
    } catch (err) {
      useStore.setState({ update: { state: 'error', message: err instanceof Error ? err.message : String(err) } })
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      width={520}
      title={version ? tr("What's new in AutoSermon {version}", { version }) : tr("What's new in AutoSermon")}
      sub={[released ? tr('Released {date}', { date: released }) : null, tr('You have {version}', { version: __APP_VERSION__ })].filter(Boolean).join(' · ')}
      footer={
        <>
          <button
            type="button"
            className={s.link}
            onClick={() => void window.autosermon['app:openExternal'](version ? `${CHANGELOG}#v${version}` : CHANGELOG)}
          >
            {tr('Full changelog')}
          </button>
          <div className="spacer" />
          {offered ? (
            <>
              <Button onClick={close}>{tr('Later')}</Button>
              <Button variant="primary" disabled={downloading || update.state === 'installing'} onClick={install}>
                {update.download
                  ? tr('Download')
                  : update.state === 'installing'
                    ? tr('Restarting…')
                    : update.state === 'ready'
                    ? tr('Restart to update')
                    : downloading
                      ? tr('Downloading {percent}%', { percent })
                      : update.state === 'error'
                        ? tr('Try again')
                        : tr('Update and restart')}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={close}>{tr('Close')}</Button>
              <Button variant="primary" disabled={checking} onClick={() => void check()}>
                {checking ? tr('Checking…') : update.state === 'error' ? tr('Try again') : tr('Check for updates')}
              </Button>
            </>
          )}
        </>
      }
    >
      {offered && (listening || live) && !update.download && (
        <p className={s.warning} role="note">
          {live
            ? tr('Updating restarts the app and blanks the screens')
            : tr('Updating restarts the app and stops transcription')}
        </p>
      )}

      {!offered ? (
        // Main's own words when it has them: up to date, or why this install has no updates.
        <p className={update.state === 'error' ? s.error : s.notes}>
          {checking ? tr('Checking for updates') : (update.message ?? tr('You have the latest version'))}
        </p>
      ) : blocks.length ? (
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
        <p className={s.notes}>{tr('No release notes for this version')}</p>
      )}

      {downloading && (
        <span className={s.track} aria-label={tr('Downloaded {percent}%', { percent })}>
          <span className={s.fill} style={{ width: `${Math.max(2, percent)}%` }} />
        </span>
      )}
      {offered && update.state === 'error' && update.message && <p className={s.error}>{update.message}</p>}
      {/* Only the Mac download needs saying; the restart is on the button. */}
      {update.download && (
        <p className={s.restart}>{tr('Quit AutoSermon, open the download and drag AutoSermon into Applications.')}</p>
      )}
    </Modal>
  )
}
