import type { Metadata } from 'next'
import { RELEASES } from '@/lib/content'
import c from './changelog.module.css'

export const metadata: Metadata = {
  title: 'Changelog — AutoSermon',
  description: 'What changed in each AutoSermon release.'
}

const TONE: Record<string, string> = { NEW: c.new, FIX: c.fix, CHANGE: c.change }

export default function ChangelogPage(): React.JSX.Element {
  return (
    <div className={`page ${c.wrap}`}>
      <header className={c.head}>
        <h1 className={c.h1}>Changelog</h1>
        <p className={c.lede}>Every release, and what it changed for the person running the desk.</p>
      </header>

      {RELEASES.length === 0 && (
        <p className={c.lede}>
          Nothing has shipped yet. The first release and everything it changes will be listed here.
        </p>
      )}

      {RELEASES.map((release) => (
        // Anchored by version: the desktop's What's new dialog links straight to its release.
        <article key={release.v} id={`v${release.v}`} className={c.release}>
          <div className={c.meta}>
            <span className={`mono ${c.version}`}>{release.v}</span>
            <span className={c.date}>{release.date}</span>
          </div>
          <div className={c.body}>
            <h2 className={c.title}>{release.title}</h2>
            <ul className={c.items}>
              {release.items.map((item) => (
                <li key={item.text} className={c.item}>
                  <span className={`mono ${c.kind} ${TONE[item.kind]}`}>{item.kind}</span>
                  {item.text}
                </li>
              ))}
            </ul>
          </div>
        </article>
      ))}
    </div>
  )
}
