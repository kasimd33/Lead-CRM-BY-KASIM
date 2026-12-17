'use client'

import React, { useMemo, useRef, useState } from 'react'
import { ClipboardPaste, Download, X } from 'lucide-react'
import { useStore } from '@/lib/store'
import { COURSES } from '@/lib/constants'
import {
  parseBudget,
  parseCourse,
  parseDate,
  parsePhone,
  titleCase,
  sanitizeCell,
} from '@/lib/import-parser'
import { cn, downloadCsv, rpcErrorMessage, toCsv } from '@/lib/utils'
import { toast } from '@/lib/toast'

/* ── sheet definition: the admin's requested columns ───────────────────── */
interface SheetCol {
  key: string
  label: string
  hint?: string
  /** fields the backend actually accepts */
  input?: 'name' | 'phone' | 'email' | 'course' | 'budget' | 'followUp' | 'owner'
}

const COLS: SheetCol[] = [
  { key: 'leadId', label: 'Lead ID', hint: 'auto' },
  { key: 'name', label: 'Name', hint: 'required', input: 'name' },
  { key: 'phone', label: 'Phone', hint: '10-digit · required', input: 'phone' },
  { key: 'email', label: 'Email', input: 'email' },
  { key: 'status', label: 'Status', hint: 'auto — starts as New' },
  { key: 'course', label: 'Course', input: 'course' },
  { key: 'budget', label: 'Budget (₹)', input: 'budget' },
  { key: 'followUp', label: 'Follow-up date', input: 'followUp' },
  { key: 'lastActivity', label: 'Last activity', hint: 'auto' },
  { key: 'owner', label: 'Owner', hint: 'admin — name match', input: 'owner' },
]

const COL_COUNT = COLS.length
const INITIAL_ROWS = 25
const ROW_BATCH = 25
const CONCURRENCY = 8

interface RowResult {
  row: number
  name: string
  phone: string
  status: 'created' | 'duplicate' | 'cross_course' | 'error'
  detail: string
  raw: string[]
}

export default function BulkPasteGrid({ onClose }: { onClose: () => void }) {
  const { createLead, profiles, me, refreshLeads } = useStore()
  const isAdmin = me?.profile.role === 'admin'

  const [cells, setCells] = useState<string[][]>(() =>
    Array.from({ length: INITIAL_ROWS }, () => Array.from({ length: COL_COUNT }, () => ''))
  )
  const [defaultCourse, setDefaultCourse] = useState('SAP ABAP')
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [results, setResults] = useState<RowResult[] | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const cancelRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const filledRows = useMemo(
    () => cells.filter((r) => r.some((c) => c.trim() !== '')).length,
    [cells]
  )

  function setCell(r: number, c: number, v: string) {
    setCells((prev) => {
      const next = prev.map((row) => row.slice())
      next[r]![c] = v
      return next
    })
  }

  function addRows(n: number = ROW_BATCH) {
    setCells((prev) => [
      ...prev,
      ...Array.from({ length: n }, () => Array.from({ length: COL_COUNT }, () => '')),
    ])
  }

  /* ── Excel-style paste: fill from the focused cell, expanding as needed ── */
  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    const cellEl = (e.target as HTMLElement).closest('[data-cell]') as HTMLElement | null
    if (!cellEl) return
    const startR = Number(cellEl.dataset.row)
    const startC = Number(cellEl.dataset.col)

    const lines = text.replace(/\r\n?$/g, '').split(/\r?\n/)
    const grid = lines.map((l) => l.split('\t'))
    // single plain value → let the input handle it normally
    if (grid.length === 1 && grid[0]!.length === 1) return
    e.preventDefault()

    const need = startR + grid.length
    setCells((prev) => {
      let next = prev
      if (need > next.length) {
        next = [
          ...next,
          ...Array.from({ length: need - next.length }, () =>
            Array.from({ length: COL_COUNT }, () => '')
          ),
        ]
      }
      next = next.map((row) => row.slice())
      grid.forEach((line, ri) => {
        line.forEach((value, ci) => {
          const rr = startR + ri
          const cc = startC + ci
          if (rr < next.length && cc < COL_COUNT) next[rr]![cc] = value.trim()
        })
      })
      return next
    })
    toast.info(`${grid.length} row${grid.length === 1 ? '' : 's'} pasted`)
  }

  /* ── owner matching (admin) ── */
  function matchOwner(raw: string): string | null {
    if (!isAdmin || !raw.trim()) return null
    const s = raw.trim().toLowerCase()
    const active = profiles.filter((p) => p.is_active)
    return (
      active.find((p) => p.full_name.toLowerCase() === s)?.id ??
      active.find((p) => p.email.toLowerCase() === s)?.id ??
      (s.length >= 3
        ? active.find((p) => p.full_name.toLowerCase().includes(s))?.id ?? null
        : null)
    )
  }

  /* ── import: attempt every non-blank row, report per row ── */
  async function runImport() {
    const filled = cells
      .map((r, i) => ({ cells: r, sheetRow: i + 1 }))
      .filter((r) => r.cells.some((c) => c.trim() !== ''))
    if (filled.length === 0) return

    setImporting(true)
    setCancelled(false)
    cancelRef.current = false
    setProgress({ done: 0, total: filled.length })
    const out: RowResult[] = []
    let cursor = 0

    async function worker() {
      while (cursor < filled.length && !cancelRef.current) {
        const i = cursor++
        const { cells: line, sheetRow } = filled[i]!
        const name = titleCase(line[1] ?? '')
        const phone = parsePhone(line[2] ?? '') ?? ''
        const base = { row: sheetRow, name, phone, raw: line }

        // unrestricted: attempt every row that has both required fields;
        // anything else is reported honestly instead of blocking the batch
        if (!name || name.length < 2) {
          out.push({ ...base, status: 'error', detail: 'Name missing or shorter than 2 characters — row not stored' })
        } else if (!phone) {
          out.push({
            ...base,
            status: 'error',
            detail: line[2]?.trim()
              ? `"${line[2]!.trim()}" is not a valid 10-digit Indian mobile — row not stored`
              : 'Phone is empty — the CRM cannot store a lead without one',
          })
        } else {
          const course = parseCourse(line[5] ?? '') ?? defaultCourse
          const followUp = parseDate(line[7] ?? '')
          const payload: Record<string, unknown> = {
            p_name: name,
            p_phone: phone,
            p_course: course,
            p_source: 'Bulk Import',
            p_email: (line[3] ?? '').trim().toLowerCase() || null,
            p_city: null,
            p_budget_told: parseBudget(line[6] ?? ''),
            p_joining_month: null,
            p_language: 'English',
            p_assigned_to: matchOwner(line[9] ?? ''),
            p_remark: sanitizeCell((line[8] ?? '').trim()) || 'Added via bulk paste',
          }
          if (followUp) payload.p_follow_up_date = followUp
          try {
            const res = await createLead(payload)
            if (res.result === 'created') {
              out.push({ ...base, status: 'created', detail: res.lead_code })
            } else if (res.result === 'cross_course') {
              out.push({ ...base, status: 'cross_course', detail: `${res.lead_code} — cross-course, routed to existing counselor` })
            } else {
              out.push({ ...base, status: 'duplicate', detail: `${res.lead_code} — duplicate (phone + course already exist)` })
            }
          } catch (err) {
            out.push({ ...base, status: 'error', detail: rpcErrorMessage(err) })
          }
        }
        if (i % 5 === 0 || i === filled.length - 1) {
          setProgress({ done: Math.min(cursor, filled.length), total: filled.length })
          await new Promise((r2) => setTimeout(r2, 0))
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, filled.length) }, () => worker()))
    setResults(out)
    setImporting(false)
    await refreshLeads()
  }

  function downloadErrors() {
    if (!results) return
    const rows = results
      .filter((r) => r.status === 'error' || r.status === 'duplicate')
      .map((r) => ({
        row: r.row,
        name: r.raw[1] ?? '',
        phone: r.raw[2] ?? '',
        reason: r.detail,
      }))
    if (rows.length === 0) return
    downloadCsv(
      'bulk-add-errors.csv',
      toCsv(rows as unknown as Record<string, unknown>[], [
        { key: 'row', header: 'Sheet row' },
        { key: 'name', header: 'Name (as entered)' },
        { key: 'phone', header: 'Phone (as entered)' },
        { key: 'reason', header: 'Reason' },
      ])
    )
  }

  const imported = results?.filter((r) => r.status === 'created').length ?? 0
  const crossRouted = results?.filter((r) => r.status === 'cross_course').length ?? 0
  const dupCount = results?.filter((r) => r.status === 'duplicate').length ?? 0
  const errored = results?.filter((r) => r.status === 'error').length ?? 0
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <div className="fixed inset-0 z-50">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={importing ? undefined : onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add multiple leads"
        className="drawer-enter absolute inset-y-0 right-0 flex w-[min(1100px,calc(100vw-40px))] flex-col border-l border-hairline bg-surface shadow-drawer max-sm:inset-0 max-sm:w-full"
      >
        {/* header */}
        <div className="flex items-start justify-between border-b border-hairline px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold tracking-tight text-ink">Add multiple leads</h2>
            <p className="mt-0.5 text-[12px] text-ink-soft">
              Paste rows straight from Excel — click the first cell and press Ctrl+V. Blank rows are
              skipped; Lead ID, Status and Last activity are assigned automatically.
            </p>
          </div>
          <button
            onClick={importing ? undefined : onClose}
            aria-label="Close"
            className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        {/* toolbar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-hairline px-5 py-2.5">
          <span className="flex items-center gap-1.5 text-[12px] text-ink-soft">
            <ClipboardPaste size={14} strokeWidth={1.5} />
            Paste anywhere — columns line up with the headers below
          </span>
          <span className="num text-[12px] text-ink-faint">{filledRows} filled / {cells.length} rows</span>
          <label className="ml-auto flex items-center gap-1.5 text-[12px]">
            <span className="text-ink-soft">Default course for unrecognized values:</span>
            <select
              className="input h-7 !w-auto text-[12px]"
              value={defaultCourse}
              onChange={(e) => setDefaultCourse(e.target.value)}
              disabled={importing}
            >
              {COURSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <button className="btn-ghost h-7 text-[12px]" onClick={() => addRows()} disabled={importing}>
            + Add {ROW_BATCH} rows
          </button>
        </div>

        {/* the sheet */}
        <div ref={scrollRef} className="thin-scroll min-h-0 flex-1 overflow-auto bg-surface" onPaste={handlePaste}>
          <table className="w-full border-separate border-spacing-0 text-[12.5px]">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 w-10 border-b border-r border-hairline bg-gray-100 px-2 py-1.5 text-[10px] font-medium text-ink-faint">
                  #
                </th>
                {COLS.map((c) => (
                  <th
                    key={c.key}
                    className="sticky top-0 z-10 border-b border-hairline bg-gray-100 px-2 py-1.5 text-left"
                  >
                    <span className="text-[11px] font-semibold text-ink">{c.label}</span>
                    {c.hint && <span className="block text-[9px] font-normal leading-tight text-ink-faint">{c.hint}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cells.map((row, r) => {
                const blank = row.every((c) => c.trim() === '')
                return (
                  <tr key={r} className={cn('group', blank && 'opacity-60')}>
                    <td
                      className={cn(
                        'sticky left-0 z-10 border-b border-r border-hairline bg-gray-100 px-2 text-center text-[10px] text-ink-faint',
                        !blank && 'bg-gray-100'
                      )}
                    >
                      {r + 1}
                    </td>
                    {row.map((value, c) => (
                      <td key={c} className="border-b border-hairline p-0">
                        <input
                          data-cell=""
                          data-row={r}
                          data-col={c}
                          value={value}
                          disabled={importing}
                          onChange={(e) => setCell(r, c, e.target.value)}
                          aria-label={`Row ${r + 1} ${COLS[c]!.label}`}
                          className={cn(
                            'h-9 w-full min-w-[110px] bg-surface px-2 text-[12.5px] text-ink outline-none transition-colors placeholder:text-ink-faint/50 focus:bg-primary-soft/60 focus:ring-2 focus:ring-inset focus:ring-primary/40',
                            (c === 1 || c === 2) && 'font-medium',
                            importRequired(c) && value.trim() === '' && 'bg-transparent'
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* footer */}
        <div className="border-t border-hairline px-5 py-3">
          {importing ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px] font-medium text-ink">
                <span>
                  Adding… {progress.done} of {progress.total}
                </span>
                <span className="num">{pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
              </div>
              <button
                className="btn-ghost text-[12px]"
                onClick={() => {
                  cancelRef.current = true
                  setCancelled(true)
                }}
              >
                Cancel remaining rows
              </button>
            </div>
          ) : results ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="badge bg-successBg text-success num">{imported} added</span>
                {crossRouted > 0 && <span className="badge bg-infoBg text-info num">{crossRouted} cross-course routed</span>}
                {dupCount > 0 && <span className="badge bg-warningBg text-warning num">{dupCount} duplicates</span>}
                {errored > 0 && <span className="badge bg-errorBg text-error num">{errored} not stored</span>}
                {cancelled && <span className="text-[11px] text-ink-faint">cancelled early</span>}
              </div>
              <div className="thin-scroll max-h-48 overflow-auto rounded-lg border border-hairline">
                <table className="w-full text-[12px]">
                  <tbody>
                    {results.map((r, i) => (
                      <tr key={`${r.row}-${i}`} className="border-b border-hairline last:border-b-0">
                        <td className="num px-2.5 py-1.5 text-ink-faint">#{r.row}</td>
                        <td className="px-2.5 py-1.5 font-medium">{r.name || '—'}</td>
                        <td className="num px-2.5 py-1.5">{r.phone || '—'}</td>
                        <td className="px-2.5 py-1.5">
                          <span
                            className={cn(
                              'font-medium',
                              r.status === 'created' ? 'text-success'
                                : r.status === 'duplicate' ? 'text-warning'
                                : r.status === 'cross_course' ? 'text-primary'
                                : 'text-error'
                            )}
                          >
                            {r.status === 'created' ? 'Added'
                              : r.status === 'duplicate' ? 'Duplicate'
                              : r.status === 'cross_course' ? 'Routed'
                              : 'Not stored'}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-ink-soft">{r.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(errored > 0 || dupCount > 0) && (
                <button onClick={downloadErrors} className="btn-secondary text-[12px]">
                  <Download size={13} strokeWidth={1.5} />
                  Download error report (CSV)
                </button>
              )}
              <div className="flex gap-2">
                <button
                  className="btn-secondary text-[12px]"
                  onClick={() => {
                    setResults(null)
                    setCells(Array.from({ length: INITIAL_ROWS }, () => Array.from({ length: COL_COUNT }, () => '')))
                  }}
                >
                  Add more leads
                </button>
                <button className="btn-primary text-[12px]" onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-ink-faint">
                Blank rows are skipped automatically · every stored lead appears in All Leads
              </span>
              <button className="btn-primary ml-auto text-[12px]" onClick={() => void runImport()} disabled={importing || filledRows === 0}>
                {filledRows === 0 ? 'Paste leads to enable' : `Add ${filledRows} lead${filledRows === 1 ? '' : 's'}`}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* Name and Phone are what the backend requires; highlight empties subtly */
function importRequired(col: number): boolean {
  return col === 1 || col === 2
}
