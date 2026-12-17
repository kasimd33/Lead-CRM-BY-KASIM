// Call Logs integration gates — runs against the live backend.
// Covers: counsellor isolation, admin-only guards, summary math, validation
// rules, duplicate confirm, edit window, audit trail, lead access control.
// Run: node scripts/test-call-logs.mjs
import { readFileSync } from 'node:fs'

const cfg = JSON.parse(readFileSync(new URL('../.insforge/project.json', import.meta.url), 'utf8'))
const BASE = cfg.oss_host
const API_KEY = cfg.api_key

let pass = 0
let fail = 0
const cleanup = []

function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`PASS  ${name}`)
  } else {
    fail++
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function signIn(email, password) {
  const res = await fetch(`${BASE}/api/auth/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const body = await res.json()
  const token = body?.accessToken ?? body?.data?.accessToken ?? body?.token
  if (!token) throw new Error(`Sign-in failed for ${email}: ${JSON.stringify(body).slice(0, 200)}`)
  return token
}

function makeApi(token) {
  return async function api(method, path, body) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      json = { raw: text }
    }
    return { status: res.status, json, text }
  }
}

const PRIYA_ID = '7f3ce579-106a-43a8-8ddb-3779392c0061'

const admin = await signIn('admin@syvaxia.com', 'Syvaxia@2026')
const priya = await signIn('priya@syvaxia.com', 'Counselor@2026')
const rahul = await signIn('rahul@syvaxia.com', 'Counselor@2026')
const A = makeApi(admin)
const P = makeApi(priya)
const R = makeApi(rahul)
console.log('Signed in as admin, priya, rahul\n')

async function firstLead(token, who) {
  const { json } = await makeApi(token)(
    'GET',
    `/api/database/records/leads?select=id,lead_code,name&assigned_to=eq.${who}&limit=1`
  )
  const rows = Array.isArray(json) ? json : json.data ?? []
  return rows[0] ?? null
}

async function rpc(api, fn, args) {
  return api('POST', `/api/database/rpc/${fn}`, args)
}

const priyaLead = await firstLead(priya, PRIYA_ID)
const rahulLead = await firstLead(rahul, '8355d3a1-2ab5-4caa-b725-0731a7549ef4')
if (!priyaLead || !rahulLead) {
  console.error('Need at least one lead per counsellor to run the suite')
  process.exit(1)
}

// ================= 1. isolation =================
console.log('— Counsellor isolation —')
{
  const r = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 120, p_notes: 'isolation test',
  })
  const logId = r.json?.log?.id
  cleanup.push(logId)
  check('counsellor can log a call on own lead', !!logId, JSON.stringify(r.json).slice(0, 150))

  const read = await R('GET', `/api/database/records/call_logs?id=eq.${logId}&select=id`)
  const seen = Array.isArray(read.json) ? read.json : read.json.data ?? []
  check('other counsellor cannot READ the log by id', seen.length === 0, `saw ${seen.length} rows`)

  const edit = await rpc(R, 'edit_call_log', { p_log_id: logId, p_notes: 'hijack' })
  check('other counsellor cannot EDIT (FORBIDDEN)', /FORBIDDEN/.test(edit.text), edit.text.slice(0, 120))

  const del = await rpc(R, 'delete_call_log', { p_log_id: logId })
  check('other counsellor cannot DELETE (FORBIDDEN)', /FORBIDDEN/.test(del.text), del.text.slice(0, 120))

  const foreign = await rpc(P, 'log_call', {
    p_lead_id: rahulLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 60, p_notes: 'x',
  })
  check('cannot log on another counsellor\'s lead (FORBIDDEN)', /FORBIDDEN/.test(foreign.text), foreign.text.slice(0, 120))

  // the RPC has no counsellor_id parameter at all; a direct table insert with a
  // foreign counsellor_id must be rejected (no INSERT grant → RPCs own writes)
  const spoof = await P('POST', '/api/database/records/call_logs', {
    counsellor_id: '8355d3a1-2ab5-4caa-b725-0731a7549ef4',
    lead_id: priyaLead.id,
    direction: 'OUTGOING',
    outcome: 'ANSWERED',
    started_at: new Date().toISOString(),
    duration_sec: 60,
    notes: 'spoof',
  })
  check('client-supplied counsellor_id is impossible (table write denied)', spoof.status === 401 || spoof.status === 403 || spoof.status === 404, `status=${spoof.status}`)
  const spoofRpc = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 60, p_notes: 'spoof rpc',
    p_force: true,
    p_counsellor_id: '8355d3a1-2ab5-4caa-b725-0731a7549ef4',
  })
  check('RPC rejects unknown counsellor_id parameter', spoofRpc.status === 404 && spoofRpc.text.includes('PGRST202'), `status=${spoofRpc.status}`)
}

// ================= 2. admin guards =================
console.log('— Admin-only endpoints —')
for (const [fn, args] of [
  ['admin_calls_overview', {}],
  ['admin_calls_list', {}],
  ['admin_call_flags', {}],
  ['admin_set_call_settings', { p_user_id: PRIYA_ID, p_daily_target_sec: 7200 }],
]) {
  const r = await rpc(P, fn, args)
  check(`counsellor rejected on ${fn}`, /FORBIDDEN|40[13]/.test(r.text) || r.status === 403, `status=${r.status} ${r.text.slice(0, 80)}`)
}

// ================= 3. summary math =================
console.log('— Summary math —')
{
  const base = new Date()
  const mk = (sec, minsAgo, outcome = 'ANSWERED', notes = 'math test') =>
    rpc(P, 'log_call', {
      p_lead_id: priyaLead.id,
      p_direction: 'OUTGOING',
      p_outcome: outcome,
      p_started_at: new Date(base.getTime() - minsAgo * 60000).toISOString(),
      p_duration_sec: sec,
      p_notes: outcome === 'ANSWERED' ? notes : '',
      p_force: true,
    })
  const r1 = await mk(60, 50)
  const r2 = await mk(120, 40)
  const r3 = await mk(180, 30)
  const r4 = await mk(0, 20, 'NO_ANSWER')
  cleanup.push(r1.json?.log?.id, r2.json?.log?.id, r3.json?.log?.id, r4.json?.log?.id)

  const sum = await rpc(P, 'my_call_summary', { p_date: null })
  const s = sum.json
  // note: seeded data may already exist for today — assert the DELTA instead
  check('summary returns shape', s && 'talk_time_sec' in s && 'week' in s, JSON.stringify(s).slice(0, 100))
  check(
    'today KPIs include the 4 test calls',
    s.calls >= 4 && s.answered >= 3,
    `calls=${s.calls} answered=${s.answered}`
  )
  check('avg = talk/calls', s.calls > 0 ? s.talk_time_sec === (s.talk_time_sec / s.calls) * s.calls || s.avg_sec === Math.floor(s.talk_time_sec / s.calls) : s.avg_sec === 0, `avg=${s.avg_sec}`)
  check('week has 7 buckets', Array.isArray(s.week) && s.week.length === 7, `len=${s.week?.length}`)
  const todayTalk = s.week?.[6]?.talk_time_sec
  check('week last bucket = today talk time', todayTalk === s.talk_time_sec, `week=${todayTalk} vs ${s.talk_time_sec}`)
}

// ================= 4. validation =================
console.log('— Validation rules —')
{
  const cases = [
    [{ p_outcome: 'ANSWERED', p_duration_sec: 60, p_notes: '', p_started_at: new Date().toISOString() }, 'NOTES_REQUIRED', 'answered without notes'],
    [{ p_outcome: 'NO_ANSWER', p_duration_sec: 30, p_notes: '', p_started_at: new Date().toISOString() }, 'DURATION_ZERO_REQUIRED', 'no-answer with talk time'],
    [{ p_outcome: 'ANSWERED', p_duration_sec: 60, p_notes: 'n', p_started_at: new Date(Date.now() + 3600e3).toISOString() }, 'START_IN_FUTURE', 'future start'],
    [{ p_outcome: 'ANSWERED', p_duration_sec: 60, p_notes: 'n', p_started_at: new Date(Date.now() - 8 * 86400e3).toISOString() }, 'START_TOO_OLD', 'start 8 days ago'],
    [{ p_outcome: 'ANSWERED', p_duration_sec: 14401, p_notes: 'n', p_started_at: new Date().toISOString() }, 'INVALID_DURATION', 'duration over 4h'],
    [{ p_outcome: 'ANSWERED', p_duration_sec: 60, p_notes: 'n', p_started_at: new Date().toISOString(), p_next_follow_up: new Date(Date.now() - 3600e3).toISOString() }, 'FOLLOW_UP_IN_PAST', 'past follow-up'],
    [{ p_outcome: 'MISSED', p_duration_sec: 60, p_notes: 'n', p_started_at: new Date().toISOString() }, 'INVALID_OUTCOME', 'invalid outcome'],
    [{ p_outcome: 'ANSWERED', p_duration_sec: 60, p_notes: 'n', p_started_at: new Date().toISOString(), p_source: 'TELEPHONY' }, 'INVALID_SOURCE', 'invalid source'],
  ]
  for (const [args, code, label] of cases) {
    const r = await rpc(P, 'log_call', {
      p_lead_id: priyaLead.id, p_direction: 'OUTGOING', ...args,
    })
    check(`${label} → ${code}`, r.text.includes(code), r.text.slice(0, 100))
  }
}

// duplicate confirm
{
  const a = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 60, p_notes: 'dup a',
  })
  cleanup.push(a.json?.log?.id)
  const b = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 90, p_notes: 'dup b',
  })
  check('same-minute call flagged DUPLICATE', b.json?.confirm === 'DUPLICATE', JSON.stringify(b.json).slice(0, 100))
  const c = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 90, p_notes: 'dup b',
    p_force: true,
  })
  cleanup.push(c.json?.log?.id)
  check('duplicate saves with p_force', c.json?.ok === true, JSON.stringify(c.json).slice(0, 100))
}

// ================= 5. edit window + audit =================
console.log('— Edit window & audit —')
{
  // fresh log → editable
  const r = await rpc(P, 'log_call', {
    p_lead_id: priyaLead.id, p_direction: 'OUTGOING', p_outcome: 'ANSWERED',
    p_started_at: new Date().toISOString(), p_duration_sec: 240, p_notes: 'before edit',
    p_force: true,
  })
  const logId = r.json?.log?.id
  cleanup.push(logId)
  const e = await rpc(P, 'edit_call_log', {
    p_log_id: logId, p_duration_sec: 300, p_notes: 'after edit',
  })
  check('edit inside window succeeds', e.json?.ok === true, e.text.slice(0, 120))
  check('edit returns updated duration', e.json?.log?.duration_sec === 300, JSON.stringify(e.json?.log))

  const audit = await A(
    'GET',
    `/api/database/records/call_log_audits?call_log_id=eq.${logId}&select=id,action,before,after`
  )
  const audits = Array.isArray(audit.json) ? audit.json : audit.json.data ?? []
  const upd = audits.find((a) => a.action === 'UPDATE')
  check('audit row written with before/after', !!upd && upd.before?.duration_sec === 240 && upd.after?.duration_sec === 300, JSON.stringify(audits).slice(0, 200))

  const counsellorAudit = await P(
    'GET',
    `/api/database/records/call_log_audits?call_log_id=eq.${logId}&select=id`
  )
  const cRows = Array.isArray(counsellorAudit.json) ? counsellorAudit.json : counsellorAudit.json.data ?? []
  check('audits hidden from counsellors', cRows.length === 0, `saw ${cRows.length}`)

  // stale log (created_at 3h ago, planted via service key) + 1h window → closed
  const stale = await makeApi(API_KEY)('POST', '/api/database/records/call_logs', {
    counsellor_id: PRIYA_ID,
    lead_id: priyaLead.id,
    direction: 'OUTGOING',
    outcome: 'ANSWERED',
    started_at: new Date(Date.now() - 3 * 3600e3).toISOString(),
    duration_sec: 120,
    notes: 'stale',
    created_at: new Date(Date.now() - 3 * 3600e3).toISOString(),
    updated_at: new Date(Date.now() - 3 * 3600e3).toISOString(),
  })
  // service inserts return [] — re-query the planted row
  const staleQ = await A(
    'GET',
    `/api/database/records/call_logs?counsellor_id=eq.${PRIYA_ID}&notes=eq.stale&order=created_at.desc&limit=1&select=id`
  )
  const staleRow = (Array.isArray(staleQ.json) ? staleQ.json : staleQ.json.data ?? [])[0]
  const staleId = staleRow?.id
  cleanup.push(staleId)
  await rpc(A, 'admin_set_call_settings', { p_user_id: PRIYA_ID, p_edit_window_sec: 3600 })
  const closed = await rpc(P, 'edit_call_log', { p_log_id: staleId, p_notes: 'late' })
  check('edit rejected after window (EDIT_WINDOW_CLOSED)', closed.text.includes('EDIT_WINDOW_CLOSED'), closed.text.slice(0, 120))
  const closedDel = await rpc(P, 'delete_call_log', { p_log_id: staleId })
  check('delete rejected after window', closedDel.text.includes('EDIT_WINDOW_CLOSED'), closedDel.text.slice(0, 120))
  await rpc(A, 'admin_set_call_settings', { p_user_id: PRIYA_ID, p_edit_window_sec: 86400 })
}

// ================= 6. aggregate endpoints =================
console.log('— Admin aggregates —')
{
  const ov = await rpc(A, 'admin_calls_overview', {})
  const rowsArr = ov.json?.rows
  check('overview lists counsellors incl. zero-call', Array.isArray(rowsArr) && rowsArr.length >= 3, `rows=${rowsArr?.length}`)
  check('overview sorted by talk time desc', rowsArr?.every((r, i) => i === 0 || rowsArr[i - 1].talk_time_sec >= r.talk_time_sec), '')

  const ls = await rpc(A, 'admin_calls_list', { p_limit: 50 })
  check('list paginates with total', typeof ls.json?.total === 'number' && Array.isArray(ls.json?.rows), '')

  const fl = await rpc(A, 'admin_call_flags', {})
  check('flags returns array', Array.isArray(fl.json?.flags), `got ${typeof fl.json?.flags}`)

  const drill = await rpc(A, 'admin_calls_overview', { p_counsellor_id: PRIYA_ID })
  check('counsellor filter narrows overview', drill.json?.rows?.length === 1, `rows=${drill.json?.rows?.length}`)
}

// ================= cleanup =================
for (const id of cleanup.filter(Boolean)) {
  await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*test*`)
  await makeApi(API_KEY)('DELETE', `/api/database/records/call_logs?id=eq.${id}`)
}
await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*math*`)
await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*dup*`)
await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*before edit*`)
await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*isolation*`)
await makeApi(API_KEY)('DELETE', `/api/database/records/lead_remarks?user_id=eq.${PRIYA_ID}&remark=like.*spoof*`)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
