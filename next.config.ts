import type { NextConfig } from 'next'

const security = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
]

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: { '/agents/[id]/opengraph-image': ['./src/og-fonts/**'] },
  async redirects() {
    return [{ source: '/:path*', has: [{ type: 'host' as const, value: 'www.tryout.fund' }], destination: 'https://tryout.fund/:path*', permanent: true }]
  },
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: security }]
  },
}

export default nextConfig
