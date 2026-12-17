'use client'

/* Counsellor call dashboard — own data only (server scopes every query by
 * auth.uid()). Date selector, KPI strip, daily target progress, today's
 * calls with edit/delete inside the window, follow-ups due/overdue, and a
 * 7-day talk-time chart.
 */

import { useCallback, useEffect, useState } from 'react'
import { PhoneCall, Pencil, Trash2, Phone, RefreshCw } from 'lucide-react'
import { insforge } from '@/lib/insforge'
import { useStore } from '@/lib/store'
import { OUTCOME_LABEL, OUTCOME_STYLES } from '@/lib/constants'
import type { CallLog, CallSummary, FollowupLead } from '@/lib/types'
import {
  cx,
  formatClock,
  formatIstDateTime,
  formatTalkTime,
  istToday,
  rpcErrorMessage,
} from '@/lib/utils'
import { toast } from '@/lib/toast'
import { ConfirmModal } from './ui'
import type { CallLeadRef } from './CallLogDrawer'

function fetchSummary(date: string) {
  return insforge.database
    .rpc('my_call_summary', { p_date: date })
    .then(({ data, error: err }) => {
      if (err) throw err
      return data as unknown as CallSummary
    })
}

export default function CallsView({
  onOpenLead,
  onLogCall,
  onEditCall,
}: {
  onOpenLead: (id: number) => void
  onLogCall: (lead: CallLeadRef) => void
  onEditCall: (log: CallLog) => void
}) {
  const { deleteCallLog } = useStore()
  const [date, setDate] = useState(istToday())
  const [summary, setSummary] = useState<CallSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<CallLog | null>(null)
  const editWindowSec = summary?.edit_window_sec ?? 86400

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setSummary(await fetchSummary(date))
    } catch (err) {
      setError(rpcErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [date])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    function onChanged() {
      void load()
    }
    window.addEventListener('calls-changed', onChanged)
    return () => window.removeEventListener('calls-changed', onChanged)
  }, [load])

  function withinWindow(log: CallLog): boolean {
    return Date.now() < new Date(log.created_at).getTime() + editWindowSec * 1000
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await deleteCallLog(deleting.id)
      toast.success('Call log deleted')
      window.dispatchEvent(new Event('calls-changed'))
    } catch (err) {
      toast.error(rpcErrorMessage(err))
    } finally {
      setDeleting(null)
    }
  }

  const targetPct =
    summary && summary.target_sec > 0
      ? Math.min(100, Math.round((summary.talk_time_sec / summary.target_sec) * 100))
      : 0

  const weekMax = summary ? Math.max(60, ...summary.week.map((d) => d.talk_time_sec)) : 60

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-4">
      {/* header row: date selector */}
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-[14px] font-semibold tracking-tight text-ink">My call activity</h2>
        <span className="text-[11px] text-ink-faint">Times in IST</span>
        <div className="ml-auto flex items-center gap-2">
          <input
            type="date"
            value={date}
            max={istToday()}
            onChange={(e) => setDate(e.target.value)}
            className="input num h-8 w-40"
            aria-label="Report date"
          />
          <button
            onClick={() => void load()}
            className="btn-secondary !px-2"
            title="Refresh"
            aria-label="Refresh"
          >
            <RefreshCw size={14} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">
          {error}
        </div>
      )}

      {/* KPI strip */}
      <div className="mb-3 grid grid-cols-2 divide-x divide-hairline rounded-lg border border-hairline bg-surface md:grid-cols-4">
        <Kpi label="Talk time" value={loading ? '…' : formatTalkTime(summary?.talk_time_sec)} sub="today" />
        <Kpi label="Calls made" value={loading ? '…' : String(summary?.calls ?? 0)} sub="logged" />
        <Kpi label="Answered" value={loading ? '…' : String(summary?.answered ?? 0)} sub="connected" />
        <Kpi label="Avg duration" value={loading ? '…' : formatTalkTime(summary?.avg_sec)} sub="per call" />
      </div>

      {/* target progress */}
      <div className="mb-4 rounded-lg border border-hairline bg-surface px-4 py-3">
        <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
          <span className="font-medium text-ink">
            Daily target — {formatTalkTime(summary?.talk_time_sec)} of{' '}
            {formatTalkTime(summary?.target_sec)}
          </span>
          <span className={cx('num font-semibold', targetPct >= 100 ? 'text-success' : 'text-ink-soft')}>
            {targetPct}%
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuenow={targetPct} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={cx('h-full rounded-full transition-all', targetPct >= 100 ? 'bg-success' : 'bg-primary')}
            style={{ width: `${targetPct}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {/* today's calls */}
        <section className="lg:col-span-3">
          <h3 className="mb-2 text-[12px] font-semibold text-ink">Calls on {date}</h3>
          {loading ? (
            <SkeletonRows rows={4} />
          ) : (summary?.today_calls.length ?? 0) === 0 ? (
            <EmptyState
              icon={<PhoneCall size={16} strokeWidth={1.5} />}
              text="No calls logged on this day. Open a lead and press Start call."
            />
          ) : (
            <div className="overflow-hidden rounded-lg border border-hairline bg-surface">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-hairline text-left text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                    <th className="px-3 py-2 font-medium">Lead</th>
                    <th className="px-3 py-2 font-medium">Time</th>
                    <th className="px-3 py-2 font-medium">Duration</th>
                    <th className="px-3 py-2 font-medium">Outcome</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {summary!.today_calls.map((c) => (
                    <tr key={c.id} className="border-b border-hairline last:border-0 hover:bg-gray-100/50">
                      <td className="px-3 py-2">
                        <button
                          onClick={() => c.lead_id && onOpenLead(c.lead_id)}
                          className="truncate font-medium text-ink hover:text-primary hover:underline"
                          title={c.lead_name}
                        >
                          {c.lead_name}
                        </button>
                        <span className="num ml-1.5 text-[11px] text-ink-faint">{c.lead_code}</span>
                      </td>
                      <td className="num px-3 py-2 text-ink-soft">{formatIstDateTime(c.started_at).slice(-5)}</td>
                      <td className="num px-3 py-2 tabular-nums text-ink-soft">{formatClock(c.duration_sec)}</td>
                      <td className="px-3 py-2">
                        <span className={cx('badge', OUTCOME_STYLES[c.outcome])}>{OUTCOME_LABEL[c.outcome]}</span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {withinWindow(c) && (
                          <span className="flex justify-end gap-1">
                            <button
                              onClick={() => onEditCall(c)}
                              className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-200 hover:text-ink"
                              title="Edit (inside the edit window)"
                              aria-label={`Edit call for ${c.lead_name}`}
                            >
                              <Pencil size={13} strokeWidth={1.5} />
                            </button>
                            <button
                              onClick={() => setDeleting(c)}
                              className="rounded-md p-1 text-ink-faint transition-colors hover:bg-errorBg hover:text-error"
                              title="Delete (inside the edit window)"
                              aria-label={`Delete call for ${c.lead_name}`}
                            >
                              <Trash2 size={13} strokeWidth={1.5} />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 7-day chart */}
          <h3 className="mb-2 mt-5 text-[12px] font-semibold text-ink">Last 7 days — talk time</h3>
          <div className="rounded-lg border border-hairline bg-surface px-4 py-3">
            {loading ? (
              <div className="flex h-24 items-end gap-2">
                {[...Array(7)].map((_, i) => (
                  <div key={i} className="flex-1 animate-pulse rounded-t bg-gray-200" style={{ height: `${20 + ((i * 13) % 50)}%` }} />
                ))}
              </div>
            ) : (
              <div className="flex h-24 items-end gap-2">
                {(summary?.week ?? []).map((d) => {
                  const pct = Math.round((d.talk_time_sec / weekMax) * 100)
                  const isSel = d.day?.slice(0, 10) === date
                  return (
                    <div key={d.day} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                      <span className="num text-[10px] font-medium text-ink-faint">
                        {d.talk_time_sec > 0 ? formatTalkTime(d.talk_time_sec) : ''}
                      </span>
                      <div
                        className={cx('w-full rounded-t transition-all', isSel ? 'bg-primary' : 'bg-primary-soft')}
                        style={{ height: `${Math.max(d.talk_time_sec > 0 ? 6 : 2, pct)}%` }}
                        title={`${d.day?.slice(0, 10)} — ${formatTalkTime(d.talk_time_sec)}`}
                      />
                      <span className={cx('text-[10px]', isSel ? 'font-semibold text-ink' : 'text-ink-faint')}>
                        {new Date(d.day).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* follow-ups */}
        <section className="lg:col-span-2">
          <FollowupsBlock
            title="Overdue follow-ups"
            rows={loading ? null : summary?.followups_overdue ?? []}
            tone="text-error"
            onOpenLead={onOpenLead}
            onLogCall={onLogCall}
          />
          <div className="h-4" />
          <FollowupsBlock
            title="Due today"
            rows={loading ? null : summary?.followups_due ?? []}
            tone="text-warning"
            onOpenLead={onOpenLead}
            onLogCall={onLogCall}
          />
        </section>
      </div>

      <ConfirmModal
        open={!!deleting}
        title="Delete call log?"
        message={
          deleting
            ? `The ${OUTCOME_LABEL[deleting.outcome].toLowerCase()} call on ${deleting.lead_name ?? 'this lead'} (${formatClock(deleting.duration_sec)}) will be removed and audited.`
            : ''
        }
        confirmLabel="Delete log"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}

/* ---------- Follow-ups panel ---------- */
function FollowupsBlock({
  title,
  rows,
  tone,
  onOpenLead,
  onLogCall,
}: {
  title: string
  rows: FollowupLead[] | null
  tone: string
  onOpenLead: (id: number) => void
  onLogCall: (lead: CallLeadRef) => void
}) {
  return (
    <div>
      <h3 className={cx('mb-2 text-[12px] font-semibold', tone)}>{title}</h3>
      {rows === null ? (
        <SkeletonRows rows={3} />
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-hairline bg-surface px-3 py-2.5 text-[12px] text-ink-faint">
          Nothing here — all clear.
        </p>
      ) : (
        <ul className="divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-surface">
          {rows.map((l) => (
            <li key={l.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <button
                  onClick={() => onOpenLead(l.id)}
                  className="block max-w-full truncate text-[13px] font-medium text-ink hover:text-primary hover:underline"
                >
                  {l.name}
                </button>
                <p className="num text-[11px] text-ink-faint">
                  {l.lead_code} · {l.course} · {l.follow_up_date}
                </p>
              </div>
              <button
                onClick={() => onLogCall(l)}
                className="btn-secondary shrink-0 !px-2 !py-1 !text-[11.5px]"
                title={`Log a call for ${l.name}`}
              >
                <Phone size={12} strokeWidth={1.5} />
                Log call
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---------- Shared bits ---------- */
function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="px-4 py-3">
      <p className="text-[11px] font-medium text-ink-faint">{label}</p>
      <p className="num mt-0.5 flex items-baseline gap-1.5">
        <span className="num text-[16px] font-semibold leading-none text-ink">{value}</span>
        <span className="text-[11px] text-ink-faint">{sub}</span>
      </p>
    </div>
  )
}

function SkeletonRows({ rows }: { rows: number }) {
  return (
    <div className="space-y-1.5" aria-hidden>
      {[...Array(rows)].map((_, i) => (
        <div key={i} className="h-8 animate-pulse rounded-md bg-gray-200/70" />
      ))}
    </div>
  )
}

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-4 py-6 text-ink-faint">
      {icon}
      <span className="text-[12.5px]">{text}</span>
    </div>
  )
}
