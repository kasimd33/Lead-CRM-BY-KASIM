'use client'

import React, { useState } from 'react'
import { useStore } from '@/lib/store'
import { CSV_COLUMNS } from '@/lib/constants'
import type { LeadRow } from '@/lib/types'
import { joiningMonthLabel, sheetDate } from '@/lib/utils'
import ImportWizard from './ImportWizard'

export default function ImportExportView({ leads }: { leads: LeadRow[] }) {
  const { refreshLeads } = useStore()
  const [wizardDone, setWizardDone] = useState(0)
  const [exporting, setExporting] = useState(false)

  /* ---- .xlsx export matching the legacy master-sheet format ---- */
  async function handleExport() {
    setExporting(true)
    try {
      const XLSX = await import('xlsx')
      const sheetRows = leads.map((l) => [
        l.lead_id,
        l.name,
        l.phone,
        l.course,
        l.status,
        l.email || '',
        l.city || '',
        l.source,
        sheetDate(l.date_added),
        l.budget_told > 0 ? l.budget_told : '',
        l.joining_month ? joiningMonthLabel(l.joining_month) : '',
        sheetDate(l.last_contacted),
        sheetDate(l.follow_up_date),
        l.days_to_followup ?? '',
        l.followup_alert,
        l.remarks_history || '',
        l.language,
        l.duplicate_check,
        l.key,
        l.rank,
      ])
      const ws = XLSX.utils.aoa_to_sheet([
        CSV_COLUMNS.map((c) => c.header),
        ...sheetRows,
      ])
      ws['!cols'] = [
        { wch: 10 }, { wch: 22 }, { wch: 13 }, { wch: 16 }, { wch: 14 }, { wch: 24 },
        { wch: 12 }, { wch: 12 }, { wch: 11 }, { wch: 12 }, { wch: 12 }, { wch: 11 },
        { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 40 }, { wch: 10 }, { wch: 14 },
        { wch: 11 }, { wch: 6 },
      ]
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Leads')
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
      const blob = new Blob([out], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `syvaxia-leads-${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="p-6">
      <h2 className="text-[16px] font-semibold tracking-tight text-ink">Import / Export</h2>

      <div className="mt-4 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* import wizard */}
        <section className="rounded-lg border border-hairline bg-surface p-5">
          <h3 className="mb-1 text-[13px] font-semibold text-ink">Import leads from a spreadsheet</h3>
          <p className="mb-4 text-[12px] text-ink-soft">
            Upload any Excel or CSV file, map its columns to CRM fields, preview the result, then
            import. Columns are auto-matched by header name — “Mobile No.”, “Student Name”,
            “Fees Quoted (₹)”, “Course Interested” and similar all map automatically — and you can
            remap anything by hand.
          </p>
          <ImportWizard key={wizardDone} onDone={() => setWizardDone((n) => n + 1)} />
        </section>

        {/* export */}
        <section className="rounded-lg border border-hairline bg-surface p-5">
          <h3 className="mb-1 text-[13px] font-semibold text-ink">Export</h3>
          <p className="mb-3 text-[12px] text-ink-soft">
            Downloads an Excel (.xlsx) file in the legacy master-sheet format — same 20-column
            header sequence <span className="num font-semibold text-ink">Lead ID → rank</span> and{' '}
            <span className="num">dd-MMM-yy</span> dates, multiline Remarks / Call History included.
          </p>
          <button
            onClick={handleExport}
            disabled={leads.length === 0}
            className="btn-secondary text-[12px] font-medium text-primary disabled:opacity-50"
          >
            Export {leads.length} leads to Excel (.xlsx)
          </button>
          <div className="num mt-4 rounded-lg bg-gray-100 p-3 text-[10px] leading-relaxed text-ink-soft">
            {CSV_COLUMNS.map((c, i) => (
              <span key={c.key}>
                {i + 1}. {c.header}
                {i < CSV_COLUMNS.length - 1 && ' · '}
              </span>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
