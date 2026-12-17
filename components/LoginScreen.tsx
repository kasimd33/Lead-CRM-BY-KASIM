'use client'

import { useState } from 'react'
import { insforge } from '@/lib/insforge'
import { useStore } from '@/lib/store'

export default function LoginScreen() {
  const { recheckSession } = useStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const { error: err } = await insforge.auth.signInWithPassword({ email: email.trim(), password })
    if (err) {
      setError(err.message || 'Sign in failed. Check your credentials.')
      setBusy(false)
      return
    }
    await recheckSession()
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm animate-fade-up">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-[11px] font-semibold text-white">
            S
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-ink">Leads CRM</span>
        </div>

        <h1 className="text-[20px] font-semibold tracking-tight text-ink">Sign in</h1>
        <p className="mt-1 text-[13px] text-ink-soft">
          Student inquiry management &amp; counseling follow-up portal
        </p>

        <form onSubmit={handleSubmit} className="mt-5 rounded-lg border border-hairline bg-surface p-5 shadow-card">
          <label className="label" htmlFor="email">
            Work email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@syvaxia.com"
            className="input mb-4"
          />

          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="input mb-4"
          />

          {error && (
            <p className="mb-4 rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error animate-fade-up">
              {error}
            </p>
          )}

          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="mt-4 text-center text-[12px] text-ink-faint">
          Access is role-scoped: counselors see only their assigned leads.
        </p>
      </div>
    </div>
  )
}
