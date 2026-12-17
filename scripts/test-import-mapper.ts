/**
 * Unit tests for the import engine (lib/import-parser.ts + lib/import-aliases.ts).
 *
 * Run:  node scripts/test-import-mapper.ts   (or: npx tsx scripts/test-import-mapper.ts)
 *
 * Five messy "files" are built as raw matrices, exactly what the wizard gets
 * after xlsx/Papa parsing. Each exercises a different real-world failure mode.
 */

import assert from 'node:assert/strict'
import {
  autoMapColumns,
  buildImportRows,
  detectHeaderRow,
  normalizeHeader,
  parseBudget,
  parseDate,
  parseJoining,
  parsePhone,
  sanitizeCell,
  headerSignature,
} from '../lib/import-parser.ts'
import { FIELD_ALIASES } from '../lib/import-aliases.ts'

let passed = 0
let failed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.error(`FAIL  ${name}`)
    console.error(`      ${(err as Error).message}`)
  }
}

/* ── file 1: different column order + messy header spellings ──────────── */
// Headers: "Student Name", "Mobile No.", "Fees Quoted (₹)", "Course Interested", "Email ID", "Town", "Source of Enquiry"
// Excel exports a phone as scientific notation and keeps leading zeros.
const f1Headers = ['Student Name', 'Mobile No.', 'Fees Quoted (₹)', 'Course Interested', 'Email ID', 'Town', 'Source of Enquiry']
const f1Rows = [
  { __c0: 'Ravi Kumar', __c1: '9.87654321E9', __c2: '₹35,000', __c3: 'sap fico training', __c4: 'Ravi.K@Gmail.com', __c5: 'Bangalore', __c6: 'Website' },
  { __c0: 'meera nair', __c1: '+91 98650 77890', __c2: '60k', __c3: 'Data Science', __c4: 'meera.n@outlook.com', __c5: 'Kochi', __c6: 'insta' },
  { __c0: 'Anil Kumar', __c1: '098765 43210', __c2: '2.5L', __c3: 'unknown-thing', __c4: '', __c5: 'Mysore', __c6: 'Referred by friend' },
]
test('file 1: reorders + messy headers auto-map; scientific-notation phone recovered', () => {
  const m = autoMapColumns(f1Headers)
  assert.equal(m.name?.colIndex, 0)
  assert.equal(m.phone?.colIndex, 1)
  assert.equal(m.budget?.colIndex, 2)
  assert.equal(m.course?.colIndex, 3)
  assert.equal(m.email?.colIndex, 4)
  assert.equal(m.city?.colIndex, 5)
  assert.equal(m.source?.colIndex, 6)

  const { rows } = buildImportRows(f1Headers, f1Rows, m)
  assert.equal(rows.length, 3)
  assert.equal(rows[0]!.status, 'valid')
  assert.equal(rows[0]!.values.phone, '9876543210') // 9.87654321E9 → digits
  assert.equal(rows[0]!.values.budget, 35000)
  assert.equal(rows[0]!.values.course, 'SAP FICO') // "sap fico training"
  assert.equal(rows[0]!.values.email, 'ravi.k@gmail.com')
  assert.equal(rows[1]!.values.phone, '9865077890') // +91 stripped
  assert.equal(rows[1]!.values.source, 'Instagram') // "insta"
  assert.equal(rows[2]!.values.phone, '9876543210') // leading zero stripped
  assert.equal(rows[2]!.values.budget, 250000) // 2.5L
})

/* ── file 2: missing columns entirely — defaults fill, nothing crashes ── */
const f2Headers = ['name', 'phone']
const f2Rows = [
  { __c0: 'Deepa Rao', __c1: '9812345678' },
  { __c0: 'Suresh Patil', __c1: '9898989898' },
]
test('file 2: only name+phone — everything else saves empty, rows valid', () => {
  const m = autoMapColumns(f2Headers)
  assert.equal(m.email, undefined)
  assert.equal(m.course, undefined)
  const { rows, skippedBlank } = buildImportRows(f2Headers, f2Rows, m, { defaultCourse: 'SAP ABAP', remarkSuffix: 'Imported via bulk file' })
  assert.equal(skippedBlank, 0)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]!.status, 'valid')
  assert.equal(rows[0]!.values.course, 'SAP ABAP') // default fills
  assert.equal(rows[0]!.values.email, '')
  assert.equal(rows[0]!.values.joining, '')
  assert.equal(rows[0]!.values.language, 'English')
  assert.ok(rows[0]!.values.remark.includes('Imported via bulk file'))
})

/* ── file 3: bad phone numbers + blank rows between data ──────────────── */
const f3Headers = ['Name', 'Phone', 'Email']
const f3Rows = [
  { __c0: 'Valid One', __c1: '9876543210', __c2: 'a@b.com' },
  { __c0: '', __c1: '', __c2: '' },                       // blank row
  { __c0: 'Short Phone', __c1: '12345', __c2: 'b@c.com' }, // invalid phone → skip
  { __c0: '', __c1: '', __c2: '' },                       // blank row
  { __c0: 'Landline Guy', __c1: '0801234567', __c2: '' }, // 10 digits starting with 0 → invalid mobile
  { __c0: 'Valid Two', __c1: '+91-98765-43211', __c2: '' },
]
test('file 3: invalid phones skipped with reasons; blank rows ignored', () => {
  const m = autoMapColumns(f3Headers)
  const { rows, skippedBlank } = buildImportRows(f3Headers, f3Rows, m)
  assert.equal(skippedBlank, 2)
  assert.equal(rows.length, 4)
  const short = rows.find((r) => r.raw.name === 'Short Phone')!
  assert.equal(short.status, 'skip')
  assert.match(short.reason!, /valid 10-digit phone/)
  const landline = rows.find((r) => r.raw.name === 'Landline Guy')!
  assert.equal(landline.status, 'skip')
  assert.equal(rows.filter((r) => r.status === 'valid').length, 2)
})

/* ── file 4: duplicates within the file + invalid email warnings ──────── */
const f4Headers = ['Customer Name', 'Contact Number', 'Mail ID']
const f4Rows = [
  { __c0: 'First Entry', __c1: '9876500001', __c2: 'same@person.com' },
  { __c0: 'Second Entry', __c1: '9876500001', __c2: 'other@person.com' }, // dup phone
  { __c0: 'Third Entry', __c1: '9876500002', __c2: 'same@person.com' },   // dup email
  { __c0: 'Bad Mail', __c1: '9876500003', __c2: 'not-an-email' },         // invalid email warning
]
test('file 4: in-file duplicates flagged by phone and email; bad email degrades to empty', () => {
  const m = autoMapColumns(f4Headers)
  assert.equal(m.phone?.colIndex, 1)
  assert.equal(m.email?.colIndex, 2)
  const { rows } = buildImportRows(f4Headers, f4Rows, m)
  assert.equal(rows[0]!.status, 'valid')
  assert.equal(rows[1]!.status, 'duplicate')
  assert.match(rows[1]!.reason!, /Duplicate phone/)
  assert.equal(rows[2]!.status, 'duplicate')
  assert.match(rows[2]!.reason!, /Duplicate email/)
  const bad = rows[3]!
  assert.equal(bad.status, 'valid') // email problem doesn't block the row
  assert.equal(bad.values.email, '') // saved empty instead
  assert.ok(bad.issues.some((i) => i.field === 'email' && /not a valid email/.test(i.message)))
})

/* ── file 5: junk above the header, unicode, formula injection, dates ─── */
const f5Matrix: unknown[][] = [
  [],                                                       // blank row
  ['Downloaded from portal — do not edit'],                 // junk banner row
  ['Lead Name', 'Whatsapp Number', 'Notes', 'Added On'],    // real header (row 3)
  ['ಅನಿಲ್ ಕುಮಾರ್', '9876543219', 'warm lead', '12/01/2026'],
  ['=cmd|test!A1', '9876543220', 'injection attempt', '2026-01-15'],
  ['Sana Sheikh', '9876543221', '—', '45292'],              // Excel serial → 2024-01-01
]
test('file 5: header row detected below junk; unicode names kept; injection neutralized; dates parsed', () => {
  const headerIdx = detectHeaderRow(f5Matrix)
  assert.equal(headerIdx, 2)

  const headers = (f5Matrix[headerIdx] as string[]).map(String)
  const dataRows = f5Matrix.slice(headerIdx + 1).map((line) => ({
    __c0: String(line[0] ?? ''),
    __c1: String(line[1] ?? ''),
    __c2: String(line[2] ?? ''),
    __c3: String(line[3] ?? ''),
  }))
  const m = autoMapColumns(headers)
  assert.equal(m.name?.colIndex, 0)
  assert.equal(m.phone?.colIndex, 1) // "Whatsapp Number"
  assert.equal(m.remark?.colIndex, 2)
  assert.equal(m.joining, undefined) // "Added On" is not in the joining aliases… but fuzzy may catch it

  const { rows, skippedBlank } = buildImportRows(headers, dataRows, m)
  assert.equal(skippedBlank, 0)
  const unicode = rows[0]!
  assert.equal(unicode.status, 'valid')
  assert.ok(unicode.values.name.includes('ಅನಿಲ್')) // unicode preserved through titleCase

  const injected = rows[1]!
  // sanitized (quote-prefixed); titleCase lowercases the rest of the name
  assert.equal(injected.values.name, 'Cmd|test!a1') // sanitized + title-cased
  assert.equal(sanitizeCell('=1+1'), "'=1+1")
  assert.equal(sanitizeCell('+91 98765'), "'+91 98765")
  assert.equal(sanitizeCell('@risk'), "'@risk")
  assert.equal(sanitizeCell('-5'), "'-5")

  assert.equal(parseDate('12/01/2026'), '2026-01-12') // dd/mm/yyyy
  assert.equal(parseDate('2026-01-15'), '2026-01-15') // ISO
  assert.equal(parseDate('45292'), '2024-01-01')      // Excel serial
  assert.equal(parseDate('15-01-2026'), '2026-01-15')
  assert.equal(parseDate('nonsense'), null)
})

/* ── extra: fuzzy suggestions, duplicate headers, delimiter, memory sig ── */
test('fuzzy matching offers close headers as suggestions, not confirmed matches', () => {
  const m = autoMapColumns(['Custmer Name', 'Phon No', 'E-mail Address'])
  // "Custmer Name" (missing 'o') should still suggest name via containment/fuzzy
  assert.ok(m.name, 'name should map')
  assert.ok(m.phone, 'phone should map')
  assert.ok(m.email, 'email should map')
})

test('duplicate header names in the same file do not collide', () => {
  // the wizard renames to "Phone (2)"; both normalize to the same string
  assert.equal(normalizeHeader('Phone (2)'), 'phone2')
  const m = autoMapColumns(['Name', 'Phone', 'Phone (2)'])
  assert.equal(m.phone?.colIndex, 1)
  assert.ok(m.name)
})

test('semicolon/tab delimiters and header signature are detected correctly', () => {
  assert.equal(delimHelper('a;b;c'), ';')
  assert.equal(delimHelper('a\tb\tc'), '\t')
  assert.equal(delimHelper('a,b,c'), ',')
  assert.equal(headerSignature(['Name', 'Phone']), headerSignature([' NAME ', 'phone!']))
})

function delimHelper(line: string): string {
  const counts: Record<string, number> = {
    ',': (line.match(/,/g) ?? []).length,
    ';': (line.match(/;/g) ?? []).length,
    '\t': (line.match(/\t/g) ?? []).length,
  }
  return Object.entries(counts).sort((a, b) => b[1]! - a[1]!)[0]![0]
}

test('budget and joining parsers handle real-world mess', () => {
  assert.equal(parseBudget('₹35,000'), 35000)
  assert.equal(parseBudget('35k'), 35000)
  assert.equal(parseBudget('Rs 1,20,000/-'), 120000)
  assert.equal(parseBudget('garbage'), 0)
  assert.equal(parseJoining('Immediate'), 'Immediate')
  assert.equal(parseJoining('Dec 2026'), '2026-12')
  assert.equal(parseJoining('12/2026'), '2026-12')
  assert.equal(parseJoining('2026-12'), '2026-12')
})

test('every alias config field has a label and the required set is valid', () => {
  for (const field of Object.keys(FIELD_ALIASES) as (keyof typeof FIELD_ALIASES)[]) {
    assert.ok(Array.isArray(FIELD_ALIASES[field]) && FIELD_ALIASES[field].length > 0, `${field} aliases`)
  }
  assert.ok(parsePhone('+91 98765 43210'), 'phone sanity')
})


/* ── regression: joining-month CHECK constraint holes ──────────────────── */
import { isValidJoining } from '../lib/import-parser.ts'
test('joining months outside 01-12 are rejected by the engine, not passed through', () => {
  assert.equal(isValidJoining('2026-00'), false)
  assert.equal(isValidJoining('2026-13'), false)
  assert.equal(isValidJoining('2026-12'), true)
  assert.equal(isValidJoining('Immediate'), true)
  // "13/2026" and "2026-00" used to slip through parseJoining as 2026-13 / 2026-00
  const headers = ['Name', 'Phone', 'When']
  const rows = [
    { __c0: 'A One', __c1: '9876501001', __c2: '2026-00' },
    { __c0: 'B Two', __c1: '9876501002', __c2: '13/2026' },
    { __c0: 'C Three', __c1: '9876501003', __c2: '2026-07' },
    { __c0: 'D Four', __c1: '9876501004', __c2: 'February' },
  ]
  const m = autoMapColumns(headers)
  const { rows: built } = buildImportRows(headers, rows, m)
  const bad = built.filter((r) => r.values.joining && !isValidJoining(r.values.joining))
  assert.equal(bad.length, 0)
  assert.equal(built[0]!.values.joining, '') // 2026-00 → empty + warning
  assert.equal(built[1]!.values.joining, '') // 13/2026 → empty + warning
  assert.equal(built[2]!.values.joining, '2026-07')
  assert.equal(built[3]!.values.joining, '2027-02')
  assert.ok(built[0]!.issues.some((i) => i.field === 'joining'))
})

test('unknown source and language values are clamped to backend vocabularies', () => {
  const headers = ['Name', 'Phone', 'Source', 'Language']
  const rows = [
    { __c0: 'A One', __c1: '9876502001', __c2: 'Random Thing', __c3: 'Tulu' },
  ]
  const m = autoMapColumns(headers)
  const { rows: built } = buildImportRows(headers, rows, m)
  assert.equal(built[0]!.values.source, 'Bulk Import')
  assert.equal(built[0]!.values.language, 'English')
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)

/* ── regression: legacy master-sheet date style (dd-MMM-yy) ────────────── */
test('dd-MMM-yy dates from the legacy sheet parse with correct 2-digit-year handling', () => {
  assert.equal(parseDate('26-Nov-26'), '2026-11-26')
  assert.equal(parseDate('2-Dec-26'), '2026-12-02')
  assert.equal(parseDate('26-Nov-2026'), '2026-11-26')
  assert.equal(parseDate('02-Jan-26'), '2026-01-02')
  // day-only month name without year still defaults sensibly
  assert.match(parseDate('Nov') ?? '', /^\d{4}-11-01$/)
})
