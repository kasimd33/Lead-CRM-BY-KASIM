'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { LeadRow } from '@/lib/types'
import { cx } from '@/lib/utils'

/** Global search palette (Ctrl/Cmd+K) — jump straight into any lead. */
export default function CommandPalette({
  leads,
  onClose,
  onSelect,
  onCreate,
}: {
  leads: LeadRow[]
  onClose: () => void
  onSelect: (id: number) => void
  onCreate: () => void
}) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const results = useMemo(() => {
    const query = q.trim().toLowerCase()
    if (!query) return leads.slice(0, 8)
    const digits = query.replace(/\D/g, '')
    return leads
      .filter(
        (l) =>
          l.name.toLowerCase().includes(query) ||
          l.lead_id.toLowerCase().includes(query) ||
          l.course.toLowerCase().includes(query) ||
          l.city.toLowerCase().includes(query) ||
          (digits.length >= 3 && l.phone.includes(digits))
      )
      .slice(0, 10)
  }, [leads, q])

  useEffect(() => {
    setActive(0)
  }, [q])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (results[active]) onSelect(results[active].id)
      else onCreate()
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={onClose} />
      <div
        className="absolute left-1/2 top-[18%] w-[520px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-hairline bg-surface shadow-modal animate-fade-up"
        onKeyDown={onKeyDown}
      >
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search leads by name, phone, Lead ID, course, city…"
          className="w-full border-b border-hairline px-4 py-3 text-sm outline-none"
        />
        <ul className="thin-scroll max-h-80 overflow-y-auto py-1">
          {results.map((l, i) => (
            <li key={l.id}>
              <button
                onClick={() => onSelect(l.id)}
                onMouseEnter={() => setActive(i)}
                className={cx(
                  'flex w-full items-center gap-3 px-4 py-2 text-left text-[13px]',
                  i === active ? 'bg-primary-soft' : ''
                )}
              >
                <span className="num text-[11px] font-bold text-primary">{l.lead_id}</span>
                <span className="font-medium">{l.name}</span>
                <span className="num text-ink-faint">{l.phone}</span>
                <span className="ml-auto text-[11px] text-ink-faint">
                  {l.course} · {l.followup_alert}
                </span>
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="px-4 py-3 text-[13px] text-ink-faint">No matches.</li>
          )}
        </ul>
        <div className="flex items-center justify-between border-t border-hairline bg-gray-100 px-4 py-2 text-[11px] text-ink-faint">
          <span>↑↓ navigate · ↵ open</span>
          <button onClick={onCreate} className="font-semibold text-primary hover:underline">
            + Create new lead (C)
          </button>
        </div>
      </div>
    </div>
  )
}
