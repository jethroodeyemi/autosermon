import Link from 'next/link'
import { LEGAL_DOCS, LEGAL_UPDATED, type LegalDoc } from '@/lib/legal'
import g from './legal.module.css'

/**
 * Renders one legal document.
 *
 * Both pages are the same shape, so they share a component and differ only in
 * the data. That also means neither can drift into a different tone or lose a
 * section the other kept.
 */
export function LegalPage({ doc }: { doc: LegalDoc }): React.JSX.Element {
  const other = LEGAL_DOCS.find((d) => d.id !== doc.id)!

  return (
    <article className={`page ${g.wrap}`}>
      <h1 className={g.h1}>{doc.title}</h1>
      <p className={g.intro}>{doc.intro}</p>
      <span className={g.updated}>Last updated {LEGAL_UPDATED}</span>

      {doc.sections.map((section) => (
        <section key={section.heading} className={g.section}>
          <h2 className={g.h2}>{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph.slice(0, 48)} className={g.p}>
              {paragraph}
            </p>
          ))}
          {section.points && (
            <ul className={g.points}>
              {section.points.map((point) => (
                <li key={point.slice(0, 48)} className={g.point}>
                  <span className={g.dot} aria-hidden />
                  {point}
                </li>
              ))}
            </ul>
          )}
          {section.after?.map((paragraph) => (
            <p key={paragraph.slice(0, 48)} className={g.p}>
              {paragraph}
            </p>
          ))}
        </section>
      ))}

      <p className={g.other}>
        See also <Link href={`/${other.id}`}>{other.title}</Link>.
      </p>
    </article>
  )
}
