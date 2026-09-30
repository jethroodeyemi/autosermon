/**
 * Bible translations: what the church owns, what it can buy, and its receipts.
 *
 * Read from the tables the text route enforces against, so a translation shown
 * as owned here is one the app can download. A translation nobody has licensed
 * yet is listed as not available, with no Buy: `purchasable` in lib/bibles.ts
 * is the only thing that decides, here and at checkout alike.
 */
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { formatPrice, licenceOf, purchasable, type Licence } from '@/lib/bibles'
import { prisma } from '@/lib/db'
import { BibleBuy } from '@/components/BibleBuy'
import w from '../workspace.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Bible translations — AutoSermon' }

const STATUS: Record<string, string> = { PAID: 'Paid', REFUNDED: 'Refunded', REVOKED: 'Revoked' }

export default async function BiblesPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}): Promise<React.JSX.Element> {
  const user = await currentUser()
  if (!user) redirect('/sign-in?next=%2Fworkspace%2Fbibles')
  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) redirect('/sign-in?next=%2Fworkspace%2Fbibles')
  const orgId = membership.organizationId

  const [products, purchases, installs] = await Promise.all([
    prisma.bibleProduct.findMany({ orderBy: { name: 'asc' } }),
    prisma.biblePurchase.findMany({
      where: { organizationId: orgId },
      orderBy: { paidAt: 'desc' },
      include: { product: { select: { name: true } } }
    }),
    prisma.bibleInstall.findMany({
      where: { organizationId: orgId, device: { revokedAt: null } },
      select: { productId: true }
    })
  ])

  const params = await searchParams
  const checkout = typeof params.checkout === 'string' ? params.checkout : null
  const stripeReady = Boolean(process.env.STRIPE_SECRET_KEY)

  const licence = (id: string): Licence => licenceOf(purchases.filter((p) => p.productId === id))
  const computers = (id: string): number => installs.filter((i) => i.productId === id).length

  return (
    <>
      <header className={w.header}>
        <span className={w.crumb}>
          <span className={w.crumbMuted}>Workspace</span>
          <span className={w.crumbSep}>/</span>
          <strong style={{ fontWeight: 500 }}>Bible translations</strong>
        </span>
      </header>

      <div className={w.page}>
        <div className={w.pageHead}>
          <h1 className={w.h1}>Bible translations</h1>
          {checkout === 'done' && (
            <p className={w.sub} role="status">
              Payment received. Install it in the app from Bible translations.
            </p>
          )}
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Translations</h2>
            <p className={w.cardSub}>Licensed for your church’s own computers</p>
          </div>
          {products.length === 0 ? (
            <p className={w.empty}>No translations are listed yet.</p>
          ) : (
            products.map((p) => {
              const held = licence(p.id)
              const onSale = purchasable(p)
              const used = computers(p.id)
              return (
                <div key={p.id} className={w.row} data-bible={p.id}>
                  <span className={w.rowMain}>
                    <span>
                      {p.name} <span className="mono">({p.id})</span>
                    </span>
                    <span className={w.rowSub}>{p.publisher}</span>
                    {held === 'owned' && p.copyright && <span className={w.rowSub}>{p.copyright}</span>}
                  </span>
                  <span className={w.rowActions}>
                    {held === 'owned' ? (
                      <span className={w.rowSub}>
                        Owned · {used} computer{used === 1 ? '' : 's'}
                        {p.deviceLimit !== null ? ` of ${p.deviceLimit}` : ''}
                      </span>
                    ) : onSale && p.price !== null && stripeReady ? (
                      <BibleBuy id={p.id} label={`Buy ${formatPrice(p.price, p.currency)}`} />
                    ) : (
                      <span className={w.btnPending}>Not yet available</span>
                    )}
                  </span>
                </div>
              )
            })
          )}
        </section>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Receipts</h2>
          </div>
          {purchases.length === 0 ? (
            <p className={w.empty}>No purchases yet.</p>
          ) : (
            purchases.map((p) => (
              <div key={p.id} className={w.row}>
                <span className={w.rowMain}>
                  <span>
                    {p.product.name} <span className="mono">({p.productId})</span>
                  </span>
                  <span className={w.rowSub}>
                    {p.paidAt.toDateString()} · {STATUS[p.status] ?? p.status}
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 13 }}>
                  {formatPrice(p.amount, p.currency)}
                </span>
                {p.receiptUrl && (
                  <a className={w.btn} href={p.receiptUrl} target="_blank" rel="noreferrer">
                    Receipt
                  </a>
                )}
              </div>
            ))
          )}
        </section>
      </div>
    </>
  )
}
