/**
 * Marketing shell. Everything under (site) gets the header and footer; the
 * workspace and the auth pages deliberately do not.
 */
import type { ReactNode } from 'react'
import { currentUser } from '@/lib/auth'
import { SiteNav } from '@/components/SiteNav'
import { SiteFooter } from '@/components/SiteFooter'

export default async function SiteLayout({ children }: { children: ReactNode }): Promise<React.JSX.Element> {
  const user = await currentUser().catch(() => null)
  return (
    <>
      <SiteNav signedIn={Boolean(user)} />
      <main>{children}</main>
      <SiteFooter />
    </>
  )
}
