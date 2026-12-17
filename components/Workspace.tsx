'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Zap,
  LayoutGrid,
  Columns3,
  BarChart3,
  PhoneCall,
  ClipboardList,
  ArrowLeftRight,
  Settings,
  LogOut,
  Search,
  Plus,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from 'lucide-react'
import { useStore } from '@/lib/store'
import { cx } from '@/lib/utils'
import type { Alert, CallLog, LeadRow } from '@/lib/types'
import LeadsGrid from './LeadsGrid'
import LeadDrawer from './LeadDrawer'
import CreateLeadModal from './CreateLeadModal'
import BulkPasteGrid from './BulkPasteGrid'
import PipelineBoard from './PipelineBoard'
import AnalyticsView from './AnalyticsView'
import ImportExportView from './ImportExportView'
import TeamView from './TeamView'
import CommandPalette from './CommandPalette'
import CallsView from './CallsView'
import AdminCallsView from './AdminCallsView'
import CallLogDrawer, { type CallDrawerTarget, type CallLeadRef } from './CallLogDrawer'
import CallInProgressBanner from './CallInProgressBanner'
import ThemeToggle from './ThemeToggle'
import { CallTimerProvider } from '@/lib/callTimer'
import { Toaster } from './ui'

export type ViewKey = 'queue' | 'leads' | 'pipeline' | 'calls' | 'analytics' | 'call-reports' | 'io' | 'team'

const VIEW_LABEL: Record<ViewKey, string> = {
  queue: 'Action Queue',
  leads: 'All Leads',
  pipeline: 'Pipeline',
  calls: 'My Calls',
  analytics: 'Analytics & SLA',
  'call-reports': 'Call Reports',
  io: 'Import / Export',
  team: 'Team Settings',
}

interface NavItemDef {
  key: ViewKey
  label: string
  icon: LucideIcon
  adminOnly?: boolean
}

const NAV_GROUPS: { group: string; items: NavItemDef[] }[] = [
  {
    group: 'Workspace',
    items: [
      { key: 'queue', label: 'Action Queue', icon: Zap },
      { key: 'leads', label: 'All Leads', icon: LayoutGrid },
      { key: 'pipeline', label: 'Pipeline', icon: Columns3 },
      { key: 'calls', label: 'My Calls', icon: PhoneCall },
    ],
  },
  {
    group: 'Insights',
    items: [
      { key: 'analytics', label: 'Analytics & SLA', icon: BarChart3 },
      { key: 'call-reports', label: 'Call Reports', icon: ClipboardList, adminOnly: true },
    ],
  },
  {
    group: 'Data',
    items: [{ key: 'io', label: 'Import / Export', icon: ArrowLeftRight, adminOnly: true }],
  },
  {
    group: 'Admin',
    items: [{ key: 'team', label: 'Team Settings', icon: Settings, adminOnly: true }],
  },
]

export interface GridFilter {
  alert: Alert | null
  search: string
}

export default function Workspace() {
  return (
    <CallTimerProvider>
      <WorkspaceInner />
    </CallTimerProvider>
  )
}

function WorkspaceInner() {
  const { me, kpis, signOut, leads, error, refreshLeads } = useStore()
  const isAdmin = me?.profile.role === 'admin'

  const [view, setView] = useState<ViewKey>('queue')
  const [filter, setFilter] = useState<GridFilter>({ alert: null, search: '' })
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null)
  const [callDrawer, setCallDrawer] = useState<CallDrawerTarget | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const addMenuRef = useRef<HTMLDivElement>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) ?? null,
    [leads, selectedLeadId]
  )

  const openLead = useCallback((id: number) => setSelectedLeadId(id), [])
  const closeDrawer = useCallback(() => setSelectedLeadId(null), [])
  const openLogCall = useCallback((lead: LeadRow | CallLeadRef) => {
    setSelectedLeadId(null)
    setCallDrawer({
      lead: {
        id: lead.id,
        lead_code: 'lead_code' in lead ? lead.lead_code : lead.lead_id,
        name: lead.name,
        course: lead.course,
        phone: lead.phone,
      },
    })
  }, [])
  const openEditCall = useCallback(
    (log: CallLog) => {
      setSelectedLeadId(null)
      // the drawer needs a lead ref — prefer the live leads cache, fall back
      // to the fields carried on the log (deleted lead keeps a stub)
      const row = log.lead_id ? leads.find((l) => l.id === log.lead_id) : undefined
      const lead: CallDrawerTarget['lead'] = row
        ? { id: row.id, lead_code: row.lead_id, name: row.name, course: row.course, phone: row.phone }
        : log.lead_id
          ? {
              id: log.lead_id,
              lead_code: log.lead_code ?? '—',
              name: log.lead_name ?? 'Deleted lead',
              course: '',
              phone: '',
            }
          : null
      setCallDrawer({ lead, editLog: log })
    },
    [leads]
  )
  const closeCallDrawer = useCallback(() => setCallDrawer(null), [])

  const kpiFilter = useCallback(
    (kpi: 'overdue' | 'dueToday' | 'newUncontacted' | 'enrolledThisMonth') => {
      setFilter((f) => ({
        ...f,
        alert:
          kpi === 'overdue'
            ? 'OVERDUE'
            : kpi === 'dueToday'
              ? 'TODAY'
              : kpi === 'enrolledThisMonth'
                ? 'CLOSED'
                : null,
      }))
      setView('leads')
    },
    []
  )

  /* keyboard: Cmd/Ctrl+K palette, C create, Esc close */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (e.key === 'Escape') {
        if (paletteOpen) setPaletteOpen(false)
        else if (createOpen) setCreateOpen(false)
        else if (callDrawer) setCallDrawer(null)
        else if (addMenuOpen) setAddMenuOpen(false)
        else if (selectedLeadId !== null) closeDrawer()
        return
      }
      if (!typing && !createOpen && e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        setCreateOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paletteOpen, createOpen, addMenuOpen, selectedLeadId, callDrawer, closeDrawer])

  /* close user menu on outside click */
  useEffect(() => {
    if (!userMenuOpen) return
    function onDown(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [userMenuOpen])

  /* close the add-lead split menu on outside click */
  useEffect(() => {
    if (!addMenuOpen) return
    function onDown(e: MouseEvent) {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [addMenuOpen])

  const total = leads.length || 1

  return (
    <div className="flex h-screen overflow-hidden">
      {/* ---- Sidebar ---- */}
      <aside
        className={cx(
          'flex shrink-0 flex-col border-r border-hairline bg-surface transition-[width] duration-150',
          collapsed ? 'w-[56px]' : 'w-[232px]'
        )}
      >
        <div className="flex h-12 items-center gap-2 border-b border-hairline px-3.5">
          {/* Syvaxia logo — transparent PNG (generated from the WhatsApp jpeg
              by scripts/make-logo-transparent.mjs); collapsed sidebar crops
              to just the swirl mark */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/syvaxia-logo.png"
            alt="Syvaxia — Where passion meets innovation"
            className={cx(
              'shrink-0',
              collapsed ? 'h-8 w-8 object-cover object-left' : 'h-8 w-auto'
            )}
          />
          {!collapsed && (
            <span className="truncate text-[13px] font-semibold tracking-tight text-ink">
              Leads CRM
            </span>
          )}
        </div>

        <nav className={cx('flex-1 overflow-y-auto py-3', collapsed ? 'px-2' : 'px-3')}>
          {NAV_GROUPS.map(({ group, items }) => {
            const visible = items.filter((i) => !i.adminOnly || isAdmin)
            if (visible.length === 0) return null
            return (
              <div key={group} className="mb-4 last:mb-0">
                {!collapsed && (
                  <p className="mb-1 px-2 text-[11px] font-medium text-ink-faint">{group}</p>
                )}
                <div className="space-y-0.5">
                  {visible.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => {
                        setView(item.key)
                        if (item.key !== 'leads') setFilter((f) => ({ ...f, alert: null }))
                      }}
                      title={collapsed ? item.label : undefined}
                      className={cx('nav-item', view === item.key && 'active')}
                    >
                      <item.icon size={16} strokeWidth={1.5} className="shrink-0" />
                      {!collapsed && (
                        <>
                          <span className="flex-1 truncate">{item.label}</span>
                          {item.key === 'queue' && kpis.overdue + kpis.dueToday > 0 && (
                            <span className="badge bg-errorBg text-error">
                              {kpis.overdue + kpis.dueToday}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </nav>

        {/* user menu */}
        <div ref={userMenuRef} className={cx('relative border-t border-hairline p-2', collapsed && 'px-1.5')}>
          <button
            onClick={() => setUserMenuOpen((s) => !s)}
            className={cx('nav-item', userMenuOpen && 'bg-gray-100 text-ink')}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[10px] font-semibold text-primary">
              {(me?.profile.full_name || me?.email || '?').slice(0, 1).toUpperCase()}
            </span>
            {!collapsed && (
              <>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-[12px] font-medium text-ink">
                    {me?.profile.full_name || me?.email}
                  </span>
                  <span className="block truncate text-[10px] capitalize text-ink-faint">
                    {me?.profile.role}
                  </span>
                </span>
                <ChevronDown size={14} strokeWidth={1.5} className="text-ink-faint" />
              </>
            )}
          </button>
          {userMenuOpen && (
            <div
              className="absolute bottom-full left-2 right-2 mb-1 rounded-lg border border-hairline bg-surface p-1 shadow-pop animate-fade-up"
              role="menu"
            >
              <button
                onClick={() => void signOut()}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-ink-soft transition-colors hover:bg-gray-100 hover:text-ink"
                role="menuitem"
              >
                <LogOut size={14} strokeWidth={1.5} />
                Sign out
              </button>
            </div>
          )}
        </div>

        <button
          onClick={() => setCollapsed((s) => !s)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-9 items-center justify-center border-t border-hairline text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
        >
          {collapsed ? <PanelLeftOpen size={15} strokeWidth={1.5} /> : <PanelLeftClose size={15} strokeWidth={1.5} />}
        </button>
      </aside>

      {/* ---- Main column ---- */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: breadcrumb + search + primary action. Nothing else. */}
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline bg-surface px-5">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
            <span className="text-ink-faint">Leads CRM</span>
            <span className="text-ink-faint">/</span>
            <span className="truncate font-medium text-ink">{VIEW_LABEL[view]}</span>
          </nav>

          {/* theme toggle — sits just left of search */}
          <div className="ml-auto">
            <ThemeToggle />
          </div>

          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-8 w-72 items-center gap-2 rounded-lg border border-line-strong bg-gray-100 px-2.5 text-[13px] text-ink-faint transition-colors hover:border-gray-400 hover:text-ink-soft"
          >
            <Search size={15} strokeWidth={1.5} />
            <span className="flex-1 text-left">Search leads…</span>
            <span className="kbd">⌘K</span>
          </button>

          {/* split button: single lead form / bulk paste sheet */}
          <div ref={addMenuRef} className="relative flex shrink-0 items-stretch">
            <button
              onClick={() => setCreateOpen(true)}
              className="btn-primary rounded-r-none !border-r !border-white/25"
              title="Add a single lead"
            >
              <Plus size={15} strokeWidth={1.5} />
              Add lead
            </button>
            {isAdmin && (
              <>
                <button
                  onClick={() => setAddMenuOpen((o) => !o)}
                  aria-haspopup="menu"
                  aria-expanded={addMenuOpen}
                  aria-label="More ways to add leads"
                  className="btn-primary rounded-l-none !px-1.5"
                >
                  <ChevronDown size={14} strokeWidth={1.5} className={cx('transition-transform', addMenuOpen && 'rotate-180')} />
                </button>
                {addMenuOpen && (
                  <div
                    className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg border border-hairline bg-surface p-1 shadow-pop animate-fade-up"
                    role="menu"
                  >
                    <button
                      className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-gray-100"
                      role="menuitem"
                      onClick={() => {
                        setAddMenuOpen(false)
                        setCreateOpen(true)
                      }}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gray-100 text-[11px] font-semibold text-ink-soft">1</span>
                      <span>
                        <b className="block text-[12.5px] font-semibold text-ink">Add single lead</b>
                        <span className="block text-[11px] text-ink-faint">The regular form, one at a time</span>
                      </span>
                    </button>
                    <button
                      className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-gray-100"
                      role="menuitem"
                      onClick={() => {
                        setAddMenuOpen(false)
                        setBulkOpen(true)
                      }}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-gray-100 text-[11px] font-semibold text-ink-soft">∞</span>
                      <span>
                        <b className="block text-[12.5px] font-semibold text-ink">Add multiple leads</b>
                        <span className="block text-[11px] text-ink-faint">Paste rows from Excel into a sheet</span>
                      </span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </header>

        {/* Compact KPI strip — no cards, just data */}
        <div className="flex shrink-0 items-stretch divide-x divide-hairline border-b border-hairline bg-surface px-5">
          <KpiStat
            label="Overdue follow-ups"
            value={kpis.overdue}
            context="past due date"
            tone="text-error"
            onClick={() => kpiFilter('overdue')}
          />
          <KpiStat
            label="Due today"
            value={kpis.dueToday}
            context={`${Math.round((kpis.dueToday / total) * 100)}% of pipeline`}
            tone="text-warning"
            onClick={() => kpiFilter('dueToday')}
          />
          <KpiStat
            label="Uncontacted"
            value={kpis.newUncontacted}
            context="new, no touch yet"
            tone="text-info"
            onClick={() => kpiFilter('newUncontacted')}
          />
          <KpiStat
            label="Enrolled this month"
            value={kpis.enrolledThisMonth}
            context="closed won"
            tone="text-success"
            onClick={() => kpiFilter('enrolledThisMonth')}
          />
        </div>

        {error && (
          <div className="flex items-center justify-between border-b border-hairline bg-errorBg px-5 py-1.5 text-[12px] font-medium text-error">
            <span>{error}</span>
            <button className="underline hover:no-underline" onClick={() => void refreshLeads()}>
              Retry
            </button>
          </div>
        )}

        <div className="thin-scroll min-h-0 flex-1 overflow-auto">
          <div key={view} className="h-full min-h-0 animate-fade-up">
            {view === 'queue' && (
              <ActionQueueView
                leads={leads}
                isAdmin={!!isAdmin}
                onOpenLead={openLead}
                onLogCall={openLogCall}
                onSearch={(s) => {
                  setFilter({ alert: null, search: s })
                  setView('leads')
                }}
              />
            )}
            {view === 'leads' && (
              <LeadsGrid
                leads={leads}
                filter={filter}
                onFilter={setFilter}
                isAdmin={!!isAdmin}
                onOpenLead={openLead}
                onLogCall={openLogCall}
                onCreate={() => setCreateOpen(true)}
              />
            )}
            {view === 'pipeline' && <PipelineBoard leads={leads} onOpenLead={openLead} />}
            {view === 'calls' && (
              <CallsView onOpenLead={openLead} onLogCall={openLogCall} onEditCall={openEditCall} />
            )}
            {view === 'call-reports' && isAdmin && (
              <AdminCallsView onOpenLead={openLead} onLogCall={openLogCall} />
            )}
            {view === 'analytics' && <AnalyticsView leads={leads} />}
            {view === 'io' && isAdmin && <ImportExportView leads={leads} />}
            {view === 'team' && isAdmin && <TeamView />}
          </div>
        </div>
      </main>

      {selectedLead && (
        <LeadDrawer lead={selectedLead} onClose={closeDrawer} onSwitch={openLead} onLogCall={openLogCall} />
      )}

      {callDrawer && <CallLogDrawer target={callDrawer} onClose={closeCallDrawer} />}

      {!callDrawer && <CallInProgressBanner onResume={() => setCallDrawer({ lead: null })} />}

      {createOpen && <CreateLeadModal onClose={() => setCreateOpen(false)} onOpenLead={openLead} />}

      {bulkOpen && <BulkPasteGrid onClose={() => setBulkOpen(false)} />}

      {paletteOpen && (
        <CommandPalette
          leads={leads}
          onClose={() => setPaletteOpen(false)}
          onSelect={(id) => {
            setPaletteOpen(false)
            openLead(id)
          }}
          onCreate={() => {
            setPaletteOpen(false)
            setCreateOpen(true)
          }}
        />
      )}

      <Toaster />
    </div>
  )
}

/* ---------- Action Queue: rank IN (1,2) ---------- */
function ActionQueueView({
  leads,
  isAdmin,
  onOpenLead,
  onLogCall,
  onSearch,
}: {
  leads: LeadRow[]
  isAdmin: boolean
  onOpenLead: (id: number) => void
  onLogCall: (lead: LeadRow) => void
  onSearch: (s: string) => void
}) {
  const queue = useMemo(() => leads.filter((l) => l.rank === 1 || l.rank === 2), [leads])
  return (
    <LeadsGrid
      leads={queue}
      filter={{ alert: null, search: '' }}
      onFilter={() => undefined}
      isAdmin={isAdmin}
      onOpenLead={onOpenLead}
      queueMode
      onExitQueue={() => onSearch('')}
    />
  )
}

/* ---------- Compact KPI stat ---------- */
function KpiStat({
  label,
  value,
  context,
  tone,
  onClick,
}: {
  label: string
  value: number
  context: string
  tone: string
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className="group flex min-w-[140px] flex-1 flex-col justify-center gap-0.5 px-4 py-2.5 text-left transition-colors first:pl-0 hover:bg-gray-100/60"
    >
      <span className="text-[11px] font-medium text-ink-faint">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className={cx('num text-[16px] font-semibold leading-none', tone)}>{value}</span>
        <span className="text-[11px] text-ink-faint">{context}</span>
      </span>
    </button>
  )
}
