'use client'

import { createClient } from '@insforge/sdk'

/**
 * In the browser we talk to the backend through the same-origin proxy
 * (see next.config.mjs — /api/* and /functions/* are rewritten to the
 * InsForge host) so the refresh-token cookie is first-party and session
 * restore survives a hard refresh even with third-party cookies blocked.
 */
function backendBaseUrl(): string {
  if (typeof window !== 'undefined') return window.location.origin
  return process.env.NEXT_PUBLIC_INSFORGE_URL ?? ''
}

export const insforge = createClient({
  baseUrl: backendBaseUrl(),
  anonKey: process.env.NEXT_PUBLIC_INSFORGE_ANON_KEY!,
})
