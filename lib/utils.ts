import { WHATSAPP_TEMPLATES } from './constants'
import type { LeadRow } from './types'

/** IST "today" as YYYY-MM-DD, safe across midnight. */
export function istToday(): string {
  const now = new Date()
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().slice(0, 10)
}

/** Days between an ISO date and IST today. */
export function daysFromToday(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null
  const today = istToday()
  const a = new Date(today + 'T00:00:00Z').getTime()
  const b = new Date(isoDate.slice(0, 10) + 'T00:00:00Z').getTime()
  return Math.round((b - a) / 86400000)
}

/** Normalize raw phone input: strip +91 / spaces / dashes → 10-digit or ''. */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/[^0-9]/g, '')
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  return digits.length === 10 ? digits : digits.slice(0, 10)
}

export function isValidPhone(phone: string): boolean {
  return /^[6-9][0-9]{9}$/.test(phone)
}

/** Title-case autoformat for names. */
export function titleCase(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

export function isValidEmail(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
}

/** Joining month options: Immediate, Undecided + next 6 calendar months (YYYY-MM). */
export function joiningMonthOptions(): { value: string; label: string }[] {
  const opts = [
    { value: 'Immediate', label: 'Immediate' },
    { value: 'Undecided', label: 'Undecided' },
  ]
  const now = new Date()
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000)
  for (let i = 0; i < 6; i++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + i, 1))
    const value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    const label = d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    opts.push({ value, label })
  }
  return opts
}

export function joiningMonthLabel(value: string): string {
  if (!value) return '—'
  if (value === 'Immediate' || value === 'Undecided') return value
  const [y, m] = value.split('-').map(Number)
  if (!y || !m) return value
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** Date quick-chips for the call logger. */
export function dateChips(): { label: string; value: string }[] {
  const base = new Date(istToday() + 'T00:00:00Z')
  const add = (n: number) => new Date(base.getTime() + n * 86400000).toISOString().slice(0, 10)
  // Next Monday (1-7 days ahead)
  const dow = base.getUTCDay()
  const toMonday = dow === 1 ? 7 : ((8 - dow) % 7) + (dow === 0 ? 1 : 0)
  const monday = dow === 0 ? 1 : toMonday === 0 ? 7 : toMonday
  return [
    { label: 'Tomorrow', value: add(1) },
    { label: '+2 Days', value: add(2) },
    { label: 'Next Monday', value: add(monday) },
  ]
}

export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function formatIstDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

/** Compact table date — "12 Dec". */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  })
}

const SHEET_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Legacy-master-sheet date format: "26-Nov-26" (dd-MMM-yy, IST). */
export function sheetDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000)
  const day = String(ist.getUTCDate()).padStart(2, '0')
  const month = SHEET_MONTHS[ist.getUTCMonth()]!
  const year = String(ist.getUTCFullYear()).slice(-2)
  return `${day}-${month}-${year}`
}

/** Relative time — "2h ago", "3d ago", fallback to shortDate beyond 30d. */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '—'
  const diff = Date.now() - then
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days <= 30) return `${days}d ago`
  return shortDate(iso)
}

/** Initials for owner avatars — "Anil Kumar" → "AK". */
export function initials(name: string | null | undefined): string {
  if (!name) return '·'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '·'
}

export function formatInr(n: number): string {
  return '₹' + n.toLocaleString('en-IN')
}

export function whatsappUrl(lead: Pick<LeadRow, 'name' | 'phone' | 'course' | 'language'>): string {
  const template = WHATSAPP_TEMPLATES[lead.language] ?? WHATSAPP_TEMPLATES['English']
  const text = template
    .replaceAll('{name}', lead.name.split(' ')[0])
    .replaceAll('{course}', lead.course)
    .replaceAll('{link}', 'https://syvaxia.com/syllabus')
  return `https://wa.me/91${lead.phone}?text=${encodeURIComponent(text)}`
}

/** Guard CSV cells against spreadsheet formula injection (=, +, -, @ prefixes). */
function csvSafe(value: string): string {
  return /^[=+\-@]/.test(value) ? `'${value}` : value
}

/** RFC-4180-safe CSV cell (handles multiline remarks, quotes, commas). */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = csvSafe(String(value))
  if (/[",\n\r]/.test(s)) return `"${s.replaceAll('"', '""')}"`
  return s
}

export function toCsv(rows: Record<string, unknown>[], columns: { key: string; header: string }[]): string {
  const header = columns.map((c) => csvCell(c.header)).join(',')
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(','))
  return [header, ...body].join('\r\n')
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Alias used by 21st.dev-style components. */
export const cn = cx

/** Friendly message for RPC-raised business errors. Handles Error objects,
 * InsForge plain-object errors ({ message } / { error: { message } }), and
 * anything else via JSON fallback. */
export function rpcErrorMessage(error: unknown): string {
  let raw: string
  if (error instanceof Error) {
    raw = error.message
  } else if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>
    const inner = (e.error && typeof e.error === 'object' ? (e.error as Record<string, unknown>) : null) ?? null
    raw =
      (typeof e.message === 'string' && e.message) ||
      (inner && typeof inner.message === 'string' && inner.message) ||
      (typeof e.detail === 'string' && e.detail) ||
      JSON.stringify(error)
  } else {
    raw = String(error ?? '')
  }
  const message = raw
  const map: Record<string, string> = {
    FOLLOW_UP_REQUIRED: 'A next Follow-up Date is mandatory for active leads.',
    FOLLOW_UP_IN_PAST: 'Follow-up Date cannot be in the past (IST).',
    ENROLL_REQUIRES_BUDGET: 'Enrolling requires Budget Told (₹) greater than 0.',
    ENROLL_REQUIRES_JOINING_MONTH: 'Enrolling requires a Joining Month.',
    LOST_REQUIRES_REASON: 'Marking Lost requires a loss reason.',
    INVALID_PHONE: 'Phone must be a valid 10-digit Indian mobile number.',
    INVALID_NAME: 'Name must be at least 2 characters.',
    LEAD_NOT_FOUND: 'Lead not found.',
    FORBIDDEN: 'You do not have access to this lead.',
    AUTH_REQUIRED: 'Your session expired. Please sign in again.',
    INVALID_DIRECTION: 'Direction must be Outgoing or Incoming.',
    INVALID_OUTCOME: 'Select a valid call outcome.',
    INVALID_SOURCE: 'Invalid call source.',
    INVALID_DURATION: 'Duration must be between 0 and 4 hours.',
    INVALID_STARTED_AT: 'Call start time is missing or invalid.',
    DURATION_ZERO_REQUIRED: 'No-answer, Busy and Switched-off calls must have 0 talk time.',
    NOTES_REQUIRED: 'Notes are required when the call was answered.',
    START_IN_FUTURE: 'Call start time cannot be in the future.',
    START_TOO_OLD: 'Calls older than 7 days cannot be logged.',
    LOG_NOT_FOUND: 'Call log not found.',
    EDIT_WINDOW_CLOSED: 'The edit window for this call has closed.',
    NOT_A_COUNSELOR: 'Settings can only be applied to counselor accounts.',
  }
  for (const [code, msg] of Object.entries(map)) {
    if (message.includes(code)) return msg
  }
  return message || 'Something went wrong. Please retry.'
}

/** Talk time as "1h 12m" / "8m" — compact, human. 0 → "0m". */
export function formatTalkTime(sec: number | null | undefined): string {
  const s = Math.max(0, Math.round(sec ?? 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  return `${m}m`
}

/** Stopwatch format — mm:ss below an hour, h:mm:ss above. */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const mm = String(m).padStart(2, '0')
  const sss = String(ss).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${sss}` : `${mm}:${sss}`
}

/** Parse a "mm:ss" / "h:mm:ss" duration field into seconds. NaN when empty or malformed. */
export function parseClock(raw: string): number {
  if (!raw.trim()) return NaN
  const parts = raw.trim().split(':').map((x) => Number(x))
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN
  if (parts.length === 1) return parts[0]!
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
  return NaN
}

/** IST calendar day (YYYY-MM-DD) of a UTC timestamp. */
export function istDateOf(iso: string): string {
  return new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
}
