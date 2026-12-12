import type {NextConfig} from 'next'
import createNextIntlPlugin from 'next-intl/plugin'

const nextConfig: NextConfig = {
  transpilePackages: ['@chrismitsdev/contact-mail'],
  // Stop `next dev` from writing AGENTS.md; Renovate handles upgrades.
  agentRules: false,
  experimental: {
    agentUpgrade: false
  },
  allowedDevOrigins: ['192.168.178.22'],
  images: {
    qualities: [60, 75]
  },
  async headers() {
    return [
      {
        source: '/:locale/guest-app/:path*',
        headers: [{key: 'X-Robots-Tag', value: 'noindex, nofollow'}]
      }
    ]
  }
}
const withNextIntl = createNextIntlPlugin()

export default withNextIntl(nextConfig)
