'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { COURSES, LANGUAGES, MAJOR_CITIES, SOURCES } from '@/lib/constants'
import type { PhoneCheckResult } from '@/lib/types'
import {
  cx,
  isValidEmail,
  isValidPhone,
  joiningMonthOptions,
  normalizePhone,
  rpcErrorMessage,
  titleCase,
} from '@/lib/utils'
import { toast } from '@/lib/toast'

/** Add lead — slide-over drawer. Duplicate checks run live as you type. */
export default function CreateLeadModal({
  onClose,
  onOpenLead,
}: {
  onClose: () => void
  onOpenLead: (id: number) => void
}) {
  const { createLead, checkPhone, profiles, me, refreshLeads } = useStore()
  const isAdmin = me?.profile.role === 'admin'

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [course, setCourse] = useState('')
  const [source, setSource] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState('')
  const [budget, setBudget] = useState('0')
  const [joining, setJoining] = useState('')
  const [language, setLanguage] = useState('English')
  const [remark, setRemark] = useState('')
  const [assign, setAssign] = useState('') // admin: counselor id | 'round_robin'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /* real-time phone duplicate check */
  const [matches, setMatches] = useState<PhoneCheckResult[] | null>(null)
  const [checking, setChecking] = useState(false)
  const phoneDigits = normalizePhone(phone)
  const phoneOk = isValidPhone(phoneDigits)

  useEffect(() => {
    if (!phoneOk) {
      setMatches(null)
      return
    }
    let cancelled = false
    setChecking(true)
    const t = setTimeout(() => {
      checkPhone(phoneDigits)
        .then((rows) => {
          if (!cancelled) setMatches(rows)
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setChecking(false)
        })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [phoneDigits, phoneOk, checkPhone])

  const exactDuplicate = matches?.find((m) => m.course === course && course !== '')
  const crossCourse = matches?.filter((m) => m.course !== course && course !== '') ?? []

  const formOk =
    name.trim().length >= 2 &&
    phoneOk &&
    !!course &&
    !!source &&
    (!email.trim() || isValidEmail(email)) &&
    !exactDuplicate &&
    Number(budget) >= 0

  async function handleCreate() {
    if (!formOk) return
    setBusy(true)
    setError(null)
    try {
      const result = await createLead({
        p_name: titleCase(name),
        p_phone: phoneDigits,
        p_course: course,
        p_source: source,
        p_email: email.trim() || null,
        p_city: city.trim() || null,
        p_budget_told: Number(budget) || 0,
        p_joining_month: joining || null,
        p_language: language,
        p_assigned_to: isAdmin ? assign || null : null,
        p_remark: remark.trim() || null,
      })
      await refreshLeads()
      toast.success(`${result.lead_code} — ${result.name} created`)
      onClose()
      onOpenLead(result.lead_id)
    } catch (err) {
      setError(rpcErrorMessage(err))
      setBusy(false)
    }
  }

  /* one-click re-inquiry remark on an exact duplicate */
  async function appendReInquiry(match: PhoneCheckResult) {
    setBusy(true)
    try {
      const { insforge } = await import('@/lib/insforge')
      await insforge.database.rpc('append_remark', {
        p_lead_id: match.lead_id,
        p_remark: `Re-inquiry received for ${course || 'same course'} — counselor followed up on existing record`,
        p_channel: 'Note',
      })
      await refreshLeads()
      toast.info(`${match.lead_code} — re-inquiry remark appended`)
      onClose()
      onOpenLead(match.lead_id)
    } catch (err) {
      setError(rpcErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Add lead"
        className="drawer-enter thin-scroll absolute right-0 top-0 flex h-full w-[520px] max-w-full flex-col overflow-y-auto border-l border-hairline bg-surface shadow-drawer"
      >
        <div className="flex items-start justify-between border-b border-hairline px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold tracking-tight text-ink">Add lead</h2>
            <p className="mt-0.5 text-[12px] text-ink-faint">
              Exact Phone + Course duplicates are blocked at the database.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close (Esc)"
            className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 space-y-6 px-5 py-4">
          {error && (
            <p className="rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">{error}</p>
          )}

          {/* ---- Basics ---- */}
          <section>
            <h3 className="mb-2.5 text-[12px] font-semibold text-ink">Basics</h3>
            <div className="grid grid-cols-2 gap-x-3 gap-y-3">
              <label className="col-span-2 block">
                <span className="label">Name *</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => setName((n) => titleCase(n))}
                  placeholder="Student full name"
                  className="input"
                  autoFocus
                />
              </label>

              <label className="block">
                <span className="label">Phone *</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className={cx('input num', phone && !phoneOk && 'input-error')}
                />
                {phone && !phoneOk ? (
                  <span className="helper text-error">Enter a valid 10-digit Indian mobile</span>
                ) : checking ? (
                  <span className="helper">Checking for duplicates…</span>
                ) : null}
              </label>

              <label className="block">
                <span className="label">Email</span>
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="optional"
                  className={cx('input', email.trim() && !isValidEmail(email) && 'input-error')}
                />
                {email.trim() && !isValidEmail(email) && (
                  <span className="helper text-error">Invalid email</span>
                )}
              </label>

              <label className="block">
                <span className="label">City</span>
                <input
                  list="create-cities"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="optional"
                  className="input"
                />
                <datalist id="create-cities">
                  {MAJOR_CITIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>

              <label className="block">
                <span className="label">Language</span>
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className="input">
                  {LANGUAGES.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          {/* ---- Qualification ---- */}
          <section>
            <h3 className="mb-2.5 text-[12px] font-semibold text-ink">Qualification</h3>
            <div className="grid grid-cols-2 gap-x-3 gap-y-3">
              <label className="block">
                <span className="label">Course *</span>
                <select value={course} onChange={(e) => setCourse(e.target.value)} className="input">
                  <option value="">Select…</option>
                  {COURSES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="label">Source *</span>
                <select value={source} onChange={(e) => setSource(e.target.value)} className="input">
                  <option value="">Select…</option>
                  {SOURCES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="label">Budget told (₹)</span>
                <input
                  type="number"
                  min={0}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="input num"
                />
              </label>

              <label className="block">
                <span className="label">Joining month</span>
                <select value={joining} onChange={(e) => setJoining(e.target.value)} className="input">
                  <option value="">—</option>
                  {joiningMonthOptions().map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>

              {isAdmin && (
                <label className="col-span-2 block">
                  <span className="label">Assign to (admin)</span>
                  <select value={assign} onChange={(e) => setAssign(e.target.value)} className="input">
                    <option value="">Myself</option>
                    <option value="round_robin">Round Robin (least loaded)</option>
                    {profiles
                      .filter((p) => p.is_active && p.role === 'counselor')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name || p.email}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <label className="col-span-2 block">
                <span className="label">Opening remark</span>
                <textarea
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  rows={2}
                  placeholder="Context from the first conversation…"
                  className="input resize-none"
                />
              </label>
            </div>
          </section>

          {/* duplicate gatekeeper */}
          {exactDuplicate && (
            <div className="rounded-md border border-error/20 bg-errorBg p-3">
              <p className="text-[12px] font-medium text-error">
                Duplicate blocked — {matchLabel(exactDuplicate)} already exists for {course}.
              </p>
              <button onClick={() => void appendReInquiry(exactDuplicate)} className="btn-primary mt-2 h-7 text-[12px]">
                Open {exactDuplicate.lead_code} &amp; append re-inquiry remark
              </button>
            </div>
          )}
          {!exactDuplicate && crossCourse.length > 0 && (
            <div className="rounded-md border border-warning/20 bg-warningBg p-3">
              <p className="text-[12px] font-medium text-warning">
                Cross-course: this number exists under another course. The new lead will be
                auto-assigned to the existing counselor.
              </p>
              <p className="mt-1 text-[11px] text-warning/90">
                {crossCourse.map((m) => `${m.lead_code} · ${m.course} (${m.counselor_name})`).join('  ·  ')}
              </p>
            </div>
          )}
        </div>

        {/* footer */}
        <div className="sticky bottom-0 border-t border-hairline bg-surface px-5 py-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-ink-faint">
              Follow-up defaults to today (IST).
            </span>
            <button onClick={onClose} className="btn-secondary ml-auto">
              Cancel
            </button>
            <button onClick={() => void handleCreate()} disabled={!formOk || busy} className="btn-primary">
              {busy ? 'Creating…' : 'Create lead'}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}

function matchLabel(m: PhoneCheckResult): string {
  return `${m.lead_code} · ${m.name} (${m.status}, counselor: ${m.counselor_name})`
}
