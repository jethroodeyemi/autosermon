'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import w from '@/app/workspace/workspace.module.css'

const ITEMS: Array<{ href: string; label: string; icon: string }> = [
  { href: '/workspace', label: 'Overview', icon: '▦' },
  { href: '/workspace/billing', label: 'Plan & billing', icon: '▤' },
  { href: '/workspace/bibles', label: 'Bible translations', icon: '✚' },
  { href: '/workspace/download', label: 'Download app', icon: '↓' }
]

export function WorkspaceNav(): React.JSX.Element {
  const path = usePathname()
  return (
    <nav className={w.nav} aria-label="Workspace">
      {ITEMS.map((item) => {
        const active = item.href === '/workspace' ? path === item.href : path.startsWith(item.href)
        return (
          <Link
            key={item.href}
            href={item.href}
            className={active ? w.navItemOn : w.navItem}
            aria-current={active ? 'page' : undefined}
          >
            <span className={w.navIcon} aria-hidden>{item.icon}</span>
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}
