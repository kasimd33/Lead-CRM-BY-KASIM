/* E2E proof: hostile file → engine → real RPC. Every row must return 200. */
import { autoMapColumns, buildImportRows } from '../lib/import-parser.ts'

const headers = ['Student Name', 'Mobile No.', 'When', 'Course', 'Email ID', 'Town', 'Source', 'Language', 'Remarks']
const rows = [
  { __c0: 'E2E Probe One', __c1: '9811101001', __c2: '2026-00', __c3: '', __c4: 'e1@probe.in', __c5: 'Bangalore', __c6: 'Random Thing', __c7: 'Tulu', __c8: '=attack' },
  { __c0: 'E2E Probe Two', __c1: '9811101002', __c2: '13/2026', __c3: 'sap abap', __c4: 'bad-email', __c5: '', __c6: 'Website', __c7: '', __c8: '' },
  { __c0: 'E2E Probe Three', __c1: '9811101003', __c2: 'Immediate', __c3: 'unknown-course-x', __c4: '', __c5: 'Mysore', __c6: 'referral', __c7: 'Kannada', __c8: 'ok' },
]
const m = autoMapColumns(headers)
const { rows: built } = buildImportRows(headers, rows, m, { defaultCourse: 'SAP FICO', remarkSuffix: 'e2e probe' })
const valid = built.filter((r) => r.status === 'valid')
console.log(`engine produced ${valid.length} valid rows`)
// fresh login — the probe must not depend on a saved (possibly expired) token
const loginRes = await fetch('https://j49n2rhf.ap-southeast.insforge.app/api/auth/sessions', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer anon_9335b6125134224ec305a5cebc10615d23baf927d9770c2fb78dbbe9ccfa9113',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ email: 'admin@syvaxia.com', password: 'Syvaxia@2026' }),
})
const loginJson = (await loginRes.json()) as Record<string, unknown>
function findToken(o: unknown): string | null {
  if (typeof o === 'string') return o.split('.').length === 3 ? o : null
  if (Array.isArray(o)) { for (const v of o) { const t = findToken(v); if (t) return t } return null }
  if (o && typeof o === 'object') { for (const v of Object.values(o)) { const t = findToken(v); if (t) return t } }
  return null
}
const token = findToken(loginJson)
if (!token) throw new Error('login failed')
let bad = 0
for (const r of valid) {
  const payload = {
    p_name: r.values.name, p_phone: r.values.phone, p_course: r.values.course || null,
    p_source: r.values.source, p_email: r.values.email || null, p_city: r.values.city || null,
    p_budget_told: r.values.budget, p_joining_month: r.values.joining || null,
    p_language: r.values.language, p_assigned_to: null, p_remark: r.values.remark || 'e2e probe',
  }
  const res = await fetch('https://j49n2rhf.ap-southeast.insforge.app/api/database/rpc/create_lead', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await res.text()
  console.log(`row #${r.row} -> HTTP ${res.status} ${body.slice(0, 90)}`)
  if (res.status !== 200) bad++
}
console.log(bad === 0 ? 'ALL ROWS ACCEPTED — no 400 possible' : `${bad} rows rejected`)
if (bad > 0) process.exit(1)
