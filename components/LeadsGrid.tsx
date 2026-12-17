'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table'
import { Search, Phone, MessageCircle, PhoneCall, Pencil, Trash2, ChevronDown, ChevronUp, ChevronsUpDown, ChevronLeft, ChevronRight, Columns3, X, SlidersHorizontal, Download, CalendarDays } from 'lucide-react'
import { useStore } from '@/lib/store'
import { ALERT_STYLES, CSV_COLUMNS, COURSES, SOURCES, STATUSES, STATUS_STYLES } from '@/lib/constants'
import type { Alert, LeadRow } from '@/lib/types'
import type { GridFilter } from './Workspace'
import { cx, istDateOf, istToday, downloadCsv, formatInr, shortDate, relativeTime, whatsappUrl } from '@/lib/utils'
import { ConfirmModal } from './ui'
import { toast } from '@/lib/toast'

const col = createColumnHelper<LeadRow>()

const ALERT_CHIPS: { label: string; value: Alert | null }[] = [
  { label: 'All', value: null },
  { label: 'Overdue', value: 'OVERDUE' },
  { label: 'Due today', value: 'TODAY' },
  { label: 'Upcoming', value: 'UPCOMING' },
  { label: 'On track', value: 'ON TRACK' },
  { label: 'Enrolled', value: 'CLOSED' },
]

export default function LeadsGrid({
  leads,
  filter,
  onFilter,
  isAdmin,
  onOpenLead,
  onLogCall,
  onCreate,
  queueMode,
  onExitQueue,
}: {
  leads: LeadRow[]
  filter: GridFilter
  onFilter: (f: GridFilter) => void
  isAdmin: boolean
  onOpenLead: (id: number) => void
  onLogCall?: (lead: LeadRow) => void
  onCreate?: () => void
  queueMode?: boolean
  onExitQueue?: () => void
}) {
  const { leads: allLeads, loading, deleteLeads, refreshLeads } = useStore()
  const [showFilters, setShowFilters] = useState(false)
  const [pillCourse, setPillCourse] = useState<string | null>(null)
  const [pillStatus, setPillStatus] = useState<string | null>(null)
  const [pillSource, setPillSource] = useState<string | null>(null)
  const [sorting, setSorting] = useState<SortingState>([])
  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({
    email: false,
    city: false,
    source: false,
    date_added: false,
    joining_month: false,
    language: false,
    duplicate_check: false,
    key: false,
    rank: false,
    remarks_history: false,
    followup_alert: false,
  })
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [dateFilter, setDateFilter] = useState<{ field: DateField; value: string } | null>(null)
  const [calOpen, setCalOpen] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [deleting, setDeleting] = useState<LeadRow | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [bulkDeleteBusy, setBulkDeleteBusy] = useState(false)

  useEffect(() => setSelected(new Set()), [queueMode, filter.alert, filter.search, pillCourse, pillStatus, pillSource, dateFilter])

  const filtered = useMemo(() => {
    let rows = queueMode ? leads : allLeads
    if (!queueMode) {
      if (filter.alert) rows = rows.filter((l) => l.followup_alert === filter.alert)
      if (pillCourse) rows = rows.filter((l) => l.course === pillCourse)
      if (pillStatus) rows = rows.filter((l) => l.status === pillStatus)
      if (pillSource) rows = rows.filter((l) => l.source === pillSource)
      if (dateFilter) {
        rows = rows.filter((l) => {
          const iso =
            dateFilter.field === 'follow_up_date'
              ? (l.follow_up_date ?? '').slice(0, 10)
              : istDateOf(l.date_added)
          return iso === dateFilter.value
        })
      }
    }
    const q = queueMode ? '' : filter.search.trim().toLowerCase()
    if (q) {
      const digits = q.replace(/\D/g, '')
      rows = rows.filter(
        (l) =>
          l.name.toLowerCase().includes(q) ||
          (!!digits && l.phone.includes(digits)) ||
          l.lead_id.toLowerCase().includes(q) ||
          l.course.toLowerCase().includes(q) ||
          l.city.toLowerCase().includes(q) ||
          l.email.toLowerCase().includes(q)
      )
    }
    return rows
  }, [queueMode, leads, allLeads, filter, pillCourse, pillStatus, pillSource, dateFilter])

  /* dates that hold at least one lead, for calendar markers */
  const leadDates = useMemo(() => {
    const s = new Set<string>()
    for (const l of queueMode ? leads : allLeads) {
      if (dateFilter?.field === 'date_added') s.add(istDateOf(l.date_added))
      else if (l.follow_up_date) s.add(l.follow_up_date.slice(0, 10))
    }
    return s
  }, [queueMode, leads, allLeads, dateFilter])

  const columns = useMemo(
    () => [
      col.display({
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            aria-label="Select all rows"
            className="h-3.5 w-3.5 accent-[#3E63DD]"
            checked={filtered.length > 0 && filtered.every((l) => selected.has(l.id))}
            onChange={(e) => {
              const next = new Set(selected)
              if (e.target.checked) filtered.forEach((l) => next.add(l.id))
              else filtered.forEach((l) => next.delete(l.id))
              setSelected(next)
            }}
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Select ${row.original.name}`}
            className="h-3.5 w-3.5 accent-[#3E63DD]"
            checked={selected.has(row.original.id)}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const next = new Set(selected)
              if (e.target.checked) next.add(row.original.id)
              else next.delete(row.original.id)
              setSelected(next)
            }}
          />
        ),
        size: 32,
      }),
      col.accessor('lead_id', {
        header: 'Lead ID',
        cell: (info) => <span className="num font-medium text-ink">{info.getValue()}</span>,
        size: 90,
      }),
      col.accessor('name', {
        header: 'Name',
        cell: (info) => (
          <div className="min-w-[150px]">
            <p className="text-[13px] font-medium leading-tight text-ink">{info.getValue()}</p>
            <p className="num text-[11px] leading-tight text-ink-faint">
              +91 {info.row.original.phone.replace(/(\d{5})(\d{5})/, '$1 $2')}
            </p>
          </div>
        ),
        size: 170,
      }),
      col.accessor('status', {
        header: 'Status',
        cell: (info) => (
          <span className={cx('badge', STATUS_STYLES[info.getValue()])}>{info.getValue()}</span>
        ),
        size: 110,
      }),
      col.accessor('followup_alert', {
        header: 'Follow-up',
        cell: (info) => {
          const alert = info.getValue()
          const days = info.row.original.days_to_followup
          return (
            <span className={cx('badge', ALERT_STYLES[alert as Alert])}>
              {alert === 'CLOSED' ? 'Closed' : alert}
              {days !== null && alert !== 'CLOSED' && (
                <span className="num opacity-70">{days > 0 ? `+${days}d` : `${days}d`}</span>
              )}
            </span>
          )
        },
        size: 130,
      }),
      col.accessor('course', { header: 'Course', size: 130 }),
      col.accessor('budget_told', {
        header: 'Budget',
        cell: (info) => (
          <span className="num">{info.getValue() > 0 ? formatInr(info.getValue()) : '—'}</span>
        ),
        size: 100,
      }),
      col.accessor('follow_up_date', {
        header: 'Follow-up date',
        cell: (info) => <span className="num">{shortDate(info.getValue())}</span>,
        size: 100,
      }),
      col.accessor('last_contacted', {
        header: 'Last activity',
        cell: (info) => <span className="num text-ink-soft">{relativeTime(info.getValue())}</span>,
        size: 110,
      }),
      col.accessor('counselor_name', {
        header: 'Owner',
        cell: (info) => (
          <span className="flex items-center gap-1.5">
            <span
              className="flex shrink-0 items-center justify-center rounded-full bg-gray-200 text-[9px] font-semibold text-ink-soft"
              style={{ height: 22, width: 22 }}
              title={info.getValue()}
            >
              {info.getValue().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
            </span>
            <span className="truncate text-[12px] text-ink-soft">{info.getValue()}</span>
          </span>
        ),
        size: 130,
      }),
      col.accessor('email', {
        header: 'Email',
        cell: (info) => <span className="text-ink-soft">{info.getValue() || '—'}</span>,
        size: 190,
      }),
      col.accessor('city', { header: 'City', cell: (info) => info.getValue() || '—', size: 95 }),
      col.accessor('source', { header: 'Source', size: 100 }),
      col.accessor('date_added', {
        header: 'Date added',
        cell: (info) => <span className="num">{shortDate(info.getValue())}</span>,
        size: 100,
      }),
      col.accessor('joining_month', { header: 'Joining', size: 110 }),
      col.accessor('language', { header: 'Language', size: 90 }),
      col.accessor('duplicate_check', {
        header: 'Duplicate check',
        cell: (info) => (
          <span
            className={cx(
              'badge',
              info.getValue() === 'UNIQUE'
                ? 'bg-gray-100 text-ink-faint'
                : 'bg-warningBg text-warning'
            )}
          >
            {info.getValue()}
          </span>
        ),
        size: 150,
      }),
      col.accessor('remarks_history', {
        header: 'Remarks / call history',
        cell: (info) => {
          const h = info.getValue()
          if (!h) return <span className="text-ink-faint">—</span>
          const first = h.split('\n')[0]
          return (
            <span title={h} className="block max-w-[260px] truncate text-ink-soft">
              {h.split('\n').length > 1 ? `${first} (+${h.split('\n').length - 1} more)` : first}
            </span>
          )
        },
        size: 280,
      }),
      col.accessor('key', {
        header: 'key',
        cell: (info) => <span className="num text-[11px] text-ink-faint">{info.getValue()}</span>,
        size: 170,
      }),
      col.accessor('rank', { header: 'rank', cell: (info) => <span className="num">{info.getValue()}</span>, size: 60 }),
      col.display({
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            {onLogCall && (
              <button
                title="Log call"
                aria-label={`Log call for ${row.original.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  onLogCall(row.original)
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-gray-100 hover:text-primary"
              >
                <PhoneCall size={15} strokeWidth={1.5} />
              </button>
            )}
            <a
              href={`tel:+91${row.original.phone}`}
              title="Call"
              aria-label={`Call ${row.original.name}`}
              onClick={(e) => e.stopPropagation()}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
            >
              <Phone size={15} strokeWidth={1.5} />
            </a>
            <a
              href={whatsappUrl(row.original)}
              target="_blank"
              rel="noreferrer"
              title="WhatsApp pitch"
              aria-label={`WhatsApp ${row.original.name}`}
              onClick={(e) => e.stopPropagation()}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
            >
              <MessageCircle size={15} strokeWidth={1.5} />
            </a>
            <button
              title="Log note"
              aria-label={`Open ${row.original.name}`}
              onClick={(e) => {
                e.stopPropagation()
                onOpenLead(row.original.id)
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
            >
              <Pencil size={15} strokeWidth={1.5} />
            </button>
            {isAdmin && (
              <button
                title="Delete lead"
                aria-label={`Delete ${row.original.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setDeleting(row.original)
                }}
                className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-errorBg hover:text-error"
              >
                <Trash2 size={15} strokeWidth={1.5} />
              </button>
            )}
          </div>
        ),
        size: isAdmin ? 130 : 100,
      }),
    ],
    [onOpenLead, onLogCall, selected, filtered]
  )

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 25 } },
  })

  const activeFilters = [pillCourse, pillStatus, pillSource, filter.alert, dateFilter].filter(Boolean).length

  function exportSelected() {
    const rows = filtered.filter((l) => selected.has(l.id))
    const head = CSV_COLUMNS.map((c) => c.header).join(',')
    const body = rows.map((r) =>
      CSV_COLUMNS.map((c) => {
        const v = (r as unknown as Record<string, unknown>)[c.key]
        return `"${String(v ?? '').replaceAll('"', '""')}"`
      }).join(',')
    )
    downloadCsv('leads-selected.csv', [head, ...body].join('\r\n'))
  }


  async function handleDelete() {
    if (!deleting) return
    setDeletingBusy(true)
    try {
      await deleteLeads([deleting.id])
      toast.success(`${deleting.lead_id} — ${deleting.name} deleted`)
      setSelected(new Set())
      setDeleting(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed')
    } finally {
      setDeletingBusy(false)
    }
  }

  async function handleBulkDelete() {
    const ids = [...selected]
    if (ids.length === 0) return
    setBulkDeleteBusy(true)
    try {
      await deleteLeads(ids)
      toast.success(`${ids.length} lead${ids.length === 1 ? '' : 's'} deleted`)
      setSelected(new Set())
      setBulkDeleteOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bulk delete failed')
    } finally {
      setBulkDeleteBusy(false)
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-col p-6">
      {/* ---- Page header: title + count + filters + actions ---- */}
      <div className="mb-3 flex shrink-0 items-center gap-3">
        {queueMode ? (
          <>
            <h2 className="text-[16px] font-semibold tracking-tight text-ink">Action Queue</h2>
            <span className="badge bg-errorBg text-error">rank 1–2 · overdue &amp; today</span>
            {onExitQueue && (
              <button onClick={onExitQueue} className="btn-ghost">
                View all leads
              </button>
            )}
          </>
        ) : (
          <>
            <h2 className="text-[16px] font-semibold tracking-tight text-ink">All Leads</h2>
            <span className="num text-[13px] text-ink-faint">{filtered.length}</span>
          </>
        )}

        <div className="ml-auto flex items-center gap-2">
          {!queueMode && (
            <>
              <div className="relative">
                <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                <input
                  value={filter.search}
                  onChange={(e) => onFilter({ ...filter, search: e.target.value })}
                  placeholder="Search name, phone, ID…"
                  aria-label="Search leads"
                  className="input h-8 w-60 pl-7"
                />
              </div>
              {/* calendar date filter */}
              <div className="relative">
                <button
                  className={cx('btn-secondary', dateFilter && 'border-primary text-primary')}
                  onClick={() => setCalOpen((o) => !o)}
                  aria-expanded={calOpen}
                  title="Filter leads by date"
                >
                  <CalendarDays size={14} strokeWidth={1.5} />
                  {dateFilter ? shortDate(dateFilter.value + 'T00:00:00Z') : 'Date'}
                </button>
                {calOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setCalOpen(false)} />
                    <div className="absolute right-0 top-full z-30 w-64 rounded-lg border border-hairline bg-surface p-3 shadow-pop animate-fade-up">
                      <div className="mb-2 flex items-center justify-between">
                        <div className="flex gap-1" role="tablist" aria-label="Date field">
                          {(['follow_up_date', 'date_added'] as DateField[]).map((f) => (
                            <button
                              key={f}
                              role="tab"
                              aria-selected={(dateFilter?.field ?? 'follow_up_date') === f}
                              onClick={() =>
                                setDateFilter((d) =>
                                  d ? { ...d, field: f } : { field: f, value: istToday() }
                                )
                              }
                              className={cx(
                                'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                                (dateFilter?.field ?? 'follow_up_date') === f
                                  ? 'bg-primary text-white'
                                  : 'bg-gray-100 text-ink-soft hover:bg-gray-200'
                              )}
                            >
                              {f === 'follow_up_date' ? 'Follow-up' : 'Date added'}
                            </button>
                          ))}
                        </div>
                        {dateFilter && (
                          <button
                            onClick={() => setDateFilter(null)}
                            className="text-[11px] font-medium text-ink-faint underline hover:text-ink"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <MiniCalendar
                        marked={leadDates}
                        field={dateFilter?.field ?? 'follow_up_date'}
                        value={dateFilter?.value ?? null}
                        onPick={(iso) => {
                          setDateFilter((d) => ({ field: d?.field ?? 'follow_up_date', value: iso }))
                          setCalOpen(false)
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
              {/* column visibility */}
              <div className="relative">
                <button className="btn-secondary" onClick={() => setColumnsOpen((s) => !s)} aria-expanded={columnsOpen}>
                  <Columns3 size={14} strokeWidth={1.5} />
                  Columns
                </button>
                {columnsOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setColumnsOpen(false)} />
                    <div className="absolute right-0 top-full z-30 max-h-80 overflow-y-auto w-52 rounded-lg border border-hairline bg-surface p-1 shadow-pop animate-fade-up">
                      {table.getAllLeafColumns().filter((c) => c.id !== 'select' && c.id !== 'actions').map((c) => (
                        <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-ink-soft transition-colors hover:bg-gray-100">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-[#3E63DD]"
                            checked={c.getIsVisible()}
                            onChange={(e) => {
                              setColumnVisibility((v) => ({ ...v, [c.id]: e.target.checked }))
                              setSelected(new Set())
                            }}
                          />
                          {typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id}
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <button
                className={cx('btn-secondary', (showFilters || activeFilters > 0) && 'border-primary text-primary')}
                onClick={() => setShowFilters((s) => !s)}
                aria-expanded={showFilters}
              >
                <SlidersHorizontal size={14} strokeWidth={1.5} />
                Filters{activeFilters > 0 ? ` · ${activeFilters}` : ''}
              </button>
            </>
          )}
          {onCreate && (
            <button onClick={onCreate} className="btn-primary">
              Add lead
            </button>
          )}
        </div>
      </div>

      {/* ---- Saved filter chips + conditional selects ---- */}
      {!queueMode && (
        <div className="mb-3 flex shrink-0 flex-wrap items-center gap-1.5">
          {ALERT_CHIPS.map((chip) => (
            <button
              key={chip.label}
              onClick={() => onFilter({ ...filter, alert: chip.value })}
              className={cx(
                'rounded-md border px-2 py-1 text-[12px] font-medium transition-colors',
                filter.alert === chip.value
                  ? 'border-primary bg-primary-soft text-primary'
                  : 'border-hairline text-ink-soft hover:border-line-strong hover:text-ink'
              )}
            >
              {chip.label}
            </button>
          ))}
          {showFilters && (
            <div className="ml-2 flex items-center gap-2 animate-fade-up">
              <Select label="Course" value={pillCourse} options={[...COURSES]} onChange={setPillCourse} />
              <Select label="Status" value={pillStatus} options={[...STATUSES]} onChange={setPillStatus} />
              <Select label="Source" value={pillSource} options={[...SOURCES]} onChange={setPillSource} />
              {(pillCourse || pillStatus || pillSource) && (
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setPillCourse(null)
                    setPillStatus(null)
                    setPillSource(null)
                  }}
                >
                  <X size={13} strokeWidth={1.5} />
                  Clear
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ---- Bulk select toolbar ---- */}
      {selected.size > 0 && (
        <div className="mb-2 flex shrink-0 items-center gap-3 rounded-lg border border-primary/30 bg-primary-soft px-3 py-1.5 animate-fade-up">
          <span className="num text-[12px] font-medium text-primary">{selected.size} selected</span>
          <button className="btn-ghost" onClick={exportSelected}>
            <Download size={13} strokeWidth={1.5} />
            Export CSV
          </button>
          {isAdmin && (
            <button
              className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-error transition-colors hover:bg-errorBg"
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 size={13} strokeWidth={1.5} />
              Delete selected
            </button>
          )}
          <button className="btn-ghost" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      {/* ---- Table ---- */}
      <div className="thin-scroll min-h-0 flex-1 overflow-auto rounded-lg border border-hairline bg-surface">
        <table className="w-full border-separate border-spacing-0 text-[13px]" style={{ minWidth: 1080 }}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => {
                  const sorted = header.column.getIsSorted()
                  return (
                    <th
                      key={header.id}
                      style={{ width: header.getSize() }}
                      className="sticky top-0 z-10 border-b border-hairline bg-gray-100 px-3 py-0 text-left text-[11px] font-medium text-ink-soft"
                    >
                      {header.column.getCanSort() && header.id !== 'select' && header.id !== 'actions' ? (
                        <button
                          className="flex h-9 w-full items-center gap-1 transition-colors hover:text-ink"
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? (
                            <ChevronUp size={12} strokeWidth={1.5} />
                          ) : sorted === 'desc' ? (
                            <ChevronDown size={12} strokeWidth={1.5} />
                          ) : (
                            <ChevronsUpDown size={12} strokeWidth={1.5} className="text-ink-faint" />
                          )}
                        </button>
                      ) : (
                        <div className="flex h-9 items-center">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </div>
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}>
                    {table.getVisibleFlatColumns().map((c) => (
                      <td key={c.id} className="h-10 border-b border-hairline px-3">
                        <div className="skeleton h-3 w-3/4" />
                      </td>
                    ))}
                  </tr>
                ))
              : table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onOpenLead(row.original.id)}
                    className="group cursor-pointer"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        style={{ width: cell.column.getSize() }}
                        className="h-10 border-b border-hairline bg-inherit px-3 whitespace-nowrap transition-colors group-hover:bg-gray-100/60"
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
            {!loading && table.getRowModel().rows.length === 0 && (
              <tr>
                <td colSpan={table.getVisibleFlatColumns().length} className="bg-surface px-6 py-16 text-center">
                  <p className="text-[13px] font-medium text-ink">No leads match this view</p>
                  <p className="mt-0.5 text-[12px] text-ink-faint">Try clearing a filter or widening your search.</p>
                  {onCreate && (
                    <button onClick={onCreate} className="btn-secondary mt-3">
                      Add your first lead
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ---- Pagination ---- */}
      {!loading && filtered.length > 0 && (
        <div className="flex shrink-0 items-center justify-between pt-3 text-[12px] text-ink-soft">
          <span className="num">
            {table.getState().pagination.pageIndex * table.getState().pagination.pageSize + 1}–
            {Math.min((table.getState().pagination.pageIndex + 1) * table.getState().pagination.pageSize, filtered.length)} of{' '}
            {filtered.length}
            {isAdmin ? ' · global view' : ' · your assigned pipeline'}
          </span>
          <div className="flex items-center gap-1">
            <button
              className="btn-secondary w-7 !px-0"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
            </button>
            <span className="num px-1">
              {table.getState().pagination.pageIndex + 1} / {Math.max(1, table.getPageCount())}
            </span>
            <button
              className="btn-secondary w-7 !px-0"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              aria-label="Next page"
            >
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {/* destructive confirm — names the record */}
      <ConfirmModal
        open={deleting !== null}
        title="Delete lead"
        message={
          deleting
            ? `Permanently delete ${deleting.lead_id} — ${deleting.name}? Its call history will also be removed. This cannot be undone.`
            : ''
        }
        confirmLabel={deletingBusy ? 'Deleting…' : 'Delete lead'}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleting(null)}
      />

      {/* bulk destructive confirm — names the scope */}
      <ConfirmModal
        open={bulkDeleteOpen}
        title="Delete selected leads"
        message={
          selected.size > 0
            ? `Permanently delete ${selected.size} selected lead${selected.size === 1 ? '' : 's'}${
                [...selected].slice(0, 3).some((id) => leads.find((l) => l.id === id))
                  ? ` (${[...selected]
                      .slice(0, 3)
                      .map((id) => {
                        const l = leads.find((x) => x.id === id)
                        return l ? l.lead_id : ''
                      })
                      .filter(Boolean)
                      .join(', ')}${selected.size > 3 ? '…' : ''})`
                  : ''
              }? Their call history will also be removed. This cannot be undone.`
            : ''
        }
        confirmLabel={bulkDeleteBusy ? 'Deleting…' : `Delete ${selected.size} leads`}
        onConfirm={() => void handleBulkDelete()}
        onCancel={() => setBulkDeleteOpen(false)}
      />
    </div>
  )
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string | null
  options: string[]
  onChange: (v: string | null) => void
}) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="text-[11px] font-medium text-ink-faint">{label}</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-7 rounded-md border border-line-strong bg-surface px-1.5 text-[12px] text-ink outline-none transition-colors focus:border-primary"
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}


/* ---------- Calendar date filter: mini month grid ---------- */
type DateField = 'follow_up_date' | 'date_added'

function MiniCalendar({
  marked,
  field,
  value,
  onPick,
}: {
  marked: Set<string>
  field: DateField
  value: string | null
  onPick: (iso: string) => void
}) {
  const [monthUtc, setMonthUtc] = useState(() => {
    const d = new Date()
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1))
  })

  const startDow = monthUtc.getUTCDay() // Sunday-first grid
  const daysInMonth = new Date(
    Date.UTC(monthUtc.getUTCFullYear(), monthUtc.getUTCMonth() + 1, 0)
  ).getUTCDate()
  const todayIso = istToday()
  const monthLabel = monthUtc.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

  const cells: (number | null)[] = [
    ...[...Array(startDow)].map(() => null),
    ...[...Array(daysInMonth)].map((_, i) => i + 1),
  ]

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <button
          onClick={() =>
            setMonthUtc(new Date(Date.UTC(monthUtc.getUTCFullYear(), monthUtc.getUTCMonth() - 1, 1)))
          }
          className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
          aria-label="Previous month"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
        </button>
        <span className="text-[12px] font-semibold text-ink">{monthLabel}</span>
        <button
          onClick={() =>
            setMonthUtc(new Date(Date.UTC(monthUtc.getUTCFullYear(), monthUtc.getUTCMonth() + 1, 1)))
          }
          className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
          aria-label="Next month"
        >
          <ChevronRight size={14} strokeWidth={1.5} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <span key={'wd' + i} className="text-[10px] font-medium text-ink-faint">
            {d}
          </span>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <span key={'b' + i} />
          const iso = `${monthUtc.getUTCFullYear()}-${String(monthUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
          const hasLeads = marked.has(iso)
          const isSelected = value === iso
          const isToday = iso === todayIso
          return (
            <button
              key={'d' + i}
              onClick={() => onPick(iso)}
              title={hasLeads ? day + ' — leads present' : String(day)}
              className={cx(
                'relative flex h-7 items-center justify-center rounded-md text-[11.5px] transition-colors',
                isSelected
                  ? 'bg-primary font-semibold text-white'
                  : hasLeads
                    ? 'bg-primary-soft font-medium text-primary hover:bg-primary hover:text-white'
                    : 'text-ink-soft hover:bg-gray-100',
                isToday && !isSelected && 'ring-1 ring-inset ring-line-strong'
              )}
            >
              {day}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-[10.5px] text-ink-faint">
        {field === 'follow_up_date'
          ? 'Shows leads with follow-up on the picked day.'
          : 'Shows leads added on the picked day.'}
      </p>
    </div>
  )
}
