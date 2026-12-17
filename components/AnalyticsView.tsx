'use client'

import { useMemo } from 'react'
import { useStore } from '@/lib/store'
import { ALERT_STYLES, COURSES, SOURCES } from '@/lib/constants'
import type { LeadRow } from '@/lib/types'
import { cx, formatInr } from '@/lib/utils'
import AdvancedStats from './AdvancedStats'

/** Analytics & SLA — compact KPIs, leads-over-time, funnel, SLA breaches. */
export default function AnalyticsView({ leads }: { leads: LeadRow[] }) {
  const { me } = useStore()
  const isAdmin = me?.profile.role === 'admin'

  const m = useMemo(() => {
    const total = leads.length
    const enrolled = leads.filter((l) => l.status === 'Enrolled')
    const lost = leads.filter((l) => l.status === 'Lost')
    const active = leads.filter((l) => l.status !== 'Enrolled' && l.status !== 'Lost')
    const breached = leads.filter((l) => l.followup_alert === 'OVERDUE')
    const dueToday = leads.filter((l) => l.followup_alert === 'TODAY')
    const revenue = enrolled.reduce((s, l) => s + l.budget_told, 0)
    const conv = total > 0 ? (enrolled.length / total) * 100 : 0

    const byCourse = COURSES.map((c) => {
      const rows = leads.filter((l) => l.course === c)
      const e = rows.filter((l) => l.status === 'Enrolled').length
      return { course: c, total: rows.length, enrolled: e, rate: rows.length ? (e / rows.length) * 100 : 0 }
    }).sort((a, b) => b.total - a.total)

    const bySource = SOURCES.map((s) => ({
      source: s,
      total: leads.filter((l) => l.source === s).length,
    })).sort((a, b) => b.total - a.total)

    const byCounselor = new Map<string, { name: string; total: number; enrolled: number; breached: number; revenue: number }>()
    for (const l of leads) {
      const key = l.assigned_to
      const entry = byCounselor.get(key) ?? {
        name: l.counselor_name,
        total: 0,
        enrolled: 0,
        breached: 0,
        revenue: 0,
      }
      entry.total++
      if (l.status === 'Enrolled') {
        entry.enrolled++
        entry.revenue += l.budget_told
      }
      if (l.followup_alert === 'OVERDUE') entry.breached++
      byCounselor.set(key, entry)
    }

    const funnel = ['New', 'Contacted', 'Demo Scheduled', 'Demo Attended', 'Negotiation', 'Enrolled'].map(
      (s) => ({ stage: s, count: leads.filter((l) => l.status === s).length })
    )

    return { total, enrolled, lost, active, breached, dueToday, revenue, conv, byCourse, bySource, byCounselor, funnel }
  }, [leads])

  const maxFunnel = Math.max(1, ...m.funnel.map((f) => f.count))

  return (
    <div className="p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[16px] font-semibold tracking-tight text-ink">Analytics &amp; SLA</h2>
        <p className="text-[12px] text-ink-faint">
          {isAdmin ? 'Global pipeline' : 'Your assigned pipeline'} · computed live in IST
        </p>
      </div>

      {/* Advanced stats: area chart, SLA goal, pipeline value, KPI row */}
      <AdvancedStats leads={leads} />

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* funnel */}
        <section className="rounded-lg border border-hairline bg-surface p-4">
          <h3 className="mb-3 text-[13px] font-semibold text-ink">Conversion funnel</h3>
          <div className="space-y-2">
            {m.funnel.map((f) => (
              <div key={f.stage} className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-[12px] text-ink-soft">{f.stage}</span>
                <div className="h-5 flex-1 overflow-hidden rounded-sm bg-gray-100">
                  <div
                    className="h-full rounded-sm bg-primary/70"
                    style={{ width: `${(f.count / maxFunnel) * 100}%` }}
                  />
                </div>
                <span className="num w-8 text-right text-[12px] font-medium text-ink">{f.count}</span>
              </div>
            ))}
          </div>
        </section>

        {/* follow-ups due today */}
        <section className="rounded-lg border border-hairline bg-surface p-4">
          <h3 className="mb-3 text-[13px] font-semibold text-ink">
            Follow-ups due today <span className="num font-normal text-ink-faint">({m.dueToday.length})</span>
          </h3>
          {m.dueToday.length === 0 ? (
            <p className="text-[12px] text-ink-faint">Nothing due today — queue is clear.</p>
          ) : (
            <ul className="divide-y divide-hairline">
              {m.dueToday.slice(0, 8).map((l) => (
                <li key={l.id} className="flex items-center justify-between py-2 text-[13px]">
                  <span className="truncate">
                    <span className="num font-medium text-ink">{l.lead_id}</span>{' '}
                    {l.name}
                    <span className="text-ink-faint"> · {l.course}</span>
                  </span>
                  <span className={cx('badge', ALERT_STYLES.TODAY)}>today</span>
                </li>
              ))}
            </ul>
          )}
          {m.breached.length > 0 && (
            <>
              <h3 className="mb-2 mt-4 text-[13px] font-semibold text-ink">
                SLA breaches — overdue <span className="num font-normal text-error">({m.breached.length})</span>
              </h3>
              <ul className="divide-y divide-hairline">
                {m.breached.slice(0, 5).map((l) => (
                  <li key={l.id} className="flex items-center justify-between py-2 text-[13px]">
                    <span className="truncate">
                      <span className="num font-medium text-ink">{l.lead_id}</span> {l.name}
                    </span>
                    <span className={cx('badge', ALERT_STYLES.OVERDUE)}>
                      <span className="num">{l.days_to_followup}d</span> overdue
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {/* sources + counselor leaderboard */}
        <section className="rounded-lg border border-hairline bg-surface p-4">
          <h3 className="mb-3 text-[13px] font-semibold text-ink">Lead sources</h3>
          <div className="flex flex-wrap gap-1.5">
            {m.bySource.map((s) => (
              <span key={s.source} className="badge bg-gray-100 text-ink-soft">
                {s.source} <b className="num font-semibold text-ink">{s.total}</b>
              </span>
            ))}
          </div>

          {isAdmin && m.byCounselor.size > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-[13px] font-semibold text-ink">Counselor leaderboard</h3>
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-[11px] text-ink-faint">
                    <th className="pb-1 text-left font-medium">Counselor</th>
                    <th className="pb-1 text-right font-medium">Leads</th>
                    <th className="pb-1 text-right font-medium">Enrolled</th>
                    <th className="pb-1 text-right font-medium">SLA breach</th>
                    <th className="pb-1 text-right font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {[...m.byCounselor.values()]
                    .sort((a, b) => b.enrolled - a.enrolled || b.total - a.total)
                    .map((c) => (
                      <tr key={c.name} className="border-t border-hairline">
                        <td className="py-1.5 font-medium text-ink">{c.name}</td>
                        <td className="num py-1.5 text-right">{c.total}</td>
                        <td className="num py-1.5 text-right text-success">{c.enrolled}</td>
                        <td className={cx('num py-1.5 text-right font-medium', c.breached > 0 ? 'text-error' : 'text-ink-faint')}>
                          {c.breached}
                        </td>
                        <td className="num py-1.5 text-right">{formatInr(c.revenue)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}

          <h3 className="mb-2 mt-5 text-[13px] font-semibold text-ink">Course performance</h3>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[11px] text-ink-faint">
                <th className="pb-1 text-left font-medium">Course</th>
                <th className="pb-1 text-right font-medium">Leads</th>
                <th className="pb-1 text-right font-medium">Enrolled</th>
                <th className="pb-1 text-right font-medium">Conv.</th>
              </tr>
            </thead>
            <tbody>
              {m.byCourse.slice(0, 6).map((c) => (
                <tr key={c.course} className="border-t border-hairline">
                  <td className="py-1.5 font-medium text-ink">{c.course}</td>
                  <td className="num py-1.5 text-right">{c.total}</td>
                  <td className="num py-1.5 text-right">{c.enrolled}</td>
                  <td className="num py-1.5 text-right font-medium text-success">{c.rate.toFixed(0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  )
}
