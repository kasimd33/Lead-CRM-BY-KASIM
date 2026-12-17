export type Role = 'admin' | 'counselor'

export interface Profile {
  id: string
  email: string
  full_name: string
  role: Role
  is_active: boolean
  created_at: string
}

/** Row of crm_leads_view — the exact 20-column structure plus operational extras. */
export interface LeadRow {
  /* 20-column report structure */
  lead_id: string            // 1  SYV-1001
  name: string               // 2
  phone: string              // 3
  course: string             // 4
  status: LeadStatus         // 5
  email: string              // 6
  city: string               // 7
  source: string             // 8
  date_added: string         // 9
  budget_told: number        // 10
  joining_month: string      // 11
  last_contacted: string | null // 12
  follow_up_date: string | null // 13
  days_to_followup: number | null // 14
  followup_alert: Alert      // 15
  remarks_history: string    // 16
  language: string           // 17
  duplicate_check: string    // 18
  key: string                // 19
  rank: number               // 20
  /* operational extras */
  id: number
  assigned_to: string
  counselor_name: string
  loss_reason: string
  updated_at: string
}

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Demo Scheduled'
  | 'Demo Attended'
  | 'Negotiation'
  | 'Enrolled'
  | 'Lost'

export type Alert = 'OVERDUE' | 'TODAY' | 'UPCOMING' | 'ON TRACK' | 'CLOSED'

export type Channel = 'Call' | 'WhatsApp' | 'Email' | 'Note'

export interface Remark {
  id: number
  lead_id: number
  user_id: string | null
  channel: string
  remark: string
  created_at: string
}

export interface PhoneCheckResult {
  lead_id: number
  lead_code: string
  course: string
  status: string
  name: string
  counselor_name: string
}

export interface CreateLeadResult {
  result: 'created' | 'duplicate' | 'cross_course'
  lead_id: number
  lead_code: string
  name: string
  course: string
  status: string
  counselor_id?: string
  duplicate_check?: string
}

/* ---- Call Logs module ---- */

export type CallDirection = 'OUTGOING' | 'INCOMING'

export type CallOutcome =
  | 'ANSWERED'
  | 'NO_ANSWER'
  | 'BUSY'
  | 'SWITCHED_OFF'
  | 'WRONG_NUMBER'
  | 'CALL_BACK_LATER'

export interface CallLog {
  id: number
  lead_id: number | null
  direction: CallDirection
  outcome: CallOutcome
  started_at: string
  duration_sec: number
  notes: string
  next_follow_up: string | null
  source: 'MANUAL' | 'PROVIDER' | 'ANDROID'
  created_at: string
  updated_at: string
  lead_name?: string | null
  lead_code?: string | null
}

export interface CallSummary {
  date: string
  target_sec: number
  edit_window_sec: number
  talk_time_sec: number
  calls: number
  answered: number
  avg_sec: number
  today_calls: (CallLog & { lead_name: string; lead_code: string })[]
  week: { day: string; talk_time_sec: number }[]
  followups_due: FollowupLead[]
  followups_overdue: FollowupLead[]
}

export interface FollowupLead {
  id: number
  lead_code: string
  name: string
  phone: string
  course: string
  status: string
  follow_up_date: string
}

export interface CounselorCallRow {
  counsellor_id: string
  full_name: string
  email: string
  is_active: boolean
  target_sec: number
  calls: number
  answered: number
  talk_time_sec: number
  avg_sec: number
  last_activity: string | null
}

export interface TrendPoint {
  day: string
  counsellor_id: string
  full_name: string
  talk_time_sec: number
  calls: number
}

export interface AdminCallsOverview {
  from: string
  to: string
  rows: CounselorCallRow[]
  trend: TrendPoint[]
}

export interface AdminCallsList {
  total: number
  limit: number
  offset: number
  rows: (CallLog & {
    counsellor_id: string
    counsellor_name: string
    lead_code: string
    lead_name: string
    course: string
    phone: string
  })[]
}

export type CallFlagType =
  | 'LONG_CALL'
  | 'ANSWERED_NO_NOTES'
  | 'IDENTICAL_DURATIONS'
  | 'LATE_LOGGED'
  | 'GHOST_CONTACTED'

export interface CallFlag {
  type: CallFlagType
  call_id: number | null
  counsellor_id: string
  counsellor_name: string
  lead_id: number | null
  lead_code: string
  lead_name: string
  started_at: string | null
  duration_sec: number | null
  notes: string | null
  detail: string
}
