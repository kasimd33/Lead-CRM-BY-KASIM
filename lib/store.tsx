'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { insforge } from './insforge'
import { istToday } from './utils'
import type {
  Alert,
  CallDirection,
  CallLog,
  CallOutcome,
  CreateLeadResult,
  LeadRow,
  PhoneCheckResult,
  Profile,
  Remark,
  Role,
} from './types'

const VIEW = 'crm_leads_view'

export interface Kpis {
  overdue: number
  dueToday: number
  newUncontacted: number
  enrolledThisMonth: number
}

interface StoreState {
  loading: boolean
  error: string | null
  leads: LeadRow[]
  profiles: Profile[]
  me: { userId: string; email: string; profile: Profile } | null
  kpis: Kpis
  refreshLeads: () => Promise<void>
  refreshProfiles: () => Promise<void>
  /* mutations */
  createLead: (payload: Record<string, unknown>) => Promise<CreateLeadResult>
  checkPhone: (phone: string) => Promise<PhoneCheckResult[]>
  saveCallLog: (
    leadId: number,
    payload: Record<string, unknown>
  ) => Promise<{ ok: true }>
  logCall: (payload: {
    leadId: number
    direction: CallDirection
    outcome: CallOutcome
    startedAt: string
    durationSec: number
    notes: string
    nextFollowUp?: string | null
    force?: boolean
  }) => Promise<{ ok: boolean; log?: CallLog; confirm?: 'DUPLICATE'; existing?: Pick<CallLog, 'id' | 'outcome' | 'duration_sec'> }>
  editCallLog: (
    logId: number,
    payload: {
      direction?: CallDirection
      outcome?: CallOutcome
      startedAt?: string
      durationSec?: number
      notes?: string
      nextFollowUp?: string | null
    }
  ) => Promise<{ ok: true }>
  deleteCallLog: (logId: number) => Promise<{ ok: true }>
  appendRemark: (leadId: number, remark: string, channel: string) => Promise<void>
  fetchRemarks: (leadId: number) => Promise<Remark[]>
  assignLead: (leadId: number, counselorId: string) => Promise<void>
  deleteLead: (leadId: number) => Promise<void>
  deleteLeads: (leadIds: number[]) => Promise<void>
  setRole: (userId: string, role: Role, isActive?: boolean) => Promise<void>
  adminCreateUser: (
    email: string,
    password: string,
    name: string,
    role: Role
  ) => Promise<void>
  signOut: () => Promise<void>
  recheckSession: () => Promise<void>
}

const StoreContext = createContext<StoreState | null>(null)

const LEAD_COLUMNS =
  'lead_id,name,phone,course,status,email,city,source,date_added,budget_told,joining_month,' +
  'last_contacted,follow_up_date,days_to_followup,followup_alert,remarks_history,language,' +
  'duplicate_check,key,rank,id,assigned_to,counselor_name,loss_reason,updated_at,enrolled_at'

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [leads, setLeads] = useState<LeadRow[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [me, setMe] = useState<StoreState['me']>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const refreshLeads = useCallback(async () => {
    const { data, error: err } = await insforge.database
      .from(VIEW)
      .select(LEAD_COLUMNS)
      .order('rank', { ascending: true })
      .order('days_to_followup', { ascending: true, nullsFirst: false })
      .order('budget_told', { ascending: false })
      .limit(5000)
    if (!mounted.current) return
    if (err) {
      setError((err as Error).message || 'Failed to load leads')
    } else {
      setError(null)
      setLeads((data ?? []) as unknown as LeadRow[])
    }
  }, [])

  const refreshProfiles = useCallback(async () => {
    const { data } = await insforge.database
      .from('profiles')
      .select('id,email,full_name,role,is_active,created_at')
      .order('full_name')
      .limit(500)
    if (mounted.current) setProfiles((data ?? []) as unknown as Profile[])
  }, [])

  /* ---- bootstrap session ---- */
  const recheckSession = useCallback(async () => {
    setLoading(true)
    const { data } = await insforge.auth.getCurrentUser()
    const user = data?.user
    if (!user) {
      setMe(null)
      setLoading(false)
      return
    }
    // lazy-create + fetch profile (role, name)
    const { data: profileData } = await insforge.database.rpc('ensure_profile', {
      p_email: user.email ?? '',
      p_name: (user as { profile?: { name?: string } }).profile?.name ?? '',
    })
    const profile = Array.isArray(profileData) ? profileData[0] : profileData
    setMe({ userId: user.id, email: user.email ?? '', profile: profile as Profile })
    await Promise.all([refreshLeads(), refreshProfiles()])
    setLoading(false)
  }, [refreshLeads, refreshProfiles])

  useEffect(() => {
    mounted.current = true
    void recheckSession()
    return () => {
      mounted.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const signOut = useCallback(async () => {
    await insforge.auth.signOut()
    setMe(null)
    setLeads([])
    setProfiles([])
  }, [])

  /* ---- KPIs (computed from already-scoped leads) ---- */
  const kpis = useMemo<Kpis>(() => {
    const monthPrefix = istToday().slice(0, 7)
    return {
      overdue: leads.filter((l) => l.followup_alert === 'OVERDUE').length,
      dueToday: leads.filter((l) => l.followup_alert === 'TODAY').length,
      newUncontacted: leads.filter((l) => l.status === 'New' && !l.last_contacted).length,
      enrolledThisMonth: leads.filter(
        (l) => l.status === 'Enrolled' && (l as { enrolled_at?: string }).enrolled_at?.slice(0, 7) === monthPrefix
      ).length,
    }
  }, [leads])

  /* ---- mutations ---- */

  const createLead = useCallback(
    async (payload: Record<string, unknown>) => {
      const { data, error: err } = await insforge.database.rpc('create_lead', payload)
      if (err) throw err
      await refreshLeads()
      return data as unknown as CreateLeadResult
    },
    [refreshLeads]
  )

  const checkPhone = useCallback(async (phone: string) => {
    const { data, error: err } = await insforge.database.rpc('check_phone', { p_phone: phone })
    if (err) throw err
    return (data ?? []) as unknown as PhoneCheckResult[]
  }, [])

  const saveCallLog = useCallback(
    async (leadId: number, payload: Record<string, unknown>) => {
      const snapshot = leads.find((l) => l.id === leadId)
      // Optimistic: remove from active queue immediately (rank drops to a done state)
      if (snapshot && payload.p_status) {
        setLeads((prev) =>
          prev.map((l) =>
            l.id === leadId
              ? { ...l, status: payload.p_status as LeadRow['status'], followup_alert: 'CLOSED' as Alert, rank: 99 }
              : l
          )
        )
      } else if (snapshot && payload.p_follow_up_date) {
        const fu = payload.p_follow_up_date as string
        const days = Math.round(
          (new Date(fu + 'T00:00:00Z').getTime() -
            new Date(istToday() + 'T00:00:00Z').getTime()) / 86400000
        )
        const alert: Alert =
          days < 0 ? 'OVERDUE' : days === 0 ? 'TODAY' : days <= 2 ? 'UPCOMING' : 'ON TRACK'
        setLeads((prev) =>
          prev.map((l) =>
            l.id === leadId
              ? { ...l, follow_up_date: fu, days_to_followup: days, followup_alert: alert }
              : l
          )
        )
      }

      const { data, error: err } = await insforge.database.rpc('save_call_log', {
        p_lead_id: leadId,
        ...payload,
      })
      if (err) {
        // Rollback: restore from snapshot and surface the alert
        if (snapshot) {
          setLeads((prev) => prev.map((l) => (l.id === leadId ? snapshot : l)))
        }
        throw err
      }
      await refreshLeads() // authoritative re-sync (rank, remarks, counselor)
      return data as unknown as { ok: true }
    },
    [leads, refreshLeads]
  )

  /** Manual call-log module: create (with duplicate confirm), edit, delete. */
  const logCall = useCallback(
    async (payload: Parameters<StoreState['logCall']>[0]) => {
      const { data, error: err } = await insforge.database.rpc('log_call', {
        p_lead_id: payload.leadId,
        p_direction: payload.direction,
        p_outcome: payload.outcome,
        p_started_at: payload.startedAt,
        p_duration_sec: payload.durationSec,
        p_notes: payload.notes,
        p_next_follow_up: payload.nextFollowUp ?? null,
        p_force: payload.force ?? false,
      })
      if (err) throw err
      const result = data as {
        ok: boolean
        log?: CallLog
        confirm?: 'DUPLICATE'
        existing?: Pick<CallLog, 'id' | 'outcome' | 'duration_sec'>
      }
      if (result?.ok) await refreshLeads() // last_contacted / follow-up changed
      return result
    },
    [refreshLeads]
  )

  const editCallLog = useCallback(
    async (logId: number, payload: Parameters<StoreState['editCallLog']>[1]) => {
      const { data, error: err } = await insforge.database.rpc('edit_call_log', {
        p_log_id: logId,
        p_direction: payload.direction ?? null,
        p_outcome: payload.outcome ?? null,
        p_started_at: payload.startedAt ?? null,
        p_duration_sec: payload.durationSec ?? null,
        p_notes: payload.notes ?? null,
        p_next_follow_up: payload.nextFollowUp ?? null,
      })
      if (err) throw err
      return data as unknown as { ok: true }
    },
    []
  )

  const deleteCallLog = useCallback(async (logId: number) => {
    const { data, error: err } = await insforge.database.rpc('delete_call_log', {
      p_log_id: logId,
    })
    if (err) throw err
    return data as unknown as { ok: true }
  }, [])

  const appendRemark = useCallback(
    async (leadId: number, remark: string, channel: string) => {
      const { error: err } = await insforge.database.rpc('append_remark', {
        p_lead_id: leadId,
        p_remark: remark,
        p_channel: channel,
      })
      if (err) throw err
      await refreshLeads()
    },
    [refreshLeads]
  )

  const fetchRemarks = useCallback(async (leadId: number) => {
    const { data, error: err } = await insforge.database
      .from('lead_remarks')
      .select('id,lead_id,user_id,channel,remark,created_at')
      .eq('lead_id', leadId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(500)
    if (err) throw err
    return (data ?? []) as unknown as Remark[]
  }, [])

  const assignLead = useCallback(
    async (leadId: number, counselorId: string) => {
      const { error: err } = await insforge.database.rpc('assign_lead', {
        p_lead_id: leadId,
        p_counselor_id: counselorId,
      })
      if (err) throw err
      await Promise.all([refreshLeads(), refreshProfiles()])
    },
    [refreshLeads, refreshProfiles]
  )

  /** Admin-only: remove leads and their dependent remark rows.
   * Single and bulk share one path — the batch uses PostgREST `in` filters. */
  const deleteLeads = useCallback(
    async (leadIds: number[]) => {
      if (leadIds.length === 0) return
      // lead_remarks has no guaranteed cascade — clear dependents first
      const { error: remarksErr } = await insforge.database
        .from('lead_remarks')
        .delete()
        .in('lead_id', leadIds)
      if (remarksErr) throw remarksErr
      const { error: err } = await insforge.database.from('leads').delete().in('id', leadIds)
      if (err) throw err
      await refreshLeads()
    },
    [refreshLeads]
  )

  const deleteLead = useCallback(
    async (leadId: number) => deleteLeads([leadId]),
    [deleteLeads]
  )

  const setRole = useCallback(
    async (userId: string, role: Role, isActive?: boolean) => {
      const { error: err } = await insforge.database.rpc('set_user_role', {
        p_user_id: userId,
        p_role: role,
        p_is_active: isActive ?? null,
      })
      if (err) throw err
      await refreshProfiles()
    },
    [refreshProfiles]
  )

  const adminCreateUser = useCallback(async (email: string, password: string, name: string, role: Role) => {
    const { data, error: err } = await insforge.functions.invoke('admin-create-user', {
      body: { email, password, name, role },
    })
    if (err) throw err
    if (data && (data as { error?: string }).error) {
      throw new Error((data as { error: string }).error)
    }
    await refreshProfiles()
  }, [refreshProfiles])

  const value = useMemo<StoreState>(
    () => ({
      loading,
      error,
      leads,
      profiles,
      me,
      kpis,
      refreshLeads,
      refreshProfiles,
      createLead,
      checkPhone,
      saveCallLog,
      logCall,
      editCallLog,
      deleteCallLog,
      appendRemark,
      fetchRemarks,
      assignLead,
      deleteLead,
      deleteLeads,
      setRole,
      adminCreateUser,
      signOut,
      recheckSession,
    }),
    [
      loading, error, leads, profiles, me, kpis,
      refreshLeads, refreshProfiles, createLead, checkPhone,
      saveCallLog, logCall, editCallLog, deleteCallLog, appendRemark, fetchRemarks, assignLead, deleteLead, deleteLeads, setRole, adminCreateUser,
      signOut, recheckSession,
    ]
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreState {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}
