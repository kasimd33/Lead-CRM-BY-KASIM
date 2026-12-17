/**
 * Lead import engine — pure, framework-free, testable.
 *
 * Consumers hand it a matrix of already-formatted cell values (strings as
 * displayed in Excel/CSV — never scientific notation, never raw serial
 * numbers) and get back validated, per-cell-annotated rows ready for the
 * createLead RPC. No xlsx/Papa imports here: parsing lives in the wizard.
 */

import {
  FIELD_ALIASES,
  REQUIRED_FIELDS,
  SOURCE_ALIASES,
  STATUS_ALIASES,
  FUZZY_THRESHOLD,
} from './import-aliases.ts'
import { COURSES, LANGUAGES, SOURCES } from './constants.ts'

export type ImportField =
  | 'name'
  | 'phone'
  | 'course'
  | 'email'
  | 'city'
  | 'budget'
  | 'joining'
  | 'language'
  | 'source'
  | 'remark'

export const IMPORT_FIELDS = Object.keys(FIELD_ALIASES) as ImportField[]

export interface ColumnMapping {
  field: ImportField
  /** index into headers[] */
  colIndex: number
  header: string
  confidence: 'matched' | 'suggested'
}

export type MappingState = Partial<Record<ImportField, ColumnMapping>>

/* ── header normalization ──────────────────────────────────────────────── */

export function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim()
}

/** Levenshtein distance, capped for speed (returns >cap early). */
export function editDistance(a: string, b: string, cap = FUZZY_THRESHOLD): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  const prev = new Array<number>(b.length + 1)
  const cur = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i
    let rowMin = cur[0]
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
      if (cur[j]! < rowMin) rowMin = cur[j]!
    }
    if (rowMin > cap) return cap + 1
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!
  }
  return prev[b.length]!
}

/* ── header row detection ──────────────────────────────────────────────── */

/** True when a row looks like a header: ≥2 non-empty cells, mostly short text. */
function looksLikeHeader(row: unknown[]): boolean {
  const cells = row.map((c) => String(c ?? '').trim())
  const nonEmpty = cells.filter((c) => c !== '')
  if (nonEmpty.length < 2) return false
  return nonEmpty.every((c) => c.length <= 60) && nonEmpty.some((c) => /[a-zA-Z\u0080-￿]/.test(c))
}

/** Index of the first row that looks like a header (0 if none qualifies). */
export function detectHeaderRow(matrix: unknown[][]): number {
  for (let i = 0; i < Math.min(matrix.length, 25); i++) {
    if (looksLikeHeader(matrix[i] ?? [])) return i
  }
  return 0
}

/* ── auto-matching: exact alias → matched; small edit distance → suggested ─ */

export function autoMapColumns(headers: string[]): MappingState {
  const normalized = headers.map((h) => ({ raw: h, norm: normalizeHeader(h) }))
  const claimed = new Set<number>()
  const result: MappingState = {}

  for (const field of IMPORT_FIELDS) {
    let hit: { index: number; confidence: 'matched' | 'suggested' } | null = null

    // 1. exact alias match
    for (let i = 0; i < normalized.length && !hit; i++) {
      if (claimed.has(i)) continue
      if (FIELD_ALIASES[field].includes(normalized[i]!.norm)) {
        hit = { index: i, confidence: 'matched' }
      }
    }
    // 2. alias contained in header ("student_mobile_no" contains "mobile")
    for (let i = 0; i < normalized.length && !hit; i++) {
      if (claimed.has(i)) continue
      const n = normalized[i]!.norm
      if (n.length >= 4 && FIELD_ALIASES[field].some((a) => a.length >= 4 && n.includes(a))) {
        hit = { index: i, confidence: 'matched' }
      }
    }
    // 3. fuzzy fallback → suggested, never auto-confirmed semantics
    for (let i = 0; i < normalized.length && !hit; i++) {
      if (claimed.has(i)) continue
      const n = normalized[i]!.norm
      if (!n) continue
      const close = FIELD_ALIASES[field].some(
        (a) => Math.abs(a.length - n.length) <= FUZZY_THRESHOLD + 2 && editDistance(a, n) <= FUZZY_THRESHOLD
      )
      if (close) hit = { index: i, confidence: 'suggested' }
    }

    if (hit) {
      claimed.add(hit.index)
      result[field] = {
        field,
        colIndex: hit.index,
        header: normalized[hit.index]!.raw,
        confidence: hit.confidence,
      }
    }
  }
  return result
}

/* ── cell-level parsing / validation ───────────────────────────────────── */

/** Guard against CSV/Excel formula injection on output: quote prefixes so
 * Excel/Sheets treat the cell as text. Used when writing CSV exports. */
export function sanitizeCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}`
  return value
}

/** Storage-side sanitizer: strip leading formula characters (= + @) so a
 * spreadsheet attack never lands in the database as-is. Leading '-' is kept
 * (legit hyphenated names/dashes); CSV export re-guards via sanitizeCell. */
export function cleanText(raw: unknown): string | null {
  const t = String(raw ?? '')
    .trim()
    .replace(/^[=+@\t\r]+/, '')
    .trim()
  return t === '' ? null : t
}

/** Normalize phone to a 10-digit Indian mobile, or null. Handles +91, 0
 * prefixes, spaces/dashes, and 9.87654321E9-style scientific notation. */
export function parsePhone(raw: unknown): string | null {
  let s = String(raw ?? '').trim()
  if (!s) return null
  // scientific notation from spreadsheets: 9.87654321E9
  if (/^\d(\.\d+)?[eE]\d+$/i.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) s = String(Math.round(n))
  }
  let digits = s.replace(/\D/g, '')
  if (digits.length > 10) digits = digits.slice(-10)
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits
  return null
}

export function parseEmail(raw: unknown): string | null {
  const t = String(raw ?? '').trim().toLowerCase()
  if (!t) return null
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t) ? t : null
}

export function parseCourse(raw: unknown): string | null {
  const t = String(raw ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (!t) return null
  if (COURSE_ALIASES[t]) return COURSE_ALIASES[t]!
  for (const [alias, course] of Object.entries(COURSE_ALIASES)) {
    if (alias.length >= 3 && t.includes(alias)) return course
  }
  return null
}

/** "₹35,000" / "35k" / "2.5L" / "Rs 35,000/-" → number */
export function parseBudget(raw: unknown): number {
  const t = String(raw ?? '').toLowerCase().replace(/[\s₹$,/-]/g, '')
  if (!t) return 0
  const kMatch = t.match(/^(\d+(?:\.\d+)?)(k|l|lakh|cr)?$/)
  if (kMatch) {
    let n = parseFloat(kMatch[1]!)
    const unit = kMatch[2]
    if (unit === 'k') n *= 1000
    else if (unit === 'l' || unit === 'lakh') n *= 100000
    else if (unit === 'cr') n *= 10000000
    return Math.round(n)
  }
  const n = parseInt(t.replace(/[^0-9.]/g, ''), 10)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

/** Dates: dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd, "12 Jan 2026", Excel serials,
 * and "Immediate"/"Undecided" + month-name months for the joining field. */
export function parseDate(raw: unknown): string | null {
  const t = String(raw ?? '').trim()
  if (!t) return null

  // Excel serial number (1900 epoch): 1..60000
  const serial = Number(t)
  if (Number.isFinite(serial) && serial > 20000 && serial < 60000 && /^\d+(\.\d+)?$/.test(t)) {
    const ms = Math.round((serial - 25569) * 86400000)
    const d = new Date(ms)
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    }
  }

  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2]!.padStart(2, '0')}-${iso[3]!.padStart(2, '0')}`

  const dmy = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (dmy) {
    let day = Number(dmy[1])
    let month = Number(dmy[2])
    let year = Number(dmy[3])
    if (year < 100) year += 2000
    if (month > 12 && day <= 12) {
      // US-style mm/dd — swap
      ;[day, month] = [month, day]
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }

  const monthName = t.toLowerCase().match(/(\d{1,2})?\s*[-\s,.]?([a-z]{3,9})\.?\s*[-\s,]?\s*(\d{2,4})?\s*$/)
  if (monthName && monthName[2]!.slice(0, 3) in MONTHS) {
    const m = MONTHS[monthName[2]!.slice(0, 3)] ?? MONTHS[monthName[2]!]!
    const day = monthName[1] ? Number(monthName[1]) : 1
    let year = monthName[3] ? Number(monthName[3]) : new Date().getFullYear()
    if (year < 100) year += 2000 // legacy sheets write 26-Nov-26
    if (monthName[1] && (day < 1 || day > 31)) return null
    return `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return null
}

/** Joining-month values the backend accepts: YYYY-MM (01–12), Immediate, Undecided. */
export function isValidJoining(v: string): boolean {
  return v === 'Immediate' || v === 'Undecided' || /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
}

/** "Immediate" / "Undecided" / "Dec 2026" / "12/2026" / "2026-12" → schema value.
 * Months outside 01–12 return null (the backend CHECK-constraint rejects them). */
export function parseJoining(raw: unknown): string | null {
  const t = String(raw ?? '').trim()
  if (!t) return null
  const low = t.toLowerCase()
  if (low.includes('immediate') || low === 'asap' || low === 'now') return 'Immediate'
  if (low.includes('undecided') || low.includes('not sure') || low === 'na' || low === 'n/a') return 'Undecided'

  const monthName = low.match(/([a-z]{3,9})[\s,.-]*(\d{4})?/)
  if (monthName && monthName[1]!.slice(0, 3) in MONTHS) {
    const m = MONTHS[monthName[1]!.slice(0, 3)] ?? MONTHS[monthName[1]!]!
    const y = monthName[2] ? Number(monthName[2]) : new Date().getFullYear() + 1
    const v = `${y}-${String(m).padStart(2, '0')}`
    return isValidJoining(v) ? v : null
  }
  const ym = t.match(/^(\d{4})[-/](\d{1,2})$/)
  if (ym) {
    const v = `${ym[1]}-${String(Number(ym[2])).padStart(2, '0')}`
    return isValidJoining(v) ? v : null
  }
  const my = t.match(/^(\d{1,2})[-/](\d{4})$/)
  if (my) {
    const v = `${my[2]}-${String(Number(my[1])).padStart(2, '0')}`
    return isValidJoining(v) ? v : null
  }
  return null
}

export function parseLanguage(raw: unknown): string | null {
  const t = String(raw ?? '').trim().toLowerCase()
  if (!t) return null
  const langs = ['English', 'Kannada', 'Hindi', 'Telugu', 'Tamil', 'Malayalam']
  return langs.find((l) => l.toLowerCase() === t) ?? langs.find((l) => t.includes(l.toLowerCase())) ?? null
}

/** Case-insensitive source match; unknown → 'Bulk Import' fallback. */
export function parseSourceValue(raw: unknown): string {
  const t = String(raw ?? '').trim()
  if (!t) return 'Bulk Import'
  const hit = SOURCE_ALIASES[normalizeHeader(t)]
  if (hit) return hit
  // fuzzy over the vocabulary
  const norm = normalizeHeader(t)
  for (const [alias, value] of Object.entries(SOURCE_ALIASES)) {
    if (editDistance(alias, norm) <= FUZZY_THRESHOLD) return value
  }
  return 'Bulk Import'
}

/** Case-insensitive status match; unknown → 'New'. Informational for imports
 * (createLead always starts at New) but used for preview/validation display. */
export function parseStatusValue(raw: unknown): string | null {
  const t = String(raw ?? '').trim()
  if (!t) return null
  return STATUS_ALIASES[normalizeHeader(t)] ?? 'New'
}

export const COURSE_ALIASES: Record<string, string> = {
  abap: 'SAP ABAP', sapabap: 'SAP ABAP',
  fico: 'SAP FICO', finance: 'SAP FICO', sapfico: 'SAP FICO',
  mm: 'SAP MM', materialsmanagement: 'SAP MM', sapmm: 'SAP MM',
  wm: 'SAP WM', warehousemanagement: 'SAP WM', sapwm: 'SAP WM',
  successfactors: 'SAP SuccessFactors', sapsuccessfactors: 'SAP SuccessFactors',
  sf: 'SAP SuccessFactors', hr: 'SAP SuccessFactors', hcm: 'SAP SuccessFactors',
  fullstack: 'Full Stack', fullstackdevelopment: 'Full Stack',
  fullstackdeveloper: 'Full Stack', webdevelopment: 'Full Stack', fswd: 'Full Stack',
  mern: 'Full Stack', mean: 'Full Stack',
  datascience: 'Data Science', ds: 'Data Science',
  aiml: 'AI/ML', ai: 'AI/ML', ml: 'AI/ML', machinelearning: 'AI/ML', artificialintelligence: 'AI/ML',
  businessanalytics: 'Business Analytics', analytics: 'Business Analytics',
  ba: 'Business Analytics', dataanalytics: 'Business Analytics',
}

export function titleCase(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ')
}

/* ── row building + validation ─────────────────────────────────────────── */

export type CellIssue = { field: ImportField; message: string }
export type RowStatus = 'valid' | 'duplicate' | 'skip'

export interface ImportRow {
  /** original row number in the file (1-based, counting the header row) */
  row: number
  /** raw string per mapped field (as displayed in the file) */
  raw: Partial<Record<ImportField, string>>
  /** parsed value per field — empty string means "will save empty" */
  values: {
    name: string
    phone: string
    email: string
    city: string
    course: string
    source: string
    budget: number
    joining: string
    language: string
    remark: string
  }
  issues: CellIssue[]
  status: RowStatus
  /** reason when status !== 'valid' */
  reason: string | null
  /** duplicate key (phone or email) when status === 'duplicate' */
  dupKey: string | null
}

export interface BuildOptions {
  /** rows whose course cannot be recognized get this course */
  defaultCourse?: string | null
  /** extra text appended to the remark so imports are auditable */
  remarkSuffix?: string
}

/** Build validated import rows from a mapping. Never throws; every skip has
 * a reason and every invalid value degrades to empty with a warning. */
export function buildImportRows(
  headers: string[],
  rows: Record<string, unknown>[],
  mapping: MappingState,
  options: BuildOptions = {}
): { rows: ImportRow[]; skippedBlank: number } {
  const get = (row: Record<string, unknown>, colIndex: number): string => {
    const v = row[`__c${colIndex}`]
    return v === undefined || v === null ? '' : String(v).trim()
  }

  const seenPhone = new Set<string>()
  const seenEmail = new Set<string>()
  const out: ImportRow[] = []
  let skippedBlank = 0

  rows.forEach((row, idx) => {
    const rowNumber = idx + 1

    // raw values per mapped field
    const raw: Partial<Record<ImportField, string>> = {}
    for (const field of IMPORT_FIELDS) {
      const m = mapping[field]
      if (m) raw[field] = get(row, m.colIndex)
    }

    // completely blank line (no mapped column has anything)
    const anyMappedValue = Object.values(raw).some((v) => v && v !== '')
    if (!anyMappedValue) {
      skippedBlank++
      return
    }

    const issues: CellIssue[] = []
    const push = (field: ImportField, message: string) => issues.push({ field, message })

    /* name — required: non-empty after cleanup, title-cased */
    const nameRaw = cleanText(raw.name)
    const name = nameRaw ? titleCase(nameRaw) : ''
    if (!nameRaw) push('name', 'Name is empty — required')

    /* phone — required: valid 10-digit Indian mobile */
    const phone = parsePhone(raw.phone) ?? ''
    if (!phone) {
      if (raw.phone) push('phone', `"${raw.phone}" is not a valid 10-digit Indian mobile — saved empty`)
      else push('phone', 'Phone is empty — required')
    }

    /* email — optional; invalid → empty + warning */
    const emailRaw = cleanText(raw.email)
    let email = ''
    if (emailRaw) {
      const parsed = parseEmail(emailRaw)
      if (parsed) email = parsed
      else push('email', `"${emailRaw}" is not a valid email — saved empty`)
    }

    /* city */
    const city = cleanText(raw.city) ?? ''

    /* course — unknown falls back to defaultCourse; if neither exists the
     * backend will reject the row (course is NOT NULL), so flag it loudly */
    let course = parseCourse(raw.course)
    let courseWarning: string | null = null
    if (raw.course && !course) courseWarning = `"${raw.course}" is not a known course`
    if (!course) course = options.defaultCourse ?? ''
    if (!course) {
      push(
        'course',
        courseWarning
          ? `${courseWarning} — no default course set, row will be rejected`
          : 'No course — pick a default course before importing (the CRM requires one)'
      )
    } else if (courseWarning) {
      push('course', `${courseWarning} — defaulted to ${course}`)
    }

    /* source — case-insensitive, unknown → 'Bulk Import' */
    let source = parseSourceValue(raw.source)

    /* budget */
    const budget = parseBudget(raw.budget)
    if (raw.budget && budget === 0) push('budget', `"${raw.budget}" is not a number — saved as 0`)

    /* joining month — final-value guard: the backend CHECK rejects anything
     * outside YYYY-MM (01-12) / Immediate / Undecided */
    let joining = parseJoining(raw.joining) ?? ''
    if (raw.joining && !joining) {
      const asDate = parseDate(raw.joining)
      joining = asDate ? asDate.slice(0, 7) : ''
    }
    if (joining && !isValidJoining(joining)) joining = ''
    if (raw.joining && !joining) {
      push('joining', `"${raw.joining}" is not a recognizable month — saved empty`)
    }

    /* language */
    const languageRaw = cleanText(raw.language)
    let language = parseLanguage(languageRaw) ?? 'English'
    if (languageRaw && !parseLanguage(languageRaw)) {
      push('language', `"${languageRaw}" is not a supported language — defaulted to English`)
    }

    /* remark — sanitized. If the file's source has no CRM equivalent (the
     * source column is CHECK-constrained), preserve the original label here */
    const remarkRaw = cleanText(raw.remark)
    const sourceRawText = (raw.source ?? '').trim()
    const sourceKnown =
      !sourceRawText ||
      (SOURCES as readonly string[]).some(
        (s) => s.toLowerCase() === sourceRawText.toLowerCase()
      ) ||
      !!SOURCE_ALIASES[normalizeHeader(sourceRawText)]
    const remarkParts = [
      remarkRaw,
      !sourceKnown && sourceRawText ? `Source in file: ${sourceRawText}` : '',
      options.remarkSuffix ?? '',
    ].filter(Boolean)
    const remark = remarkParts.join(' — ')

    /* final backend-constraint whitelist — the RPC CHECK-rejects anything
     * outside these vocabularies/formats, so clamp every value before it
     * leaves the engine. Nothing past this point can 400. */
    if (course && !(COURSES as readonly string[]).includes(course)) {
      course =
        options.defaultCourse && (COURSES as readonly string[]).includes(options.defaultCourse)
          ? options.defaultCourse
          : ''
    }
    if (!isValidJoining(joining)) joining = ''
    if (!(SOURCES as readonly string[]).includes(source)) source = 'Bulk Import'
    if (!(LANGUAGES as readonly string[]).includes(language)) language = 'English'
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) email = ''

    /* required rule: skip only when BOTH required fields are unusable */
    const nameOk = name.length >= 2
    if (!nameOk && !phone) {
      out.push({
        row: rowNumber,
        raw,
        values: { name, phone, email, city, course, source, budget, joining, language, remark },
        issues,
        status: 'skip',
        reason: 'Missing required fields — needs a name (2+ chars) and a valid phone',
        dupKey: null,
      })
      return
    }
    if (!nameOk) {
      out.push({
        row: rowNumber,
        raw,
        values: { name, phone, email, city, course, source, budget, joining, language, remark },
        issues,
        status: 'skip',
        reason: 'Name is missing or shorter than 2 characters',
        dupKey: null,
      })
      return
    }
    if (!phone) {
      out.push({
        row: rowNumber,
        raw,
        values: { name, phone, email, city, course, source, budget, joining, language, remark },
        issues,
        status: 'skip',
        reason: 'No valid 10-digit phone — the CRM requires one',
        dupKey: null,
      })
      return
    }

    /* in-file duplicates by phone, then email */
    const dupByEmail = email && seenEmail.has(email)
    if (seenPhone.has(phone) || dupByEmail) {
      out.push({
        row: rowNumber,
        raw,
        values: { name, phone, email, city, course, source, budget, joining, language, remark },
        issues,
        status: 'duplicate',
        reason: dupByEmail && seenPhone.has(phone) ? 'Duplicate phone and email within this file' : seenPhone.has(phone) ? 'Duplicate phone within this file' : 'Duplicate email within this file',
        dupKey: seenPhone.has(phone) ? `phone:${phone}` : `email:${email}`,
      })
      return
    }

    seenPhone.add(phone)
    if (email) seenEmail.add(email)

    out.push({
      row: rowNumber,
      raw,
      values: { name, phone, email, city, course, source, budget, joining, language, remark },
      issues,
      status: 'valid',
      reason: null,
      dupKey: null,
    })
  })

  return { rows: out, skippedBlank }
}

/** Stable signature of a header set — used to remember mappings per file shape. */
export function headerSignature(headers: string[]): string {
  return headers.map((h) => normalizeHeader(h)).join('|')
}

/** Detect delimiter of a CSV snippet: comma, semicolon or tab. */
export function detectDelimiter(sample: string): string {
  const line = sample.split(/\r?\n/).find((l) => l.trim() !== '') ?? ''
  const counts: Record<string, number> = {
    ',': (line.match(/,/g) ?? []).length,
    ';': (line.match(/;/g) ?? []).length,
    '\t': (line.match(/\t/g) ?? []).length,
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0]
}
