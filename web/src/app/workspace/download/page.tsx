/**
 * Download app.
 *
 * The same builds and buttons as the public /download page (lib/downloads.ts
 * holds the rules): only published platforms get a link, and a Mac release
 * gets one button per chip.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { APP_VERSION, DOWNLOADS } from '@/lib/content'
import { downloadButtons, publishedBuilds } from '@/lib/downloads'
import w from '../workspace.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Download app — AutoSermon' }

export default async function WorkspaceDownloadPage(): Promise<React.JSX.Element> {
  if (!(await currentUser())) redirect('/sign-in?next=%2Fworkspace%2Fdownload')
  const live = await publishedBuilds()

  return (
    <>
      <header className={w.header}>
        <span className={w.crumb}>
          <span className={w.crumbMuted}>Workspace</span>
          <span className={w.crumbSep}>/</span>
          <strong style={{ fontWeight: 500 }}>Download app</strong>
        </span>
      </header>

      <div className={w.page}>
        <div className={w.pageHead}>
          <h1 className={w.h1}>Download AutoSermon</h1>
          <p className={w.sub}>Version {APP_VERSION}</p>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Desktop app</h2>
          </div>
          {DOWNLOADS.map((dl) => {
            const archs = live.get(dl.os.toLowerCase())
            return (
              <div key={dl.os} className={w.row} data-os={dl.os}>
                <span className={w.rowMain}>
                  <span>{dl.os}</span>
                  <span className={w.rowSub}>
                    {dl.meta} · {dl.req}
                  </span>
                  {dl.firstOpen && archs && <span className={w.rowSub}>{dl.firstOpen}</span>}
                </span>
                <span className={w.rowActions}>
                  {archs ? (
                    downloadButtons(dl, archs).map((b) => (
                      <Link key={b.href} href={b.href} className={w.btn} prefetch={false}>
                        {b.label}
                      </Link>
                    ))
                  ) : (
                    <span className={w.btnPending} aria-disabled="true">
                      Not released yet
                    </span>
                  )}
                </span>
              </div>
            )
          })}
        </section>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Connect a device</h2>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>Device code</span>
              <span className={w.rowSub}>Approve a sign-in code shown in the app</span>
            </span>
            <Link href="/activate" className={w.btn}>
              Enter a code
            </Link>
          </div>
        </section>
      </div>
    </>
  )
}
