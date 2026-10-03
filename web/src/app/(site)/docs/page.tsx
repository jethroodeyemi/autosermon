import type { Metadata } from 'next'
import Link from 'next/link'
import { ALL_DOCS, DOC_GROUPS } from '@/lib/content'
import { sectionIds } from '@/lib/search'
import { SearchField } from '@/components/SiteSearch'
import d from './docs.module.css'

export const metadata: Metadata = {
  title: 'Documentation — AutoSermon',
  description:
    'How to install AutoSermon and run a service with it: transcription, verses, songs, the order of service, slides, outputs and streaming.'
}

/**
 * Docs.
 *
 * One page with a sidebar and `?p=` selecting the article, so every doc has a
 * shareable URL and the whole set is server-rendered — no client-side router
 * for what is fundamentally a list of static pages.
 */
export default async function DocsPage({
  searchParams
}: {
  searchParams: Promise<{ p?: string }>
}): Promise<React.JSX.Element> {
  const { p } = await searchParams
  const doc = ALL_DOCS.find((x) => x.id === p) ?? ALL_DOCS[0]
  // Anchors for each heading; search results link to /docs?p=<doc>#<id>.
  const ids = sectionIds(doc.sections)

  return (
    <div className={`page ${d.wrap}`}>
      <aside className={d.side} aria-label="Documentation">
        <SearchField />
        {DOC_GROUPS.map((group) => (
          <div key={group.name} className={d.group}>
            <span className={d.groupName}>{group.name}</span>
            {group.items.map((item) => (
              <Link
                key={item.id}
                href={`/docs?p=${item.id}`}
                className={item.id === doc.id ? d.linkOn : d.link}
                aria-current={item.id === doc.id ? 'page' : undefined}
              >
                {item.title}
              </Link>
            ))}
          </div>
        ))}
      </aside>

      <article className={d.body}>
        <span className={`mono ${d.crumb}`}>{doc.crumb}</span>
        <h1 className={d.h1}>{doc.title}</h1>
        <p className={d.lede}>{doc.lede}</p>

        {doc.sections.map((section, i) => (
          <section key={section.h} className={d.section}>
            <h2 id={ids[i]} className={d.h2}>
              {section.h}
            </h2>
            {section.p && <p className={d.p}>{section.p}</p>}
            {section.steps && (
              <ol className={d.list}>
                {section.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            )}
            {section.list && (
              <ul className={d.list}>
                {section.list.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {section.note && <p className={d.note}>{section.note}</p>}
            {section.code && (
              <pre className={d.code}>
                <code>{section.code}</code>
              </pre>
            )}
          </section>
        ))}
      </article>
    </div>
  )
}
