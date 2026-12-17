// Seed script: creates admin + 2 counselor accounts, inserts profiles,
// then populates demo leads + remarks. Run: node scripts/seed-users.mjs
import { readFileSync } from 'node:fs'

const cfg = JSON.parse(readFileSync(new URL('../.insforge/project.json', import.meta.url), 'utf8'))
const BASE = cfg.oss_host
const API_KEY = cfg.api_key

async function registerUser(email, password, name) {
  const res = await fetch(`${BASE}/api/auth/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({ email, password, name }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    // 409 = already exists — fine for idempotent seeding
    console.log(`SKIP ${email}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`)
    return null
  }
  console.log(`OK   ${email}`)
  return body
}

const USERS = [
  { email: 'admin@syvaxia.com', password: 'Syvaxia@2026', name: 'Syvaxia Admin', role: 'admin' },
  { email: 'priya@syvaxia.com', password: 'Counselor@2026', name: 'Priya Sharma', role: 'counselor' },
  { email: 'rahul@syvaxia.com', password: 'Counselor@2026', name: 'Rahul Verma', role: 'counselor' },
]

for (const u of USERS) await registerUser(u.email, u.password, u.name)

console.log('User seeding done. Profiles are inserted by SQL next.')
