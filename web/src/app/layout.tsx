/**
 * Root layout.
 *
 * ClerkProvider is mounted only when Clerk's publishable key is set: importing
 * it without one throws at render, which would take down the marketing site
 * for anyone who has not signed up for Clerk yet. See clerkClientConfigured.
 */
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { clerkClientConfigured } from '@/lib/auth'
import './globals.css'

export const metadata: Metadata = {
  title: 'AutoSermon — the verse is on screen before the pastor finishes the sentence',
  description:
    'AutoSermon puts each verse on screen as it is read, follows the songs and runs the order of service. Slides, lyrics, media, stage screens, recording and live streaming too.',
  icons: { icon: '/favicon.svg' }
}

export default async function RootLayout({ children }: { children: ReactNode }): Promise<React.JSX.Element> {
  const body = (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  )

  if (!clerkClientConfigured()) return body

  const { ClerkProvider } = await import('@clerk/nextjs')
  return <ClerkProvider>{body}</ClerkProvider>
}
