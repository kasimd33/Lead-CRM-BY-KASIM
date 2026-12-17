// Seed: 5 counsellors + 14 days of realistic call logs, audits, settings.
// Run: node scripts/seed-call-logs.mjs   (idempotent — skips if already seeded)
import { readFileSync } from 'node:fs'

const cfg = JSON.parse(readFileSync(new URL('../.insforge/project.json', import.meta.url), 'utf8'))
const BASE = cfg.oss_host
const API_KEY = cfg.api_key
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` }

const NEW_COUNSELORS = [
  { email: 'anita.desai@syvaxia.com', name: 'Anita Desai', target: 7200 },  // 2h
  { email: 'vikram.rao@syvaxia.com', name: 'Vikram Rao', target: 9000 },    // 2.5h
  { email: 'sneha.iyer@syvaxia.com', name: 'Sneha Iyer', target: 7200 },
  { email: 'arjun.mehta@syvaxia.com', name: 'Arjun Mehta', target: 10800 }, // 3h
  { email: 'deepika.nair@syvaxia.com', name: 'Deepika Nair', target: 7200 },
]

// weighted outcome mix for a dialing day
const OUTCOMES = [
  ['ANSWERED', 0.52],
  ['NO_ANSWER', 0.18],
  ['BUSY', 0.08],
  ['SWITCHED_OFF', 0.06],
  ['WRONG_NUMBER', 0.05],
  ['CALL_BACK_LATER', 0.11],
]

const NOTES = [
  'Asked about SAP FICO fees and batch timings. Shared the brochure; demo scheduled for Saturday 11 AM.',
  'Wanted weekend-only batches. Explained the Saturday practical track, follow-up after salary credit.',
  'Compared us with a Bangalore institute. Discussed placement support and alumni referrals.',
  'Strong interest in Data Science. Needs EMI option — will confirm with the finance team.',
  'Parent called about placement record for AI/ML. Shared stats, parent to discuss with son.',
  'Requested syllabus PDF on WhatsApp. Sent; will call back Thursday evening.',
  'Price-sensitive. Offered early-bird discount window, decision expected next week.',
  'Working professional, only available after 8 PM. Scheduled a late-evening demo.',
  'Confirmed enrollment interest, will visit the center this weekend to complete formalities.',
  'Referred by a current student. Warm lead, booked a campus visit.',
]

function pick(list) {
  const r = Math.random()
  let acc = 0
  for (const [v, p] of list) {
    acc += p
    if (r <= acc) return v
  }
  return list[list.length - 1][0]
}

function rand(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function pickNoted(list) {
  return list[rand(0, list.length - 1)]
}

/** IST datetime for N days ago at h:m local → UTC ISO */
function istAgo(daysBack, h, m) {
  const nowUtc = Date.now()
  const istOffset = 5.5 * 3600 * 1000
  const istNow = new Date(nowUtc + istOffset)
  const day = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()))
  const target = new Date(day.getTime() - daysBack * 86400000 + (h * 60 + m) * 60000)
  return new Date(target.getTime() - istOffset).toISOString()
}

async function api(path, method = 'GET', body) {
  const res = await fetch(`${BASE}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text }
  }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`)
  return json
}

// ---- 1. create users ----
async function registerUser(email, password, name) {
  const res = await fetch(`${BASE}/api/auth/users`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ email, password, name }),
  })
  if (res.ok) console.log(`user created  ${email}`)
  else console.log(`user exists   ${email} (${res.status})`)
}

for (const c of NEW_COUNSELORS) {
  await registerUser(c.email, 'Counselor@2026', c.name)
}

// ---- 2. profiles ----
async function counselorProfiles() {
  const res = await api('/api/database/records/profiles?select=id,email,full_name,role,is_active&role=eq.counselor&is_active=eq.true')
  return Array.isArray(res) ? res : res.data ?? res.rows ?? []
}

let rows = await counselorProfiles()
const allUsers = Array.isArray(await api('/api/auth/users'))
  ? await api('/api/auth/users')
  : (await api('/api/auth/users')).data ?? []
const userByEmail = Object.fromEntries(allUsers.map((u) => [u.email, u]))

const byEmail = Object.fromEntries(rows.map((r) => [r.email, r.id]))
const missing = NEW_COUNSELORS.filter((c) => !byEmail[c.email])
if (missing.length > 0) {
  for (const c of missing) {
    const u = userByEmail[c.email]
    if (!u) throw new Error(`no auth user for ${c.email}`)
    try {
      await api('/api/database/records/profiles', 'POST', {
        id: u.id, email: c.email, full_name: c.name, role: 'counselor', is_active: true,
      })
      console.log(`profile created ${c.email}`)
    } catch {
      console.log(`profile exists  ${c.email}`)
    }
  }
  rows = await counselorProfiles()
}
for (const r of rows) byEmail[r.email] = r.id

// ---- 3. skip if already seeded ----
const existing = await api('/api/database/records/call_logs?select=id&limit=1')
const existingRows = Array.isArray(existing) ? existing : existing.data ?? []
if (existingRows.length > 0) {
  console.log('call_logs already seeded — nothing to do.')
  process.exit(0)
}

// ---- 4. settings (upsert-tolerant) ----
for (const c of NEW_COUNSELORS) {
  const uid = byEmail[c.email]
  if (!uid) throw new Error(`no profile id for ${c.email} — repair profiles first`)
  try {
    await api('/api/database/records/counselor_call_settings', 'POST', {
      user_id: uid, daily_target_sec: c.target, edit_window_sec: 86400,
    })
  } catch {
    await api(`/api/database/records/counselor_call_settings?user_id=eq.${uid}`, 'PATCH', {
      daily_target_sec: c.target, edit_window_sec: 86400,
    })
  }
}
console.log(`settings for ${NEW_COUNSELORS.length} counsellors`)

// ---- 5. reassign some leads so each counsellor owns a pool ----
const leads = await api('/api/database/records/leads?select=id,lead_code,name,assigned_to,status&limit=500')
const leadRows = Array.isArray(leads) ? leads : leads.data ?? []
const counselorIds = rows.map((r) => r.id)
const roundRobin = (i) => counselorIds[i % counselorIds.length]

// spread all leads evenly across the 7 counsellors (admin's included)
let i = 0
for (const l of leadRows) {
  const owner = roundRobin(i++)
  if (l.assigned_to !== owner) {
    await api(`/api/database/records/leads?id=eq.${l.id}`, 'PATCH', { assigned_to: owner })
    l.assigned_to = owner
  }
}
console.log(`leads spread across ${counselorIds.length} counsellors`)

// ---- 6. generate 14 days of logs ----
const logs = []
const remarks = []
const nowIstHour = new Date(Date.now() + 5.5 * 3600 * 1000).getUTCHours()

for (const r of rows) {
  const leadPool = leadRows.filter((l) => l.assigned_to === r.id)
  if (leadPool.length === 0) continue
  for (let d = 13; d >= 0; d--) {
    // Sunday lighter; skip "today" hours in the future
    const dow = new Date(istAgo(d, 12, 0)).getUTCDay()
    const callsToday = dow === 0 ? rand(2, 5) : rand(6, 12)
    let cursorH = 9, cursorM = rand(30, 55)
    for (let c = 0; c < callsToday; c++) {
      const started = istAgo(d, cursorH, cursorM)
      if (new Date(started).getTime() > Date.now() - 60000) break
      const outcome = pick(OUTCOMES)
      const answered = outcome === 'ANSWERED'
      let duration = 0
      if (answered) {
        duration = Math.random() < 0.08 ? rand(600, 1500) : rand(45, 420)
      }
      // two deliberately suspicious patterns for the flags engine
      if (r.full_name === 'Vikram Rao' && answered && c % 3 === 0) duration = 180 // identical durations
      const notes = answered || outcome === 'CALL_BACK_LATER'
        ? (Math.random() < 0.12 && answered ? '' : pickNoted(NOTES)) // a few answered-with-no-notes
        : ''
      const followUp = ['CALL_BACK_LATER', 'ANSWERED'].includes(outcome) && Math.random() < 0.5
        ? istAgo(d - rand(1, 4), 11, rand(0, 59))
        : null
      const lateLogged = Math.random() < 0.02
      const createdAt = lateLogged
        ? new Date(new Date(started).getTime() + 45 * 60000).toISOString()
        : new Date(new Date(started).getTime() + rand(20, 180) * 1000).toISOString()
      logs.push({
        counsellor_id: r.id,
        lead_id: pickNoted(leadPool).id,
        direction: Math.random() < 0.85 ? 'OUTGOING' : 'INCOMING',
        outcome,
        started_at: started,
        duration_sec: duration,
        notes,
        next_follow_up: followUp,
        source: 'MANUAL',
        created_at: createdAt,
        updated_at: createdAt,
      })
      if (answered) {
        remarks.push({
          lead_id: logs[logs.length - 1].lead_id,
          user_id: r.id,
          channel: 'Call',
          remark: `Call — ANSWERED · ${String(cursorH).padStart(2, '0')}:${String(cursorM).padStart(2, '0')} · ${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}${notes ? '\n' + notes : ''}`,
          created_at: createdAt,
        })
      }
      // advance the clock by call + gap
      const advance = Math.max(3, Math.ceil(duration / 60)) + rand(4, 18)
      cursorM += advance
      while (cursorM >= 60) {
        cursorM -= 60
        cursorH += 1
      }
      if (cursorH >= 19) break
    }
  }
}

// one long call (flags: LONG_CALL) for Priya on day -3
const priya = rows.find((r) => r.email === 'priya@syvaxia.com')
if (priya) {
  const pool = leadRows.filter((l) => l.assigned_to === priya.id)
  if (pool.length > 0) {
    logs.push({
      counsellor_id: priya.id, lead_id: pool[0].id, direction: 'OUTGOING',
      outcome: 'ANSWERED', started_at: istAgo(3, 15, 5), duration_sec: 3900,
      notes: 'Long counselling session — full course walkthrough, fee negotiation, parent on speaker.',
      next_follow_up: null, source: 'MANUAL',
      created_at: istAgo(3, 16, 10), updated_at: istAgo(3, 16, 10),
    })
  }
}

// ---- 7. insert in batches ----
for (let off = 0; off < logs.length; off += 100) {
  await api('/api/database/records/call_logs', 'POST', logs.slice(off, off + 100))
}
for (let off = 0; off < remarks.length; off += 100) {
  await api('/api/database/records/lead_remarks', 'POST', remarks.slice(off, off + 100))
}
console.log(`inserted ${logs.length} call logs, ${remarks.length} timeline remarks`)

// ---- 8. stamp leads' last_contacted from the freshest log ----
const latest = new Map()
for (const l of logs) {
  const cur = latest.get(l.lead_id)
  if (!cur || l.started_at > cur) latest.set(l.lead_id, l.started_at)
}
let stamped = 0
for (const [leadId, at] of latest) {
  await api(`/api/database/records/leads?id=eq.${leadId}`, 'PATCH', { last_contacted: at })
  stamped++
}
console.log(`stamped last_contacted on ${stamped} leads`)
console.log('Seed complete.')
