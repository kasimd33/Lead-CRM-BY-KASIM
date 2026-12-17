// Pre-launch verification gate — runs against the live backend.
// Covers: RBAC isolation, duplicate prevention, mandatory follow-up,
// terminal exit validation, role-change authorization.
import { readFileSync } from 'node:fs'

const cfg = JSON.parse(readFileSync(new URL('../.insforge/project.json', import.meta.url), 'utf8'))
const BASE = cfg.oss_host
const ANON = cfg.api_key  // not used for user flows; we sign in per user

let pass = 0
let fail = 0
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

async function api(token, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text }
  }
  return { status: res.status, json }
}

const PRIYA_ID = '7f3ce579-106a-43a8-8ddb-3779392c0061'
const RAHUL_ID = '8355d3a1-2ab5-4caa-b725-0731a7549ef4'

// ---- sign in ----
const admin = await signIn('admin@syvaxia.com', 'Syvaxia@2026')
const priya = await signIn('priya@syvaxia.com', 'Counselor@2026')
const rahul = await signIn('rahul@syvaxia.com', 'Counselor@2026')
console.log('Signed in as admin, priya, rahul\n')

// ---- Gate: RBAC data isolation ----
const adminView = await api(admin, 'GET', '/api/database/records/crm_leads_view?select=id,lead_id,assigned_to,status,budget_told')
check('admin sees all leads (>=13)', (adminView.json ?? []).length >= 13, `got ${(adminView.json ?? []).length}`)

const priyaView = await api(priya, 'GET', '/api/database/records/crm_leads_view?select=id,lead_id,assigned_to,status,budget_told')
const priyaRows = priyaView.json ?? []
check(
  'priya sees only her own leads',
  priyaRows.length > 0 && priyaRows.every((r) => r.assigned_to === PRIYA_ID),
  `got ${priyaRows.length} rows`
)

const rahulView = await api(rahul, 'GET', '/api/database/records/crm_leads_view?select=id,lead_id,assigned_to,status,budget_told')
const rahulRows = rahulView.json ?? []
check(
  'rahul sees only his own leads',
  rahulRows.length > 0 && rahulRows.every((r) => r.assigned_to === RAHUL_ID),
  `got ${rahulRows.length} rows`
)

// direct row-level access cross-counselor
const rahulLeadId = rahulRows[0]?.id
const crossRead = await api(priya, 'GET', `/api/database/records/crm_leads_view?id=eq.${rahulLeadId}&select=lead_id`)
check('priya cannot read rahul lead by id', (crossRead.json ?? []).length === 0)

const crossUpdate = await api(priya, 'PATCH', `/api/database/records/leads?id=eq.${rahulLeadId}`, { city: 'HACKED' })
const afterUpdate = await api(rahul, 'GET', `/api/database/records/leads?id=eq.${rahulLeadId}&select=city`)
check(
  'priya cannot update rahul lead (RLS)',
  ((afterUpdate.json ?? [])[0]?.city ?? '') !== 'HACKED',
  `patch status ${crossUpdate.status}, city now: ${(afterUpdate.json ?? [])[0]?.city}`
)

// remarks isolation
const rahulRemark = await api(rahul, 'GET', `/api/database/records/lead_remarks?lead_id=eq.${rahulLeadId}&select=id`)
const crossRemarks = await api(priya, 'GET', `/api/database/records/lead_remarks?lead_id=eq.${rahulLeadId}&select=id`)
check('rahul reads own remarks', (rahulRemark.json ?? []).length > 0)
check('priya blocked from rahul remarks', (crossRemarks.json ?? []).length === 0, `got ${(crossRemarks.json ?? []).length}`)

// ---- Gate: duplicate prevention (RPC level) ----
const dup = await api(priya, 'POST', '/api/database/rpc/create_lead', {
  p_name: 'Anil Kumar Duplicate',
  p_phone: '9845012345',
  p_course: 'SAP FICO',
  p_source: 'Website',
})
check('exact phone+course duplicate blocked', dup.json?.result === 'duplicate', JSON.stringify(dup.json)?.slice(0, 120))

// unique phone per run so the gate is idempotent
const freshPhone = '98' + String(Date.now()).slice(-8)
const cross = await api(priya, 'POST', '/api/database/rpc/create_lead', {
  p_name: 'Anil Kumar Cross Course',
  p_phone: freshPhone,
  p_course: 'SAP MM',
  p_source: 'Website',
})
check(
  'cross-course first insert routed to counselor',
  cross.json?.result === 'created' && cross.json?.counselor_id === PRIYA_ID,
  JSON.stringify(cross.json)?.slice(0, 120)
)

// now priya exists for freshPhone; rahul creating same phone+course must route to priya
const crossRahul = await api(rahul, 'POST', '/api/database/rpc/create_lead', {
  p_name: 'Anil Kumar Cross Course',
  p_phone: freshPhone,
  p_course: 'SAP ABAP',
  p_source: 'Website',
})
check(
  'cross-course routed to existing owner across counselors',
  crossRahul.json?.result === 'cross_course' && crossRahul.json?.counselor_id === PRIYA_ID,
  JSON.stringify(crossRahul.json)?.slice(0, 120)
)

// ---- Gate: mandatory follow-up (backend schema rejection) ----
const meraLead = priyaRows.find((r) => r.status !== 'Enrolled' && r.status !== 'Lost')
if (!meraLead) throw new Error('priya has no active lead to test with')

// backend CHECK: an active-status lead can never have a NULL follow-up date
const nullFollowUpPatch = await api(priya, 'PATCH', `/api/database/records/leads?id=eq.${meraLead.id}`, {
  follow_up_date: null,
})
const rowAfterPatch = await api(priya, 'GET', `/api/database/records/leads?id=eq.${meraLead.id}&select=follow_up_date`)
check(
  'active lead follow-up date cannot be nulled (DB CHECK)',
  nullFollowUpPatch.status >= 400 || (rowAfterPatch.json ?? [])[0]?.follow_up_date !== null,
  `patch status ${nullFollowUpPatch.status} ${JSON.stringify(nullFollowUpPatch.json).slice(0, 120)}`
)

const pastFollowUp = await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'test past follow-up',
  p_follow_up_date: '2020-01-01',
})
check(
  'past follow-up rejected',
  pastFollowUp.status !== 200 && JSON.stringify(pastFollowUp.json).includes('FOLLOW_UP_IN_PAST'),
  `status ${pastFollowUp.status}`
)

const validSave = await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'QA gate: valid atomic save',
  p_channel: 'Call',
  p_follow_up_date: new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10),
})
check('valid atomic save succeeds', validSave.status === 200 && validSave.json?.ok === true, JSON.stringify(validSave.json)?.slice(0, 120))

// ---- Gate: terminal exit validation ----
const enrollNoBudget = await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'trying to enroll without budget',
  p_status: 'Enrolled',
})
check(
  'enroll without budget rejected',
  JSON.stringify(enrollNoBudget.json).includes('ENROLL_REQUIRES_BUDGET'),
  JSON.stringify(enrollNoBudget.json)?.slice(0, 120)
)

const enrollNoMonth = await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'trying to enroll without joining month',
  p_status: 'Enrolled',
  p_budget_told: 50000,
})
check(
  'enroll without joining month rejected',
  JSON.stringify(enrollNoMonth.json).includes('ENROLL_REQUIRES_JOINING_MONTH'),
  JSON.stringify(enrollNoMonth.json)?.slice(0, 120)
)

const enrollValid = await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'QA: enrolling with full details',
  p_status: 'Enrolled',
  p_budget_told: 45000,
  p_joining_month: 'Immediate',
})
check('valid enroll succeeds', enrollValid.status === 200 && enrollValid.json?.ok === true, JSON.stringify(enrollValid.json)?.slice(0, 120))

// follow-up cleared on terminal status
const enrolledRow = await api(priya, 'GET', `/api/database/records/crm_leads_view?id=eq.${meraLead.id}&select=status,follow_up_date,days_to_followup`)
const er = (enrolledRow.json ?? [])[0]
check('enrolled lead has cleared follow-up + CLOSED', er?.status === 'Enrolled' && er?.follow_up_date === null, JSON.stringify(er))

const lostNoReason = await api(rahul, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: rahulLeadId,
  p_remark: 'trying to mark lost without reason',
  p_status: 'Lost',
})
check(
  'lost without reason rejected',
  JSON.stringify(lostNoReason.json).includes('LOST_REQUIRES_REASON'),
  JSON.stringify(lostNoReason.json)?.slice(0, 120)
)

// restore the test lead to Contacted for demo cleanliness
await api(priya, 'POST', '/api/database/rpc/save_call_log', {
  p_lead_id: meraLead.id,
  p_remark: 'QA cleanup: reactivated lead',
  p_status: 'Contacted',
  p_budget_told: meraLead.budget_told,
  p_follow_up_date: new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10),
  p_joining_month: null,
})

// ---- Gate: authorization on role management ----
const priyaRole = await api(priya, 'POST', '/api/database/rpc/set_user_role', {
  p_user_id: RAHUL_ID,
  p_role: 'admin',
})
check('counselor cannot change roles', priyaRole.status !== 200, JSON.stringify(priyaRole.json)?.slice(0, 120))

const adminRole = await api(admin, 'POST', '/api/database/rpc/set_user_role', {
  p_user_id: RAHUL_ID,
  p_role: 'counselor',
})
check('admin can set roles', adminRole.status === 200 && adminRole.json?.ok === true)

// remarks append-only: DELETE may return 204 with 0 affected rows — verify row survives
const someRemark = await api(rahul, 'GET', `/api/database/records/lead_remarks?lead_id=eq.${rahulLeadId}&select=id&limit=1`)
const remarkId = (someRemark.json ?? [])[0]?.id
if (remarkId) {
  const delRes = await api(priya, 'DELETE', `/api/database/records/lead_remarks?id=eq.${remarkId}`)
  const stillThere = await api(rahul, 'GET', `/api/database/records/lead_remarks?id=eq.${remarkId}&select=id`)
  check(
    'remarks are append-only (cross-counselor delete blocked)',
    (stillThere.json ?? []).length === 1,
    `delete status ${delRes.status}, rows after: ${(stillThere.json ?? []).length}`
  )
  // and rahul (owner) cannot delete either — no DELETE grant/policy at all
  const delOwner = await api(rahul, 'DELETE', `/api/database/records/lead_remarks?id=eq.${remarkId}`)
  const stillThere2 = await api(rahul, 'GET', `/api/database/records/lead_remarks?id=eq.${remarkId}&select=id`)
  check(
    'remarks are append-only (owner delete blocked too)',
    (stillThere2.json ?? []).length === 1,
    `delete status ${delOwner.status}, rows after: ${(stillThere2.json ?? []).length}`
  )
} else {
  check('remarks are append-only', false, 'no remark found to test')
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
