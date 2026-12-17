'use client'

import React, { useMemo, useRef } from 'react'
import { cn } from '@/lib/utils'
import { ClippedAreaChart, type ChartPoint } from '@/components/ui/advanced-stats-utils/charts'
import { TimelineAnimation } from '@/components/ui/advanced-stats-utils/timeline-animation'
import { istToday } from '@/lib/utils'
import type { LeadRow } from '@/lib/types'

/** ₹ compact: crore / lakh, Indian convention. */
function inrCompact(n: number): string {
  if (n >= 1_00_00_000) return `₹${(n / 1_00_00_000).toFixed(1)}Cr`
  if (n >= 1_00_000) return `₹${(n / 1_00_000).toFixed(1)}L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}

function dayLabel(d: Date): string {
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' })
}

export default function AdvancedStats({ leads }: { leads: LeadRow[] }) {
  const timelineRef = useRef<HTMLDivElement>(null)

  const s = useMemo(() => {
    const today = istToday()
    const thisKey = today.slice(0, 7)
    const d0 = new Date(today + 'T00:00:00Z')
    const prev = new Date(d0)
    prev.setUTCMonth(prev.getUTCMonth() - 1)
    const prevKey = prev.toISOString().slice(0, 7)
    const monthOf = (iso: string | null | undefined) => (iso || '').slice(0, 7)

    const addedThis = leads.filter((l) => monthOf(l.date_added) === thisKey).length
    const addedPrev = leads.filter((l) => monthOf(l.date_added) === prevKey).length
    const enrolled = leads.filter((l) => l.status === 'Enrolled')
    const enrolledThis = enrolled.filter((l) => monthOf(l.date_added) === thisKey).length
    const enrolledPrev = enrolled.filter((l) => monthOf(l.date_added) === prevKey).length
    const active = leads.filter((l) => l.status !== 'Enrolled' && l.status !== 'Lost')
    const breached = leads.filter((l) => l.followup_alert === 'OVERDUE')
    const onTrack = active.length > 0 ? Math.round(((active.length - breached.length) / active.length) * 100) : 100
    const conv = leads.length > 0 ? (enrolled.length / leads.length) * 100 : 0
    const pipeline = active.reduce((sum, l) => sum + l.budget_told, 0)

    /* % delta helper — null when there is no prior-month history */
    const delta = (a: number, b: number): number | null => (b === 0 ? null : ((a - b) / b) * 100)

    /* leads added per day, last 14 days */
    const chart: ChartPoint[] = []
    for (let i = 13; i >= 0; i--) {
      const day = new Date(d0)
      day.setUTCDate(day.getUTCDate() - i)
      const key = day.toISOString().slice(0, 10)
      chart.push({ label: dayLabel(day), value: leads.filter((l) => (l.date_added || '').slice(0, 10) === key).length })
    }

    return {
      addedThis,
      addedDelta: delta(addedThis, addedPrev),
      enrolledThis,
      enrolledDelta: delta(enrolledThis, enrolledPrev),
      conv,
      convDelta: delta(conv, leads.length > 0 ? (enrolledPrev / Math.max(1, addedPrev)) * 100 : 0),
      breached: breached.length,
      onTrack,
      pipeline,
      chart,
    }
  }, [leads])

  const kpis = [
    {
      label: 'New leads',
      value: String(s.addedThis),
      change: s.addedDelta !== null ? `${s.addedDelta >= 0 ? '+' : '−'}${Math.abs(s.addedDelta).toFixed(1)}%` : null,
      context: 'this month',
      good: (s.addedDelta ?? 0) >= 0,
    },
    {
      label: 'Enrolled',
      value: String(s.enrolledThis),
      change: s.enrolledDelta !== null ? `${s.enrolledDelta >= 0 ? '+' : '−'}${Math.abs(s.enrolledDelta).toFixed(1)}%` : null,
      context: 'this month',
      good: (s.enrolledDelta ?? 0) >= 0,
    },
    {
      label: 'Conversion',
      value: `${s.conv.toFixed(1)}%`,
      change: s.convDelta !== null ? `${s.convDelta >= 0 ? '+' : '−'}${Math.abs(s.convDelta).toFixed(1)} pt` : null,
      context: 'all time',
      good: (s.convDelta ?? 0) >= 0,
    },
    {
      label: 'SLA breaches',
      value: String(s.breached),
      change: null,
      context: 'overdue now',
      good: s.breached === 0,
    },
  ]

  return (
    <section ref={timelineRef} className="flex flex-col gap-6 py-2">
      <div className="mx-auto w-full max-w-6xl">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Chart */}
          <TimelineAnimation
            animationNum={1}
            timelineRef={timelineRef}
            className="lg:col-span-2 p-6 rounded-2xl bg-zinc-50 border border-zinc-200"
          >
            <div className="mb-4 flex items-baseline justify-between">
              <div>
                <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900">Leads added</h3>
                <p className="text-[12px] text-zinc-500">Last 14 days · {s.chart.reduce((a, b) => a + b.value, 0)} total</p>
              </div>
              <p className="text-[13px] font-medium text-zinc-700">
                Pipeline <span className="num font-semibold text-zinc-900">{inrCompact(s.pipeline)}</span>
              </p>
            </div>
            <ClippedAreaChart data={s.chart} height={240} ariaLabel="Leads added per day, last 14 days" />
          </TimelineAnimation>

          {/* Breakdown */}
          <div className="flex flex-col gap-4">
            <TimelineAnimation
              animationNum={2}
              timelineRef={timelineRef}
              className="p-6 rounded-2xl h-full bg-zinc-900 text-white flex flex-col justify-between shadow-lg"
            >
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500 mb-2">Primary Goal</p>
                <h4 className="text-lg font-bold tracking-tight">Follow-up SLA</h4>
              </div>
              <div className="mt-8">
                <div className="flex justify-between items-end mb-2">
                  <span className="text-3xl font-semibold tracking-tighter num">{s.onTrack}%</span>
                  <span className="text-xs font-medium text-zinc-400 mb-1">Target: 90%</span>
                </div>
                <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div className={cn('h-full rounded-full transition-all duration-1000', s.onTrack >= 90 ? 'bg-emerald-400' : 'bg-white')} style={{ width: `${s.onTrack}%` }} />
                </div>
                <p className="mt-2 text-[11px] text-zinc-500">
                  {s.onTrack >= 90 ? 'Active leads are on track.' : `${s.breached} active lead${s.breached === 1 ? '' : 's'} past due date.`}
                </p>
              </div>
            </TimelineAnimation>

            <TimelineAnimation
              animationNum={3}
              timelineRef={timelineRef}
              className="p-6 rounded-2xl h-full bg-zinc-50 border border-zinc-200"
            >
              <div className="flex items-center gap-3 mb-3">
                <div className="size-8 rounded-lg bg-white flex items-center justify-center border border-zinc-200">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="#3E63DD" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 8C15 9.65685 13.6569 11 12 11C10.3431 11 9 9.65685 9 8C9 6.34315 10.3431 5 12 5C13.6569 5 15 6.34315 15 8Z" />
                    <path d="M16 4C17.6569 4 19 5.34315 19 7C19 8.22309 18.2681 9.27523 17.2183 9.7423" />
                    <path d="M13.7143 14H10.2857C7.91876 14 5.99998 15.9188 5.99998 18.2857C5.99998 19.2325 6.76749 20 7.71426 20H16.2857C17.2325 20 18 19.2325 18 18.2857C18 15.9188 16.0812 14 13.7143 14Z" />
                    <path d="M17.7143 13C20.0812 13 22 14.9188 22 17.2857C22 18.2325 21.2325 19 20.2857 19" />
                    <path d="M8 4C6.34315 4 5 5.34315 5 7C5 8.22309 5.73193 9.27523 6.78168 9.7423" />
                    <path d="M3.71429 19C2.76751 19 2 18.2325 2 17.2857C2 14.9188 3.91878 13 6.28571 13" />
                  </svg>
                </div>
                <h4 className="font-bold text-zinc-900 text-[14px]">Pipeline value</h4>
              </div>
              <p className="text-sm text-zinc-500">
                <span className="font-semibold text-zinc-900">{inrCompact(s.pipeline)}</span>{' '}
                told across {s.chart.length ? `${activeCount(leads)} active lead${activeCount(leads) === 1 ? '' : 's'}` : '—'}, waiting to convert.
              </p>
            </TimelineAnimation>
          </div>
        </div>

        {/* KPI Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-6">
          {kpis.map((kpi, index) => (
            <TimelineAnimation
              animationNum={4 + index}
              timelineRef={timelineRef}
              key={kpi.label}
              className={cn(
                'p-5 rounded-2xl border bg-zinc-50 border-zinc-200 transition-colors',
                kpi.good ? 'hover:border-emerald-400 hover:bg-emerald-50' : 'hover:border-rose-400 hover:bg-rose-50'
              )}
            >
              <p className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest mb-2">{kpi.label}</p>
              <div className="flex items-baseline justify-between gap-2">
                <p className="num text-[22px] font-semibold text-zinc-900 tracking-tighter">{kpi.value}</p>
                {kpi.change ? (
                  <span
                    className={cn(
                      'text-xs font-bold px-1.5 py-0.5 rounded',
                      kpi.good ? 'text-emerald-600 bg-emerald-50' : 'text-rose-600 bg-rose-50'
                    )}
                  >
                    {kpi.change}
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-zinc-400">{kpi.context}</span>
                )}
              </div>
            </TimelineAnimation>
          ))}
        </div>
      </div>
    </section>
  )
}

function activeCount(leads: LeadRow[]): number {
  return leads.filter((l) => l.status !== 'Enrolled' && l.status !== 'Lost').length
}
