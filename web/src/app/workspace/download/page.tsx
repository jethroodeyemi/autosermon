import Link from 'next/link'
import { APP_VERSION, DOWNLOADS } from '@/lib/content'
import w from '../workspace.module.css'

export const metadata = { title: 'Download app — AutoSermon' }

export default function WorkspaceDownloadPage(): React.JSX.Element {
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
          <p className={w.sub}>Version {APP_VERSION}. Sign in from the app to connect it to this account.</p>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Desktop builds</h2>
          </div>
          {DOWNLOADS.map((d) => (
            <div key={d.os} className={w.row}>
              <span className={w.rowMain}>
                <span>{d.os}</span>
                <span className={w.rowSub}>{d.meta} · {d.req}</span>
              </span>
              <Link
                href={`/api/v1/releases/latest?platform=${d.os.toLowerCase()}`}
                className={d.primary ? w.btnPrimary : w.btn}
                prefetch={false}
              >
                Download
              </Link>
            </div>
          ))}
        </section>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Connecting the app</h2>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>Sign in from the desktop app</span>
              <span className={w.rowSub}>
                It shows a short code and opens this site. Approve the code and the device appears on your
                Overview. The app never asks for your password.
              </span>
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
