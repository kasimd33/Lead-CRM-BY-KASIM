/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    const backend = process.env.NEXT_PUBLIC_INSFORGE_URL
    if (!backend) return []
    // Proxy the InsForge backend under the app's own origin at the SAME
    // paths it uses upstream, so the auth cookies it sets (Path=/api/auth)
    // match locally and stay first-party — session restore survives a hard
    // refresh even when the browser blocks third-party cookies. The app
    // defines no /api or /functions routes of its own.
    return [
      { source: '/api/:path*', destination: `${backend}/api/:path*` },
      { source: '/functions/:path*', destination: `${backend}/functions/:path*` },
    ]
  },
}

export default nextConfig
