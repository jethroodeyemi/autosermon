import type { NextConfig } from 'next'

const config: NextConfig = {
  reactStrictMode: true,
  /*
   * A verification build must not evict the dev server's chunks.
   *
   * `next dev` and `next build` share `.next` by default and lay out vendor
   * chunks differently, so building while the dev server is up leaves it
   * serving a tree it cannot resolve — "Cannot find module
   * './vendor-chunks/@clerk.js'" and a runtime error on every page until the
   * directory is deleted. Setting NEXT_DIST_DIR keeps the two apart.
   */
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The desktop app calls the gateway from a file:// origin, so those routes
  // set their own CORS headers; nothing else is cross-origin.
  poweredByHeader: false,
  /*
   * Links shipped desktop builds still open.
   *
   * 1.0.0's Help → Report an Issue and the header's Report issue opened
   * /support, which was never a page; later builds open /contact directly.
   */
  async redirects() {
    return [{ source: '/support', destination: '/contact', permanent: true }]
  },
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false }
}

export default config
