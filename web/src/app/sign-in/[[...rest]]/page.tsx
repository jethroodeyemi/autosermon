import { AuthPanel } from '@/components/AuthPanel'

export const metadata = { title: 'Sign in — AutoSermon' }

export default function SignInPage(): React.JSX.Element {
  return (
    <AuthPanel
      mode="sign-in"
      title="Sign in to AutoSermon"
      sub="Manage your plan, devices and credits."
    />
  )
}
