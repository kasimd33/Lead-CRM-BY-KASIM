'use client'

import { useMemo, useState } from 'react'
import { GripVertical, MessageCircle } from 'lucide-react'
import { useStore } from '@/lib/store'
import { STATUSES, STATUS_STYLES } from '@/lib/constants'
import type { LeadRow } from '@/lib/types'
import { cx, formatInr, whatsappUrl } from '@/lib/utils'
import { toast } from '@/lib/toast'

/** Kanban Pipeline — drag cards between stages; admin sees all, counselor sees own. */
export default function PipelineBoard({
  leads,
  onOpenLead,
}: {
  leads: LeadRow[]
  onOpenLead: (id: number) => void
}) {
  const { assignLead, profiles, me, refreshLeads } = useStore()
  const isAdmin = me?.profile.role === 'admin'
  const [dragId, setDragId] = useState<number | null>(null)
  const [overCol, setOverCol] = useState<string | null>(null)

  const byStatus = useMemo(() => {
    const map = new Map<string, LeadRow[]>()
    for (const s of STATUSES) map.set(s, [])
    for (const l of leads) map.get(l.status)?.push(l)
    for (const s of STATUSES) map.get(s)!.sort((a, b) => b.budget_told - a.budget_told)
    return map
  }, [leads])

  function ageDays(lead: LeadRow): number {
    const then = new Date(lead.date_added).getTime()
    if (Number.isNaN(then)) return 0
    return Math.max(0, Math.floor((Date.now() - then) / 86400000))
  }

  async function drop(status: string) {
    setOverCol(null)
    if (dragId === null) return
    const lead = leads.find((l) => l.id === dragId)
    setDragId(null)
    if (!lead || lead.status === status) return

    // Kanban moves run through the same enforced RPC path.
    try {
      const { insforge } = await import('@/lib/insforge')
      const payload: Record<string, unknown> = {
        p_lead_id: lead.id,
        p_remark: `Status moved to ${status} via Pipeline`,
        p_channel: 'Note',
        p_status: status,
      }
      if (status === 'Lost') payload.p_loss_reason = lead.loss_reason || 'Other'
      if (status === 'Enrolled') {
        payload.p_budget_told = lead.budget_told
        payload.p_joining_month = lead.joining_month || 'Undecided'
      }
      const { error: err } = await insforge.database.rpc('save_call_log', payload)
      if (err) throw err
      await refreshLeads()
      toast.success(`${lead.lead_id} moved to ${status}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Move failed')
    }
  }

  return (
    <div className="flex h-full flex-col p-6">
      <div className="mb-3 flex shrink-0 items-center gap-3">
        <h2 className="text-[16px] font-semibold tracking-tight text-ink">Pipeline</h2>
        <span className="num text-[13px] text-ink-faint">{leads.length} leads</span>
        <span className="text-[12px] text-ink-faint">
          Drag cards between stages — moves are logged as notes.
        </span>
      </div>

      <div className="thin-scroll flex min-h-0 flex-1 gap-3 overflow-x-auto">
        {STATUSES.map((status) => {
          const rows = byStatus.get(status)!
          const total = rows.reduce((s, l) => s + l.budget_told, 0)
          const style = STATUS_STYLES[status as keyof typeof STATUS_STYLES]
          return (
            <div
              key={status}
              onDragOver={(e) => {
                e.preventDefault()
                setOverCol(status)
              }}
              onDragLeave={() => setOverCol(null)}
              onDrop={() => void drop(status)}
              className={cx(
                'flex w-60 shrink-0 flex-col rounded-lg border transition-colors',
                overCol === status ? 'border-primary bg-primary-soft/40' : 'border-hairline bg-gray-100/50'
              )}
            >
              <div className="flex items-center gap-1.5 border-b border-hairline px-2.5 py-2">
                <span className={cx('badge', style)}>{status}</span>
                <span className="num text-[11px] text-ink-faint">{rows.length}</span>
                <span className="num ml-auto text-[11px] font-medium text-ink-soft">
                  {total > 0 ? formatInr(total) : ''}
                </span>
              </div>
              <div className="thin-scroll flex-1 space-y-1.5 overflow-y-auto p-1.5">
                {rows.map((l) => (
                  <div
                    key={l.id}
                    draggable
                    onDragStart={() => setDragId(l.id)}
                    onClick={() => onOpenLead(l.id)}
                    className="group cursor-pointer rounded-md border border-hairline bg-surface px-2 py-2 transition-colors hover:border-line-strong"
                  >
                    <div className="flex items-center gap-1">
                      <GripVertical
                        size={12}
                        strokeWidth={1.5}
                        className="shrink-0 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100"
                      />
                      <span className="num text-[10px] font-medium text-ink-faint">{l.lead_id}</span>
                      <span className="num ml-auto text-[11px] font-medium text-ink">
                        {l.budget_told > 0 ? formatInr(l.budget_told) : '—'}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate pl-4 text-[12.5px] font-medium leading-tight text-ink">
                      {l.name}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5 pl-4">
                      <span className="truncate text-[11px] text-ink-faint">{l.course}</span>
                      <span className="text-[10px] text-ink-faint">·</span>
                      <span className="num text-[10px] text-ink-faint">{ageDays(l)}d old</span>
                      <a
                        href={whatsappUrl(l)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`WhatsApp ${l.name}`}
                        className="ml-auto text-ink-faint transition-colors hover:text-ink"
                      >
                        <MessageCircle size={12} strokeWidth={1.5} />
                      </a>
                    </div>
                    {isAdmin && (
                      <select
                        value={l.assigned_to}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          e.stopPropagation()
                          void assignLead(l.id, e.target.value)
                        }}
                        aria-label={`Reassign ${l.name}`}
                        className="mt-1.5 w-full rounded border border-hairline bg-surface px-1 py-0.5 text-[10px] text-ink-soft"
                      >
                        {profiles
                          .filter((p) => p.is_active)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.full_name || p.email}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                ))}
                {rows.length === 0 && (
                  <p className="px-1 py-2 text-[11px] text-ink-faint">Drop leads here</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
