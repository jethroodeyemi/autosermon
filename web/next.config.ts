import type { NextConfig } from 'next'

const config: NextConfig = {
  reactStrictMode: true,
  // The desktop app calls the gateway from a file:// origin, so those routes
  // set their own CORS headers; nothing else is cross-origin.
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false }
}

export default config
