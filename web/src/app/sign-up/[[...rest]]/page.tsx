import { AuthPanel } from '@/components/AuthPanel'

export const metadata = { title: 'Create your workspace — AutoSermon' }

export default function SignUpPage(): React.JSX.Element {
  return (
    <AuthPanel
      mode="sign-up"
      title="Create your workspace"
      sub="Free plan, one device, no card required."
    />
  )
}
