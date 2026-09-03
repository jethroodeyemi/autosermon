import { AuthPanel } from '@/components/AuthPanel'

export const metadata = { title: 'Sign in — AutoSermon' }
export const dynamic = 'force-dynamic'

export default async function SignInPage({
  searchParams
}: {
  searchParams: Promise<{ next?: string }>
}): Promise<React.JSX.Element> {
  const { next } = await searchParams
  return (
    <AuthPanel
      mode="sign-in"
      title="Sign in to AutoSermon"
      sub="Manage your plan, devices and credits."
      next={next}
    />
  )
}
