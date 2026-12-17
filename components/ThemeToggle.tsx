'use client'

/* Light/dark theme toggle — flips the `dark` class on <html>, which swaps
 * every design token via globals.css. Persisted in localStorage; layout.tsx
 * applies it pre-paint so there is no flash on load.
 */

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

const KEY = 'syvaxia-theme'

function apply(theme: 'light' | 'dark') {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

export default function ThemeToggle({ collapsed = false }: { collapsed?: boolean }) {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null)

  useEffect(() => {
    const stored = (window.localStorage.getItem(KEY) as 'light' | 'dark' | null) ?? null
    const initial =
      stored ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    apply(initial)
    setTheme(initial)
  }, [])

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark'
    apply(next)
    window.localStorage.setItem(KEY, next)
    setTheme(next)
  }

  /* render placeholder until hydrated so the button never lies about state */
  if (theme === null) return <span className="flex h-8 w-8" aria-hidden />

  return (
    <button
      onClick={toggle}
      title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      aria-pressed={theme === 'dark'}
      className="flex h-8 w-8 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      {/* key remount replays the spin-in animation on every swap */}
      <span key={theme} className="theme-icon flex">
        {theme === 'dark' ? (
          <Sun size={16} strokeWidth={1.5} />
        ) : (
          <Moon size={16} strokeWidth={1.5} />
        )}
      </span>
      {!collapsed && <span className="sr-only">{theme === 'dark' ? 'Light' : 'Dark'}</span>}
    </button>
  )
}
