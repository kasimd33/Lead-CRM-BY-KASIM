'use client'

/* Admin call-reports dashboard — every counsellor's activity with filters,
 * drill-down, trend, data-quality flags, CSV export and per-counsellor
 * settings. All admin RPCs hard-guard on is_admin() server-side.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Download,
  RefreshCw,
  Settings2,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  PhoneCall,
  UserX,
  X,
} from 'lucide-react'
import { insforge } from '@/lib/insforge'
import { useStore } from '@/lib/store'
import {
  FLAG_LABEL,
  FLAG_STYLES,
  OUTCOME_LABEL,
  OUTCOME_STYLES,
} from '@/lib/constants'
import type {
  AdminCallsOverview,
  AdminCallsList,
  CallFlag,
  CallLog,
  CounselorCallRow,
  TrendPoint,
} from '@/lib/types'
import {
  cx,
  downloadCsv,
  formatClock,
  formatIstDateTime,
  formatTalkTime,
  istToday,
  relativeTime,
  rpcErrorMessage,
  toCsv,
} from '@/lib/utils'
import { toast } from '@/lib/toast'
import type { CallLeadRef } from './CallLogDrawer'

type RangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'custom'

const TREND_COLORS = ['#2563eb', '#0d9488', '#b45309', '#7c3aed', '#dc2626', '#475569']

function rangeDates(key: RangeKey): { from: string; to: string } {
  const today = istToday()
  if (key === 'today') return { from: today, to: today }
  if (key === 'yesterday') {
    const y = new Date(new Date(today + 'T00:00:00Z').getTime() - 86400000).toISOString().slice(0, 10)
    return { from: y, to: y }
  }
  if (key === 'week') {
    const d = new Date(today + 'T00:00:00Z')
    const dow = (d.getUTCDay() + 6) % 7 // Monday = 0
    const from = new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10)
    return { from, to: today }
  }
  if (key === 'month') return { from: today.slice(0, 8) + '01', to: today }
  return { from: today, to: today }
}

const RANGE_LABEL: Record<RangeKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
  custom: 'Custom',
}

export default function AdminCallsView({
  onOpenLead,
  onLogCall,
}: {
  onOpenLead: (id: number) => void
  onLogCall: (lead: CallLeadRef) => void
}) {
  const { profiles, refreshProfiles } = useStore()
  const [range, setRange] = useState<RangeKey>('today')
  const [custom, setCustom] = useState(rangeDates('today'))
  const [counsellorId, setCounsellorId] = useState('')
  const [overview, setOverview] = useState<AdminCallsOverview | null>(null)
  const [list, setList] = useState<AdminCallsList | null>(null)
  const [flags, setFlags] = useState<CallFlag[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [drill, setDrill] = useState<CounselorCallRow | null>(null)
  const [settingsFor, setSettingsFor] = useState<CounselorCallRow | null>(null)
  const [showFlags, setShowFlags] = useState(true)

  const { from, to } = range === 'custom' ? custom : rangeDates(range)
  const counselors = useMemo(
    () => profiles.filter((p) => p.role === 'counselor'),
    [profiles]
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const args = { p_from: from, p_to: to, p_counsellor_id: counsellorId || null }
      const [ov, ls, fl] = await Promise.all([
        insforge.database.rpc('admin_calls_overview', args),
        insforge.database.rpc('admin_calls_list', { ...args, p_limit: 1000, p_offset: 0 }),
        insforge.database.rpc('admin_call_flags', { p_from: from, p_to: to }),
      ])
      if (ov.error) throw ov.error
      if (ls.error) throw ls.error
      if (fl.error) throw fl.error
      setOverview(ov.data as unknown as AdminCallsOverview)
      setList(ls.data as unknown as AdminCallsList)
      setFlags(((fl.data as { flags?: CallFlag[] })?.flags ?? []) as CallFlag[])
    } catch (err) {
      setError(rpcErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [from, to, counsellorId])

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

  const rows = overview?.rows ?? []

  /* zero calls on the selected end day = inactive (11:00 rule is a hint) */
  const inactiveToday = useMemo(() => {
    if (to !== istToday()) return []
    return rows.filter((r) => r.calls === 0)
  }, [rows, to])

  const drillLogs = useMemo(
    () => (drill ? (list?.rows ?? []).filter((r) => r.counsellor_id === drill.counsellor_id) : []),
    [drill, list]
  )

  function exportCsv() {
    if (!list || list.rows.length === 0) {
      toast.info('Nothing to export for this filter.')
      return
    }
    const csv = toCsv(list.rows as unknown as Record<string, unknown>[], [
      { key: 'lead_code', header: 'Lead ID' },
      { key: 'lead_name', header: 'Lead Name' },
      { key: 'course', header: 'Course' },
      { key: 'phone', header: 'Phone' },
      { key: 'counsellor_name', header: 'Counsellor' },
      { key: 'direction', header: 'Direction' },
      { key: 'outcome', header: 'Outcome' },
      { key: 'started_at', header: 'Started At (UTC)' },
      { key: 'duration_sec', header: 'Duration (sec)' },
      { key: 'notes', header: 'Notes' },
      { key: 'next_follow_up', header: 'Next Follow-up (UTC)' },
      { key: 'source', header: 'Source' },
      { key: 'created_at', header: 'Logged At (UTC)' },
    ])
    downloadCsv(`call-logs_${from}_${to}.csv`, csv)
    toast.success(`Exported ${list.rows.length} call logs`)
  }

  return (
    <div className="mx-auto max-w-[1200px] px-5 py-4">
      {/* ---- filters ---- */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-hairline bg-surface p-0.5">
          {(Object.keys(RANGE_LABEL) as RangeKey[]).map((k) => (
            <button
              key={k}
              onClick={() => setRange(k)}
              className={cx(
                'rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
                range === k ? 'bg-primary text-white' : 'text-ink-soft hover:bg-gray-100'
              )}
            >
              {RANGE_LABEL[k]}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <span className="flex items-center gap-1.5">
            <input
              type="date"
              value={custom.from}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
              className="input num h-8 w-36"
              aria-label="From date"
            />
            <span className="text-[12px] text-ink-faint">→</span>
            <input
              type="date"
              value={custom.to}
              min={custom.from}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
              className="input num h-8 w-36"
              aria-label="To date"
            />
          </span>
        )}
        <select
          value={counsellorId}
          onChange={(e) => setCounsellorId(e.target.value)}
          className="input h-8 w-48"
          aria-label="Filter by counsellor"
        >
          <option value="">All counsellors</option>
          {counselors.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name || c.email}
            </option>
          ))}
        </select>
        <span className="text-[11px] text-ink-faint">{from === to ? from : `${from} → ${to}`} · IST</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={exportCsv} className="btn-secondary !px-2" title="Export filtered logs to CSV">
            <Download size={14} strokeWidth={1.5} />
            CSV
          </button>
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

      {/* ---- counsellor summary table ---- */}
      {loading ? (
        <div className="space-y-1.5" aria-hidden>
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded-md bg-gray-200/70" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState text="No counsellors found." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead>
              <tr className="border-b border-hairline text-left text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Counsellor</th>
                <th className="px-3 py-2 text-right font-medium">Calls</th>
                <th className="px-3 py-2 text-right font-medium">Answered</th>
                <th className="px-3 py-2 text-right font-medium">Talk time</th>
                <th className="px-3 py-2 text-right font-medium">Avg</th>
                <th className="px-3 py-2 font-medium">Last activity</th>
                <th className="px-3 py-2 font-medium">Target</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const pct = r.target_sec > 0 ? Math.round((r.talk_time_sec / r.target_sec) * 100) : 0
                const answerPct = r.calls > 0 ? Math.round((r.answered / r.calls) * 100) : 0
                return (
                  <tr
                    key={r.counsellor_id}
                    onClick={() => setDrill(r === drill ? null : r)}
                    className={cx(
                      'cursor-pointer border-b border-hairline transition-colors last:border-0 hover:bg-gray-100/50',
                      drill?.counsellor_id === r.counsellor_id && 'bg-primary-soft/30',
                      !r.is_active && 'opacity-60'
                    )}
                  >
                    <td className="num px-3 py-2 text-ink-faint">{i + 1}</td>
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-1.5 font-medium text-ink">
                        {drill?.counsellor_id === r.counsellor_id ? (
                          <ChevronDown size={13} strokeWidth={1.5} className="text-ink-faint" />
                        ) : (
                          <ChevronRight size={13} strokeWidth={1.5} className="text-ink-faint" />
                        )}
                        {r.full_name || r.email}
                        {!r.is_active && <span className="badge bg-gray-100 text-ink-soft">inactive</span>}
                      </span>
                    </td>
                    <td className="num px-3 py-2 text-right text-ink">{r.calls}</td>
                    <td className="num px-3 py-2 text-right text-ink-soft">
                      {r.answered} <span className="text-ink-faint">({answerPct}%)</span>
                    </td>
                    <td className="num px-3 py-2 text-right font-medium text-ink">{formatTalkTime(r.talk_time_sec)}</td>
                    <td className="num px-3 py-2 text-right text-ink-soft">{formatClock(r.avg_sec)}</td>
                    <td className="px-3 py-2 text-ink-soft">{r.last_activity ? relativeTime(r.last_activity) : '—'}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                          <div
                            className={cx('h-full rounded-full', pct >= 100 ? 'bg-success' : 'bg-primary')}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <span className={cx('num text-[11px]', pct >= 100 ? 'text-success' : 'text-ink-soft')}>
                          {pct}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          setSettingsFor(r)
                        }}
                        className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-200 hover:text-ink"
                        title="Target & edit window"
                        aria-label={`Settings for ${r.full_name || r.email}`}
                      >
                        <Settings2 size={13} strokeWidth={1.5} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- inactive today ---- */}
      {!loading && inactiveToday.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warningBg/60 px-3 py-2 text-[12px] text-warning">
          <UserX size={14} strokeWidth={1.5} />
          <span className="font-semibold">No calls yet today:</span>
          {inactiveToday.map((r) => (
            <button
              key={r.counsellor_id}
              onClick={() => setDrill(r)}
              className="rounded-md bg-surface px-1.5 py-0.5 font-medium ring-1 ring-inset ring-warning/25 hover:underline"
            >
              {r.full_name || r.email}
            </button>
          ))}
          <span className="text-[11px] text-warning/80">(11:00 AM check-in rule)</span>
        </div>
      )}

      {/* ---- drill-down ---- */}
      {drill && (
        <DrillDown
          row={drill}
          logs={drillLogs}
          trend={overview?.trend.filter((t) => t.counsellor_id === drill.counsellor_id) ?? []}
          flags={flags ?? []}
          onClose={() => setDrill(null)}
          onOpenLead={onOpenLead}
          onLogCall={onLogCall}
        />
      )}

      {/* ---- trend + flags ---- */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-[12px] font-semibold text-ink">Talk-time trend per day</h3>
          <TrendChart trend={overview?.trend ?? []} loading={loading} />
        </section>
        <section>
          <button
            onClick={() => setShowFlags((s) => !s)}
            className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-ink"
          >
            <AlertTriangle size={13} strokeWidth={1.5} className="text-warning" />
            Data-quality flags
            <span className="badge bg-warningBg text-warning">{flags?.length ?? 0}</span>
            <span className="flex-1" />
            {showFlags ? <ChevronDown size={13} className="text-ink-faint" /> : <ChevronRight size={13} className="text-ink-faint" />}
          </button>
          {showFlags &&
            (loading ? (
              <div className="h-24 animate-pulse rounded-md bg-gray-200/70" aria-hidden />
            ) : (flags?.length ?? 0) === 0 ? (
              <EmptyState text="No anomalies in this range." />
            ) : (
              <ul className="thin-scroll max-h-64 divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline bg-surface">
                {flags!.slice(0, 100).map((f, i) => (
                  <li key={`${f.type}-${f.call_id ?? f.lead_id}-${i}`} className="flex items-start gap-2 px-3 py-2">
                    <span className={cx('badge mt-0.5 shrink-0', FLAG_STYLES[f.type])}>{FLAG_LABEL[f.type]}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] text-ink">
                        <span className="font-medium">{f.counsellor_name}</span>
                        {' · '}
                        {f.lead_code}
                        {f.lead_name ? ` (${f.lead_name})` : ''}
                      </p>
                      <p className="num text-[11px] text-ink-faint">
                        {f.detail}
                        {f.started_at ? ` · ${formatIstDateTime(f.started_at)}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ))}
        </section>
      </div>

      {settingsFor && (
        <SettingsModal
          row={settingsFor}
          onClose={() => setSettingsFor(null)}
          onSaved={() => {
            setSettingsFor(null)
            void load()
          }}
        />
      )}
    </div>
  )
}

/* ---------- Drill-down: one counsellor ---------- */
function DrillDown({
  row,
  logs,
  trend,
  flags,
  onClose,
  onOpenLead,
  onLogCall,
}: {
  row: CounselorCallRow
  logs: AdminCallsList['rows']
  trend: TrendPoint[]
  flags: CallFlag[]
  onClose: () => void
  onOpenLead: (id: number) => void
  onLogCall: (lead: CallLeadRef) => void
}) {
  const outcomeCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of logs) m.set(l.outcome, (m.get(l.outcome) ?? 0) + 1)
    return [...m.entries()]
  }, [logs])

  const perLead = useMemo(() => {
    const m = new Map<number, { name: string; code: string; calls: number; talk: number }>()
    for (const l of logs) {
      const key = l.lead_id ?? -l.id
      const cur = m.get(key) ?? { name: l.lead_name, code: l.lead_code, calls: 0, talk: 0 }
      cur.calls += 1
      cur.talk += l.duration_sec
      m.set(key, cur)
    }
    return [...m.entries()].sort((a, b) => b[1].talk - a[1].talk)
  }, [logs])

  const myFlags = flags.filter((f) => f.counsellor_id === row.counsellor_id)
  const maxDay = Math.max(60, ...trend.map((t) => t.talk_time_sec))

  return (
    <section className="mt-4 rounded-lg border border-hairline bg-surface p-4 animate-fade-up">
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-[13px] font-semibold text-ink">{row.full_name || row.email}</h3>
        <span className="text-[11px] text-ink-faint">
          {row.calls} calls · {formatTalkTime(row.talk_time_sec)} talk time · target{' '}
          {formatTalkTime(row.target_sec)}
        </span>
        <button
          onClick={onClose}
          className="ml-auto rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
          aria-label="Close drill-down"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* call list */}
        <div className="lg:col-span-2">
          <h4 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Call list</h4>
          {logs.length === 0 ? (
            <EmptyState text="No calls in this range." />
          ) : (
            <ul className="thin-scroll max-h-56 divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline">
              {logs.map((l) => (
                <li key={l.id} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
                  <button
                    onClick={() => l.lead_id && onOpenLead(l.lead_id)}
                    className="min-w-0 flex-1 truncate text-left font-medium text-ink hover:text-primary hover:underline"
                  >
                    {l.lead_name} <span className="num text-[10.5px] text-ink-faint">{l.lead_code}</span>
                  </button>
                  <span className="num text-[11px] text-ink-faint">{formatIstDateTime(l.started_at)}</span>
                  <span className="num w-12 text-right tabular-nums text-ink-soft">{formatClock(l.duration_sec)}</span>
                  <span className={cx('badge shrink-0', OUTCOME_STYLES[l.outcome])}>{OUTCOME_LABEL[l.outcome]}</span>
                </li>
              ))}
            </ul>
          )}

          {/* per-lead history */}
          <h4 className="mb-1.5 mt-3 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Per-lead history</h4>
          <ul className="divide-y divide-hairline rounded-lg border border-hairline">
            {perLead.map(([id, v]) => (
              <li key={id} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
                <button
                  onClick={() => id > 0 && onOpenLead(id)}
                  className="min-w-0 flex-1 truncate text-left font-medium text-ink hover:text-primary hover:underline"
                >
                  {v.name} <span className="num text-[10.5px] text-ink-faint">{v.code}</span>
                </button>
                <span className="num text-[11px] text-ink-soft">{v.calls} calls</span>
                <span className="num text-[11px] font-medium text-ink">{formatTalkTime(v.talk)}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* outcome breakdown + daily chart + quick log */}
        <div>
          <h4 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Outcome breakdown</h4>
          <ul className="space-y-1">
            {outcomeCounts.map(([o, n]) => (
              <li key={o} className="flex items-center gap-2 text-[12.5px]">
                <span className={cx('badge w-full max-w-[130px] justify-center', OUTCOME_STYLES[o as CallLog['outcome']])}>
                  {OUTCOME_LABEL[o as CallLog['outcome']]}
                </span>
                <span className="num font-medium text-ink">{n}</span>
              </li>
            ))}
            {outcomeCounts.length === 0 && <li className="text-[12px] text-ink-faint">No calls.</li>}
          </ul>

          <h4 className="mb-1.5 mt-3 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Daily talk time</h4>
          <div className="flex h-20 items-end gap-1">
            {trend.map((t) => (
              <div
                key={t.day}
                className="flex-1 rounded-t bg-primary"
                style={{ height: `${Math.max(t.talk_time_sec > 0 ? 6 : 2, Math.round((t.talk_time_sec / maxDay) * 100))}%` }}
                title={`${t.day?.slice(0, 10)} — ${formatTalkTime(t.talk_time_sec)}`}
              />
            ))}
          </div>
          {trend.length > 0 && (
            <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
              <span className="num">{trend[0]!.day?.slice(5, 10)}</span>
              <span className="num">{trend[trend.length - 1]!.day?.slice(5, 10)}</span>
            </div>
          )}

          {myFlags.length > 0 && (
            <>
              <h4 className="mb-1.5 mt-3 text-[11px] font-medium uppercase tracking-wide text-ink-faint">Flags</h4>
              <ul className="space-y-1">
                {myFlags.slice(0, 5).map((f, i) => (
                  <li key={i} className="flex items-center gap-1.5 text-[11.5px]">
                    <span className={cx('badge shrink-0', FLAG_STYLES[f.type])}>{FLAG_LABEL[f.type]}</span>
                    <span className="num truncate text-ink-faint">{f.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

/* ---------- Stacked trend chart: talk time per day per counsellor ---------- */
function TrendChart({ trend, loading }: { trend: TrendPoint[]; loading: boolean }) {
  const days = useMemo(() => {
    const map = new Map<string, TrendPoint[]>()
    for (const t of trend) {
      const arr = map.get(t.day) ?? []
      arr.push(t)
      map.set(t.day, arr)
    }
    return [...map.entries()]
  }, [trend])

  const names = useMemo(() => {
    const seen: { id: string; name: string }[] = []
    for (const t of trend) {
      if (!seen.some((s) => s.id === t.counsellor_id)) seen.push({ id: t.counsellor_id, name: t.full_name })
    }
    return seen
  }, [trend])

  const maxDay = Math.max(60, ...trend.map((t) => t.talk_time_sec))

  if (loading) return <div className="h-40 animate-pulse rounded-md bg-gray-200/70" aria-hidden />
  if (days.length === 0) return <EmptyState text="No activity in this range." />

  return (
    <div className="rounded-lg border border-hairline bg-surface px-4 py-3">
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
        {names.map((n, i) => (
          <span key={n.id} className="flex items-center gap-1.5 text-[11px] text-ink-soft">
            <span className="h-2 w-2 rounded-sm" style={{ background: TREND_COLORS[i % TREND_COLORS.length] }} />
            {n.name}
          </span>
        ))}
      </div>
      <div className="thin-scroll flex h-32 items-end gap-2 overflow-x-auto pb-1">
        {days.map(([day, points]) => (
          <div key={day} className="flex min-w-[36px] flex-1 flex-col items-center gap-1" title={day}>
            <div className="flex h-full w-full flex-col-reverse overflow-hidden rounded-t">
              {points.map((p, i) => (
                <div
                  key={p.counsellor_id}
                  style={{
                    background: TREND_COLORS[i % TREND_COLORS.length],
                    height: `${(p.talk_time_sec / maxDay) * 100}%`,
                    opacity: p.talk_time_sec > 0 ? 1 : 0.15,
                  }}
                  title={`${p.full_name} — ${formatTalkTime(p.talk_time_sec)}`}
                />
              ))}
            </div>
            <span className="num shrink-0 text-[9.5px] text-ink-faint">{day?.slice(5, 10)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ---------- Settings modal: target + edit window ---------- */
function SettingsModal({
  row,
  onClose,
  onSaved,
}: {
  row: CounselorCallRow
  onClose: () => void
  onSaved: () => void
}) {
  const [targetHh, setTargetHh] = useState(String(Math.round(row.target_sec / 3600)))
  const [targetMm, setTargetMm] = useState(String(Math.round((row.target_sec % 3600) / 60)))
  const [editWindowH, setEditWindowH] = useState('24')
  const [busy, setBusy] = useState(false)
  const { refreshProfiles } = useStore()

  useEffect(() => {
    // fetch the counsellor's actual current edit window
    insforge.database
      .from('counselor_call_settings')
      .select('daily_target_sec,edit_window_sec')
      .eq('user_id', row.counsellor_id)
      .limit(1)
      .then(({ data }) => {
        const s = (data as { daily_target_sec: number; edit_window_sec: number }[] | null)?.[0]
        if (s) {
          setEditWindowH(String(Math.round(s.edit_window_sec / 3600)))
          setTargetHh(String(Math.floor(s.daily_target_sec / 3600)))
          setTargetMm(String(Math.round((s.daily_target_sec % 3600) / 60)))
        }
      })
  }, [row.counsellor_id])

  async function save() {
    const targetSec = Number(targetHh) * 3600 + Number(targetMm) * 60
    const windowSec = Number(editWindowH) * 3600
    if (!Number.isFinite(targetSec) || targetSec < 300 || targetSec > 43200) {
      toast.error('Daily target must be between 5 minutes and 12 hours.')
      return
    }
    if (!Number.isFinite(windowSec) || windowSec < 1 || windowSec > 168) {
      toast.error('Edit window must be between 1 and 168 hours.')
      return
    }
    setBusy(true)
    try {
      const { error: err } = await insforge.database.rpc('admin_set_call_settings', {
        p_user_id: row.counsellor_id,
        p_daily_target_sec: targetSec,
        p_edit_window_sec: windowSec * 3600,
      })
      if (err) throw err
      toast.success(`Settings saved for ${row.full_name || row.email}`)
      await refreshProfiles()
      onSaved()
    } catch (err) {
      toast.error(rpcErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70]">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Counsellor call settings"
        className="absolute left-1/2 top-1/2 w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-hairline bg-surface p-5 shadow-modal animate-fade-up"
      >
        <h3 className="text-[14px] font-semibold text-ink">Call settings — {row.full_name || row.email}</h3>
        <div className="mt-3 space-y-3">
          <div>
            <span className="label">Daily talk-time target</span>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={12}
                value={targetHh}
                onChange={(e) => setTargetHh(e.target.value)}
                className="input num w-16"
                aria-label="Target hours"
              />
              <span className="text-[12px] text-ink-faint">h</span>
              <input
                type="number"
                min={0}
                max={59}
                value={targetMm}
                onChange={(e) => setTargetMm(e.target.value)}
                className="input num w-16"
                aria-label="Target minutes"
              />
              <span className="text-[12px] text-ink-faint">m</span>
            </div>
          </div>
          <div>
            <span className="label">Log edit window (hours)</span>
            <input
              type="number"
              min={1}
              max={168}
              value={editWindowH}
              onChange={(e) => setEditWindowH(e.target.value)}
              className="input num w-24"
            />
            <p className="mt-1 text-[11px] text-ink-faint">
              Counsellors can edit/delete their own logs within this window after logging.
            </p>
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-4 py-6 text-ink-faint">
      <PhoneCall size={15} strokeWidth={1.5} />
      <span className="text-[12.5px]">{text}</span>
    </div>
  )
}
