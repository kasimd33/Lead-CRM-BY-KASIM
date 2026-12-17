'use client'

import { useEffect, useMemo, useState } from 'react'
import { X, Phone, PhoneCall, MessageCircle, Clock, Mail, StickyNote, Cog, type LucideIcon } from 'lucide-react'
import { useStore } from '@/lib/store'
import {
  LANGUAGES,
  LOSS_REASONS,
  MAJOR_CITIES,
  STATUS_STEPPER,
  TERMINAL_STATUSES,
} from '@/lib/constants'
import type { Channel, LeadRow, LeadStatus } from '@/lib/types'
import {
  cx,
  dateChips,
  formatIstDateTime,
  joiningMonthOptions,
  rpcErrorMessage,
  whatsappUrl,
} from '@/lib/utils'
import { toast } from '@/lib/toast'

const CHANNEL_ICON: Record<string, LucideIcon> = {
  Call: Phone,
  WhatsApp: MessageCircle,
  Email: Mail,
  Note: StickyNote,
  System: Cog,
}

export default function LeadDrawer({
  lead,
  onClose,
  onSwitch,
  onLogCall,
}: {
  lead: LeadRow
  onClose: () => void
  onSwitch: (id: number) => void
  onLogCall?: (lead: LeadRow) => void
}) {
  const { fetchRemarks, saveCallLog, appendRemark, assignLead, profiles, me } = useStore()
  const isAdmin = me?.profile.role === 'admin'

  /* draft state */
  const [status, setStatus] = useState<LeadStatus>(lead.status)
  const [remark, setRemark] = useState('')
  const [channel, setChannel] = useState<Channel>('Call')
  const [followUp, setFollowUp] = useState(lead.follow_up_date ?? '')
  const [budget, setBudget] = useState(String(lead.budget_told))
  const [joining, setJoining] = useState(lead.joining_month || '')
  const [language, setLanguage] = useState(lead.language)
  const [email, setEmail] = useState(lead.email)
  const [city, setCity] = useState(lead.city)
  const [lossReason, setLossReason] = useState(lead.loss_reason || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [remarks, setRemarks] = useState<{ id: number; channel: string; remark: string; created_at: string }[]>([])
  const [logPrompt, setLogPrompt] = useState(false)

  const isTerminal = TERMINAL_STATUSES.includes(status)
  const statusChanged = status !== lead.status

  /* mandatory scheduling: remark + valid next follow-up (>= today IST) for active saves */
  const todayIst = useMemo(() => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10), [])
  const followUpOk = isTerminal ? true : !!followUp && followUp >= todayIst
  const remarkOk = remark.trim().length > 0
  const enrollOk = status !== 'Enrolled' || (Number(budget) > 0 && !!joining)
  const lostOk = status !== 'Lost' || !!lossReason
  const canSave = remarkOk && followUpOk && enrollOk && lostOk && !busy

  const dirty =
    remark.trim().length > 0 ||
    status !== lead.status ||
    followUp !== (lead.follow_up_date ?? '') ||
    budget !== String(lead.budget_told) ||
    joining !== (lead.joining_month || '') ||
    language !== lead.language ||
    email !== lead.email ||
    city !== lead.city ||
    lossReason !== (lead.loss_reason || '')

  /* load history timeline */
  useEffect(() => {
    let cancelled = false
    fetchRemarks(lead.id)
      .then((rows) => {
        if (!cancelled) setRemarks(rows)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [lead.id, fetchRemarks, lead.updated_at])

  /* unsaved remark guard */
  function requestClose() {
    if (remark.trim().length > 0) {
      if (!window.confirm('You have an unsaved remark. Discard and close?')) return
    }
    onClose()
  }

  async function handleSave() {
    if (!canSave) return
    setBusy(true)
    setError(null)
    try {
      await saveCallLog(lead.id, {
        p_remark: remark.trim(),
        p_channel: channel,
        p_status: statusChanged ? status : null,
        p_follow_up_date: isTerminal ? null : followUp || null,
        p_budget_told: budget !== String(lead.budget_told) ? Number(budget) : null,
        p_joining_month: joining !== (lead.joining_month || '') ? joining || null : null,
        p_loss_reason: status === 'Lost' ? lossReason : null,
        p_language: language !== lead.language ? language : null,
        p_email: email !== lead.email ? email : null,
        p_city: city !== lead.city ? city : null,
      })
      setRemark('')
      toast.success(`${lead.lead_id} — log saved, lead re-ranked`)
    } catch (err) {
      setError(rpcErrorMessage(err))
      toast.error(rpcErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleQuickLog(text: string, ch: Channel) {
    try {
      await appendRemark(lead.id, text, ch)
      setRemarks(await fetchRemarks(lead.id))
      toast.success('Outreach logged')
    } catch (err) {
      toast.error(rpcErrorMessage(err))
    }
  }

  /* status stepper position */
  const stepperIdx = STATUS_STEPPER.findIndex((s) => s.status === status)

  return (
    <div className="fixed inset-0 z-40">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={requestClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Lead ${lead.lead_id} — ${lead.name}`}
        className="drawer-enter thin-scroll absolute right-0 top-0 flex h-full w-[520px] max-w-full flex-col overflow-y-auto border-l border-hairline bg-surface shadow-drawer"
      >
        {/* header */}
        <div className="sticky top-0 z-10 border-b border-hairline bg-surface px-5 pb-3 pt-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="num text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                {lead.lead_id} · {lead.course} · {lead.source}
              </p>
              <h2 className="mt-0.5 text-[16px] font-semibold leading-tight tracking-tight text-ink">
                {lead.name}
              </h2>
              <p className="num mt-0.5 text-[12px] text-ink-soft">
                +91 {lead.phone.replace(/(\d{5})(\d{5})/, '$1 $2')}
                {lead.email ? ` · ${lead.email}` : ''}
              </p>
            </div>
            <button
              onClick={requestClose}
              className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
              aria-label="Close (Esc)"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          {/* status stepper */}
          <ol className="flex items-center">
            {STATUS_STEPPER.map((s, i) => {
              const done = !TERMINAL_STATUSES.includes(status) && i <= stepperIdx
              const active = s.status === status
              const isLost = status === 'Lost' && i === STATUS_STEPPER.length - 1
              return (
                <li key={s.status} className="flex flex-1 items-center last:flex-none">
                  <button
                    onClick={() => {
                      setStatus(s.status)
                      if (s.status === 'Enrolled' || s.status === 'Lost') setFollowUp('')
                      else if (!followUp) setFollowUp(todayIst)
                    }}
                    aria-label={isLost ? 'Status: Lost' : `Set ${s.label}`}
                    title={isLost ? 'Status: Lost' : `Set ${s.label}`}
                    className={cx(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-medium transition-colors',
                      isLost
                        ? 'border-error bg-errorBg text-error'
                        : done || active
                          ? 'border-primary bg-primary text-white'
                          : 'border-line-strong bg-surface text-ink-faint hover:border-gray-400'
                    )}
                  >
                    {i + 1}
                  </button>
                  {i < STATUS_STEPPER.length - 1 && (
                    <div className={cx('mx-1 h-px flex-1', done ? 'bg-primary' : 'bg-hairline')} />
                  )}
                </li>
              )
            })}
          </ol>
          <div className="mt-1 flex justify-between text-[9px] font-medium uppercase tracking-wide text-ink-faint">
            {STATUS_STEPPER.map((s) => (
              <span key={s.status} className={cx(s.status === status && 'font-semibold text-primary')}>
                {s.label.split(' ')[0]}
              </span>
            ))}
          </div>
        </div>

        <div className="space-y-5 px-5 py-4">
          {error && (
            <div className="rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">
              {error}
            </div>
          )}

          {/* ---- Call & next-action logger ---- */}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold text-ink">Log a touchpoint</h3>
            <div className="mb-2 flex gap-1">
              {(['Call', 'WhatsApp', 'Email', 'Note'] as Channel[]).map((c) => (
                <button
                  key={c}
                  onClick={() => setChannel(c)}
                  className={cx(
                    'rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
                    channel === c
                      ? 'bg-primary text-white'
                      : 'bg-gray-100 text-ink-soft hover:bg-gray-200'
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
            <textarea
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              rows={3}
              placeholder={
                isTerminal
                  ? 'Closing remark (required)…'
                  : 'What happened on this touchpoint? (required)'
              }
              className="input resize-none"
            />
            {!isTerminal && (
              <div className="mt-2">
                <p className="mb-1 text-[11px] font-medium text-ink-soft">
                  Next follow-up <span className="text-error">*</span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {dateChips().map((c) => (
                    <button
                      key={c.label}
                      onClick={() => setFollowUp(c.value)}
                      className={cx(
                        'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                        followUp === c.value
                          ? 'border-primary bg-primary-soft text-primary'
                          : 'border-line-strong text-ink-soft hover:border-gray-400 hover:text-ink'
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                  <input
                    type="date"
                    value={followUp}
                    min={todayIst}
                    onChange={(e) => setFollowUp(e.target.value)}
                    className="input num ml-auto h-7 w-36"
                    aria-label="Next follow-up date"
                  />
                </div>
                {!followUpOk && (
                  <span className="mt-1 block text-[11px] font-medium text-warning">
                    {followUp
                      ? 'Follow-up date cannot be in the past.'
                      : 'A valid next follow-up date is required for active leads.'}
                  </span>
                )}
              </div>
            )}
          </section>

          {/* ---- Communication ---- */}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold text-ink">Reach out</h3>
            {onLogCall && (
              <button
                onClick={() => onLogCall(lead)}
                className="btn-primary mb-2 w-full !text-[12.5px]"
              >
                <PhoneCall size={13} strokeWidth={1.5} />
                Log call (with timer)
              </button>
            )}
            <div className="flex items-center gap-2">
              <a href={`tel:+91${lead.phone}`} className="btn-secondary flex-1">
                <Phone size={14} strokeWidth={1.5} />
                Call
              </a>
              <a
                href={whatsappUrl(lead)}
                target="_blank"
                rel="noreferrer"
                onClick={() => setLogPrompt(true)}
                className="btn-secondary flex-1"
              >
                <MessageCircle size={14} strokeWidth={1.5} />
                WhatsApp pitch ({lead.language})
              </a>
            </div>
            {logPrompt && (
              <div className="mt-2 flex items-center gap-2 rounded-md bg-successBg px-3 py-1.5 text-[12px] text-success">
                <span>WhatsApp opened. Log this outreach?</span>
                <button
                  onClick={() => {
                    void handleQuickLog('WhatsApp pitch sent (' + lead.language + ')', 'WhatsApp')
                    setLogPrompt(false)
                  }}
                  className="rounded-md bg-success px-2 py-0.5 text-[11px] font-medium text-white hover:brightness-95"
                >
                  Log it
                </button>
                <button onClick={() => setLogPrompt(false)} className="text-[11px] font-medium underline">
                  Dismiss
                </button>
              </div>
            )}
          </section>

          {/* ---- Properties panel ---- */}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold text-ink">Properties</h3>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <Field label="Status">
                <select
                  value={status}
                  onChange={(e) => {
                    const v = e.target.value as LeadStatus
                    setStatus(v)
                    if (v === 'Enrolled' || v === 'Lost') setFollowUp('')
                    else if (!followUp) setFollowUp(todayIst)
                  }}
                  className="input"
                >
                  {STATUS_STEPPER.map((s) => (
                    <option key={s.status}>{s.status}</option>
                  ))}
                  <option>Lost</option>
                </select>
              </Field>
              <Field label="Course">
                <select value={lead.course} disabled className="input">
                  <option>{lead.course}</option>
                </select>
              </Field>
              <Field label="Budget told (₹)">
                <input
                  type="number"
                  min={0}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="input num"
                  placeholder="0"
                />
              </Field>
              <Field label="Joining month">
                <select value={joining} onChange={(e) => setJoining(e.target.value)} className="input">
                  <option value="">—</option>
                  {joiningMonthOptions().map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Email">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input"
                  placeholder="optional"
                />
              </Field>
              <Field label="City">
                <input
                  list="major-cities"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="input"
                  placeholder="optional"
                />
                <datalist id="major-cities">
                  {MAJOR_CITIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label="Language">
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className="input">
                  {LANGUAGES.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </Field>
              <Field label="Owner">
                <input disabled value={lead.counselor_name} className="input" />
              </Field>
            </div>
            {status === 'Lost' && (
              <div className="mt-2.5">
                <Field label="Loss reason (required)">
                  <select value={lossReason} onChange={(e) => setLossReason(e.target.value)} className="input">
                    <option value="">Select reason…</option>
                    {LOSS_REASONS.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
          </section>

          {/* ---- Admin reassign ---- */}
          {isAdmin && (
            <section>
              <h3 className="mb-2 text-[12px] font-semibold text-ink">Assignment (admin)</h3>
              <select
                value={lead.assigned_to}
                onChange={(e) => void assignLead(lead.id, e.target.value)}
                className="input"
                aria-label="Reassign lead"
              >
                {profiles
                  .filter((p) => p.is_active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email} ({p.role})
                    </option>
                  ))}
              </select>
            </section>
          )}

          {/* ---- Immutable activity timeline ---- */}
          <section>
            <h3 className="mb-2 text-[12px] font-semibold text-ink">Activity — immutable timeline</h3>
            {remarks.length === 0 ? (
              <p className="text-[12px] text-ink-faint">No remarks logged yet.</p>
            ) : (
              <ol>
                {[...remarks].reverse().map((r, idx, arr) => {
                  const Icon = CHANNEL_ICON[r.channel] ?? StickyNote
                  return (
                    <li key={r.id} className="flex gap-2.5">
                      <div className="flex flex-col items-center">
                        <div className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-100">
                          <Icon size={11} strokeWidth={1.5} className="text-ink-soft" />
                        </div>
                        {idx < arr.length - 1 && <div className="w-px flex-1 bg-hairline" />}
                      </div>
                      <div className="min-w-0 pb-3.5">
                        <p className="num text-[10px] font-medium uppercase tracking-wide text-ink-faint">
                          {formatIstDateTime(r.created_at)} · {r.channel}
                        </p>
                        <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink">{r.remark}</p>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        </div>

        {/* footer save bar */}
        <div className="sticky bottom-0 border-t border-hairline bg-surface px-5 py-3">
          {status === 'Enrolled' && !enrollOk && (
            <p className="mb-1.5 text-[11px] font-medium text-warning">
              Enrolling requires Budget &gt; ₹0 and a Joining Month.
            </p>
          )}
          {status === 'Lost' && !lostOk && (
            <p className="mb-1.5 text-[11px] font-medium text-warning">
              Select a loss reason to mark as Lost.
            </p>
          )}
          <div className="flex items-center gap-2">
            {!remarkOk && (
              <span className="flex items-center gap-1 text-[11px] font-medium text-warning">
                <Clock size={12} strokeWidth={1.5} />
                Remark required to save
              </span>
            )}
            <button onClick={requestClose} className="btn-secondary ml-auto">
              Close
            </button>
            <button onClick={() => void handleSave()} disabled={!canSave} className="btn-primary">
              {busy ? 'Saving…' : dirty ? 'Save changes' : 'Save'}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  )
}
