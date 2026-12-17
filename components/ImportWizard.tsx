'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react'
import { useStore } from '@/lib/store'
import { COURSES } from '@/lib/constants'
import {
  IMPORT_FIELDS,
  autoMapColumns,
  buildImportRows,
  detectHeaderRow,
  detectDelimiter,
  headerSignature,
  type ImportField,
  type MappingState,
} from '@/lib/import-parser'
import { FIELD_ALIASES, FIELD_LABELS, REQUIRED_FIELDS } from '@/lib/import-aliases'
import { cn, downloadCsv, rpcErrorMessage, toCsv } from '@/lib/utils'
import Papa from 'papaparse'

const MAX_FILE_BYTES = 10 * 1024 * 1024 // 10 MB
const MAPPING_MEMORY_KEY = 'lead-import-mapping-v2'
const CONCURRENCY = 8

type DupMode = 'skip' | 'update' | 'anyway'

interface ParsedFile {
  fileName: string
  fileSize: number
  /** the original File — needed to re-read on sheet/header-row change */
  file: File
  sheetNames: string[]
  sheetName: string
  /** full matrix of the active sheet, values as displayed */
  matrix: unknown[][]
  headerRowIndex: number
  headers: string[]
  /** data rows keyed as __c{colIndex} so duplicate headers can't collide */
  rows: Record<string, unknown>[]
  /** column indexes that are entirely empty (trailing junk) */
  emptyCols: number[]
}

interface RowResult {
  row: number
  name: string
  phone: string
  status: 'created' | 'duplicate' | 'cross_course' | 'error' | 'skipped'
  detail: string
  rawValues: Partial<Record<ImportField, string>>
}

const STEPS = ['Upload', 'Map columns', 'Preview', 'Import'] as const

/* ── file reading ──────────────────────────────────────────────────────── */

async function readFileMatrix(file: File, sheetName?: string): Promise<ParsedFile> {
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  let matrix: unknown[][] = []
  let sheetNames: string[] = []
  let active = sheetName

  if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = await import('xlsx')
    const buf = await file.arrayBuffer()
    // content sniff: xlsx is a zip starting with PK
    const head = new Uint8Array(buf.slice(0, 2))
    const isZip = head[0] === 0x50 && head[1] === 0x4b
    const isXls = head[0] === 0xd0 && head[1] === 0xcf
    if (!isZip && !isXls) throw new Error('This file is not a real Excel workbook — the content does not match the extension.')
    let wb
    try {
      wb = XLSX.read(buf, { type: 'array', cellDates: false, cellNF: false, cellText: true, password: undefined })
    } catch (err) {
      const msg = String((err as Error)?.message ?? '')
      if (/password|encrypt/i.test(msg)) throw new Error('This workbook is password-protected. Remove the password and try again.')
      throw new Error('Could not read this workbook.')
    }
    sheetNames = wb.SheetNames
    const sheet = (active && wb.Sheets[active]) || wb.Sheets[sheetNames[0]!] || null
    if (!sheet) throw new Error('The workbook has no readable sheets.')
    active = sheetNames[sheetNames.indexOf(active && wb.Sheets[active] ? active : sheetNames[0]!)] ?? sheetNames[0]
    matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false }) as unknown[][]
  } else {
    const buf = await file.arrayBuffer()
    let bytes = new Uint8Array(buf)
    // strip UTF-8 BOM
    let text: string
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      text = new TextDecoder('utf-8').decode(bytes.slice(3))
    } else {
      // try UTF-8; Windows-1252 mojibake falls back gracefully
      text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    }
    if (!text.trim()) throw new Error('This file is empty.')
    const delim = detectDelimiter(text.slice(0, 5000))
    const parsed = Papa.parse<unknown[]>(text, {
      delimiter: delim === ',' ? '' : delim, // let Papa auto-detect commas
      skipEmptyLines: false,
    })
    matrix = (parsed.data as unknown[][]).map((r) => (Array.isArray(r) ? r : [r]))
    sheetNames = ['CSV']
    active = 'CSV'
  }

  // trim trailing empty columns
  const width = matrix.reduce((w, r) => Math.max(w, r?.length ?? 0), 0)
  const emptyCols: number[] = []
  for (let c = width - 1; c >= 0; c--) {
    const any = matrix.some((r) => String(r?.[c] ?? '').trim() !== '')
    if (!any) emptyCols.push(c)
    else break
  }

  const headerRowIndex = detectHeaderRow(matrix)
  const headers = (matrix[headerRowIndex] ?? []).map((h) => String(h ?? '').trim())

  return {
    fileName: file.name,
    fileSize: file.size,
    file,
    sheetNames,
    sheetName: active ?? sheetNames[0] ?? '',
    matrix,
    headerRowIndex,
    headers,
    rows: [],
    emptyCols: emptyCols.reverse(),
  }
}

/** Build __c{colIndex}-keyed data rows below the chosen header row. */
function rowsFromMatrix(pf: ParsedFile, headerRowIndex: number): { headers: string[]; rows: Record<string, unknown>[] } {
  const rawHeaders = (pf.matrix[headerRowIndex] ?? []).map((h) => String(h ?? '').trim())
  // de-duplicate header names: "Phone", "Phone" → "Phone", "Phone (2)"
  const seen = new Map<string, number>()
  const headers = rawHeaders.map((h) => {
    const base = h === '' ? '(blank column)' : h
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base} (${n})`
  })
  const rows: Record<string, unknown>[] = []
  for (let r = headerRowIndex + 1; r < pf.matrix.length; r++) {
    const line = pf.matrix[r] ?? []
    const obj: Record<string, unknown> = {}
    let any = false
    for (let c = 0; c < headers.length; c++) {
      const v = line[c]
      const s = v === undefined || v === null ? '' : String(v).trim()
      obj[`__c${c}`] = s
      if (s !== '') any = true
    }
    if (any) rows.push(obj) // blank rows between data are dropped
  }
  return { headers, rows }
}

/* ── the wizard ────────────────────────────────────────────────────────── */

export default function ImportWizard({ onDone }: { onDone: () => void }) {
  const { createLead, checkPhone, refreshLeads } = useStore()

  const [step, setStep] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [parsing, setParsing] = useState(false)
  const [pf, setPf] = useState<ParsedFile | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [dataRows, setDataRows] = useState<Record<string, unknown>[]>([])
  const [mapping, setMapping] = useState<MappingState>({})
  const [defaultCourse, setDefaultCourse] = useState<string>('')
  const [dupMode, setDupMode] = useState<DupMode>('skip')
  const [importing, setImporting] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [results, setResults] = useState<RowResult[] | null>(null)
  const [skippedBlank, setSkippedBlank] = useState(0)
  const [usedMemory, setUsedMemory] = useState(false)
  const dropRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef(false)

  /* ---- step 1: parse file ---- */
  const handleFile = useCallback(async (file: File) => {
    setError(null)
    setResults(null)
    setParsing(true)
    try {
      if (file.size > MAX_FILE_BYTES) {
        throw new Error(`File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). The limit is 10 MB.`)
      }
      const parsed = await readFileMatrix(file)
      if (parsed.matrix.length === 0) throw new Error('This file has no rows at all.')
      const { headers: hs, rows: rs } = rowsFromMatrix(parsed, parsed.headerRowIndex)
      const nonEmptyHeaders = hs.filter((h) => h !== '(blank column)')
      if (nonEmptyHeaders.length === 0) throw new Error('No header row found — the first row is empty. Pick a different header row.')
      if (rs.length === 0) throw new Error('No data rows found below the header row.')
      setPf(parsed)
      setHeaders(hs)
      setDataRows(rs)

      /* auto-match + remembered mapping */
      const auto = autoMapColumns(hs)
      const sig = headerSignature(hs)
      let merged: MappingState = { ...auto }
      let fromMemory = false
      try {
        const mem = JSON.parse(localStorage.getItem(MAPPING_MEMORY_KEY) ?? '{}') as Record<string, Record<string, number>>
        const saved = mem[sig]
        if (saved) {
          const restored: MappingState = {}
          for (const [field, colIndex] of Object.entries(saved)) {
            if (typeof colIndex === 'number' && colIndex < hs.length) {
              restored[field as ImportField] = { field: field as ImportField, colIndex, header: hs[colIndex]!, confidence: 'matched' }
            }
          }
          if (Object.keys(restored).length > 0) {
            merged = restored
            fromMemory = true
          }
        }
      } catch { /* ignore corrupt memory */ }
      setMapping(merged)
      setUsedMemory(fromMemory)
      setStep(fromMemory ? 2 : 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this file.')
      setPf(null)
    } finally {
      setParsing(false)
    }
  }, [])

  /* drag & drop */
  useEffect(() => {
    const el = dropRef.current
    if (!el || step !== 0) return
    const onOver = (e: DragEvent) => {
      e.preventDefault()
      el.classList.add('border-primary', 'bg-primary-soft/40')
    }
    const onLeave = () => el.classList.remove('border-primary', 'bg-primary-soft/40')
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      el.classList.remove('border-primary', 'bg-primary-soft/40')
      const f = e.dataTransfer?.files?.[0]
      if (f) void handleFile(f)
    }
    el.addEventListener('dragover', onOver)
    el.addEventListener('dragleave', onLeave)
    el.addEventListener('drop', onDrop)
    return () => {
      el.removeEventListener('dragover', onOver)
      el.removeEventListener('dragleave', onLeave)
      el.removeEventListener('drop', onDrop)
    }
  }, [step, handleFile])

  /* ---- evaluated rows (memoized for steps 3 & 4) ---- */
  const evaluated = useMemo(() => {
    if (!pf) return null
    return buildImportRows(headers, dataRows, mapping, {
      defaultCourse: defaultCourse || null,
      remarkSuffix: 'Imported via bulk file',
    })
  }, [pf, headers, dataRows, mapping, defaultCourse])

  const validRows = evaluated?.rows.filter((r) => r.status === 'valid') ?? []
  const dupRows = evaluated?.rows.filter((r) => r.status === 'duplicate') ?? []
  const skipRows = evaluated?.rows.filter((r) => r.status === 'skip') ?? []
  const warnedRows = validRows.filter((r) => r.issues.length > 0)
  const requiredMissing = REQUIRED_FIELDS.filter((f) => !mapping[f])
  const canProceed = requiredMissing.length === 0 && validRows.length > 0
  /* the backend's course column is NOT NULL — rows without a course are
   * rejected, so a default course must be chosen before importing */
  const rowsWithoutCourse = validRows.filter((r) => !r.values.course).length
  const needsDefaultCourse = rowsWithoutCourse > 0 && !defaultCourse

  /* ---- mapping memory ---- */
  function saveMappingMemory() {
    if (!pf) return
    const sig = headerSignature(headers)
    const compact: Record<string, number> = {}
    for (const [field, m] of Object.entries(mapping)) {
      if (m) compact[field] = m.colIndex
    }
    try {
      const mem = JSON.parse(localStorage.getItem(MAPPING_MEMORY_KEY) ?? '{}') as Record<string, Record<string, number>>
      mem[sig] = compact
      localStorage.setItem(MAPPING_MEMORY_KEY, JSON.stringify(mem))
    } catch { /* storage full — not critical */ }
  }

  /* ---- step 4: run the import through the existing RPC ---- */
  async function runImport() {
    if (!evaluated || validRows.length === 0) return
    setImporting(true)
    setCancelled(false)
    cancelRef.current = false
    const toImport = [...validRows, ...(dupMode === 'anyway' ? dupRows : [])].filter(
      (r) => !!r.values.course // defensive: the backend rejects rows without a course
    )
    setProgress({ done: 0, total: toImport.length })
    const out: RowResult[] = []
    // report any course-less rows that were filtered out
    for (const r of [...validRows, ...dupRows].filter((r) => !r.values.course)) {
      out.push({ row: r.row, name: r.values.name, phone: r.values.phone, status: 'error', detail: 'No course — pick a default course and import again', rawValues: r.raw })
    }

    let cursor = 0
    async function worker() {
      while (cursor < toImport.length && !cancelRef.current) {
        const i = cursor++
        const row = toImport[i]!
        const base = {
          row: row.row,
          name: row.values.name,
          phone: row.values.phone,
          rawValues: row.raw,
        }
        try {
          const res = await createLead({
            p_name: row.values.name,
            p_phone: row.values.phone,
            p_course: row.values.course || null,
            p_source: row.values.source,
            p_email: row.values.email || null,
            p_city: row.values.city || null,
            p_budget_told: row.values.budget,
            p_joining_month: row.values.joining || null,
            p_language: row.values.language,
            p_assigned_to: null,
            p_remark: row.values.remark || 'Imported via bulk file',
          })
          if (res.result === 'created') {
            out.push({ ...base, status: 'created', detail: res.lead_code })
          } else if (res.result === 'cross_course') {
            out.push({ ...base, status: 'cross_course', detail: `${res.lead_code} — cross-course, routed to existing counselor` })
          } else if (res.result === 'duplicate') {
            if (dupMode === 'update') {
              try {
                const { insforge } = await import('@/lib/insforge')
                await insforge.database.rpc('append_remark', {
                  p_lead_id: res.lead_id,
                  p_remark: `Re-inquiry imported from file (${pf?.fileName ?? 'import'}) — lead details: ${row.values.name}, ${row.values.phone}`,
                  p_channel: 'Note',
                })
                out.push({ ...base, status: 'duplicate', detail: `${res.lead_code} — re-inquiry remark appended to existing lead` })
              } catch (err) {
                out.push({ ...base, status: 'error', detail: `${res.lead_code} — duplicate; remark failed: ${rpcErrorMessage(err)}` })
              }
            } else if (dupMode === 'anyway') {
              out.push({ ...base, status: 'duplicate', detail: `${res.lead_code} — exact duplicate blocked at the database (phone + course already exist)` })
            } else {
              out.push({ ...base, status: 'skipped', detail: `${res.lead_code} — duplicate skipped by your choice` })
            }
          } else {
            out.push({ ...base, status: 'created', detail: res.lead_code })
          }
        } catch (err) {
          out.push({ ...base, status: 'error', detail: rpcErrorMessage(err) })
        }
        if (i % 5 === 0 || i === toImport.length - 1) {
          setProgress({ done: Math.min(cursor, toImport.length), total: toImport.length })
          await new Promise((r2) => setTimeout(r2, 0)) // yield to the UI
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, toImport.length) }, () => worker()))
    setResults(out)
    setImporting(false)
    await refreshLeads()
    setStep(3)
  }

  /* ---- error CSV download ---- */
  function downloadErrors() {
    if (!results) return
    const rows = results
      .filter((r) => r.status === 'error' || r.status === 'skipped' || r.status === 'duplicate')
      .map((r) => ({
        row: r.row,
        name: r.rawValues.name ?? r.name,
        phone: r.rawValues.phone ?? r.phone,
        email: r.rawValues.email ?? '',
        reason: r.detail,
      }))
    if (rows.length === 0) return
    const csv = toCsv(rows as unknown as Record<string, unknown>[], [
      { key: 'row', header: 'Original row' },
      { key: 'name', header: 'Name (as in file)' },
      { key: 'phone', header: 'Phone (as in file)' },
      { key: 'email', header: 'Email (as in file)' },
      { key: 'reason', header: 'Reason' },
    ])
    downloadCsv('lead-import-errors.csv', csv)
  }

  /* ---- template download (.xlsx) ---- */
  async function downloadTemplate() {
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.aoa_to_sheet([
      ['Name', 'Phone', 'Email', 'Course', 'Source', 'City', 'Budget Told (₹)', 'Joining Month', 'Language', 'Remarks'],
      ['Ravi Kumar', '9876543210', 'ravi.k@gmail.com', 'SAP FICO', 'Website', 'Bangalore', '35000', 'Immediate', 'Kannada', 'Called from landing page'],
      ['Meera Nair', '+91 98650 77890', 'meera.n@outlook.com', 'Data Science', 'Instagram', 'Kochi', '60k', 'Dec 2026', 'English', ''],
      ['ಅನಿಲ್ ಕುಮಾರ್ Anil Kumar', '098765 43210', '', 'sap-abap', 'Referral', 'Mysore', '₹40,000', 'Jan 2027', '', 'Walk-in follow-up'],
    ])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Leads')
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
    const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'syvaxia-lead-import-template.xlsx'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  /* ── derived per-step pieces ── */
  const previewRows = evaluated?.rows.slice(0, 10) ?? []

  function setFieldForCol(colIndex: number, field: ImportField | null) {
    setMapping((prev) => {
      const next: MappingState = { ...prev }
      // one field ↔ one column, both directions
      for (const f of IMPORT_FIELDS) {
        if (next[f]?.colIndex === colIndex) delete next[f]
        if (field && next[f]?.field === field) delete next[f]
      }
      if (field) {
        next[field] = { field, colIndex, header: headers[colIndex] ?? '', confidence: 'matched' }
      }
      return next
    })
  }

  /** auto-match map, computed once per header set — drives the badges */
  const autoMatch = useMemo(() => (headers.length ? autoMapColumns(headers) : {}), [headers])

  const mappedFieldOfCol = useCallback(
    (colIndex: number): ImportField | null => {
      for (const f of IMPORT_FIELDS) if (mapping[f]?.colIndex === colIndex) return f
      return null
    },
    [mapping]
  )

  const imported = results?.filter((r) => r.status === 'created').length ?? 0
  const crossRouted = results?.filter((r) => r.status === 'cross_course').length ?? 0
  const dupCount = results?.filter((r) => r.status === 'duplicate' || r.status === 'skipped').length ?? 0
  const errored = results?.filter((r) => r.status === 'error').length ?? 0
  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <div className="space-y-5">
      {/* stepper */}
      <ol className="flex items-center gap-2 text-[12px]">
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                // free navigation back; forward only via Next
                if (i < step && !importing) setStep(i)
              }}
              disabled={importing}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2 py-1 font-medium',
                i === step ? 'bg-primary-soft text-primary' : i < step ? 'text-ink-soft hover:bg-gray-100' : 'text-ink-faint'
              )}
            >
              <span
                className={cn(
                  'grid h-4.5 w-4.5 place-items-center rounded-full text-[10px] font-semibold',
                  i < step ? 'bg-primary text-white' : i === step ? 'bg-primary text-white' : 'bg-gray-200 text-ink-faint'
                )}
                style={{ height: 18, width: 18 }}
              >
                {i + 1}
              </span>
              {label}
            </button>
            {i < STEPS.length - 1 && <span className="h-px w-5 bg-hairline" aria-hidden="true" />}
          </li>
        ))}
      </ol>

      {error && (
        <p className="flex items-start gap-2 rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">
          <TriangleAlert size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}

      {/* ── STEP 1: Upload ── */}
      {step === 0 && (
        <div className="space-y-4 animate-fade-up">
          <div
            ref={dropRef}
            className="grid place-items-center gap-2 rounded-lg border border-dashed border-lineStrong bg-gray-100/50 px-6 py-10 text-center transition-colors"
            role="button"
            tabIndex={0}
            aria-label="Upload a spreadsheet"
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click() }}
          >
            <FileSpreadsheet size={28} strokeWidth={1.5} className="text-ink-faint" />
            <p className="text-[13px] font-medium text-ink">
              {parsing ? 'Reading file…' : 'Drag & drop your file here, or click to browse'}
            </p>
            <p className="text-[12px] text-ink-faint">.xlsx, .xls or .csv · max 10 MB · any column order</p>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFile(f)
                e.target.value = ''
              }}
            />
          </div>
          <button onClick={() => void downloadTemplate()} className="btn-ghost text-[12px]">
            <Download size={13} strokeWidth={1.5} />
            Download sample .xlsx template
          </button>
        </div>
      )}

      {/* sheet + header-row controls (revisitable) */}
      {pf && pf.sheetNames.length > 1 && step <= 1 && (
        <label className="flex items-center gap-2 text-[12px]">
          <span className="font-medium text-ink-soft">Sheet</span>
          <select
            className="input h-7 !w-auto text-[12px]"
            value={pf.sheetName}
            disabled={parsing}
            onChange={(e) => {
              const name = e.target.value
              void (async () => {
                setParsing(true)
                setError(null)
                try {
                  const re = await readFileMatrix(pf.file, name)
                  const { headers: hs, rows: rs } = rowsFromMatrix(re, re.headerRowIndex)
                  setPf(re)
                  setHeaders(hs)
                  setDataRows(rs)
                  setMapping(autoMapColumns(hs))
                  setUsedMemory(false)
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Could not re-read this workbook.')
                } finally {
                  setParsing(false)
                }
              })()
            }}
          >
            {pf.sheetNames.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}

      {/* ── STEP 2: Map columns ── */}
      {step === 1 && pf && (
        <div className="space-y-3 animate-fade-up">
          {usedMemory && (
            <p className="rounded-md bg-infoBg px-3 py-1.5 text-[12px] text-info">
              Mapping restored from your last import of this file shape — adjust below if needed.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <span className="font-medium text-ink">
              {pf.fileName} · <span className="num">{dataRows.length}</span> rows
            </span>
            <label className="flex items-center gap-1.5">
              <span className="text-ink-soft">Header row</span>
              <select
                className="input h-7 !w-auto text-[12px]"
                value={pf.headerRowIndex}
                onChange={(e) => {
                  const idx = Number(e.target.value)
                  const { headers: hs, rows: rs } = rowsFromMatrix(pf, idx)
                  setHeaders(hs)
                  setDataRows(rs)
                  setPf({ ...pf, headerRowIndex: idx })
                  setMapping(autoMapColumns(hs))
                  setUsedMemory(false)
                }}
              >
                {pf.matrix.slice(0, Math.min(15, pf.matrix.length)).map((row, i) => (
                  <option key={i} value={i}>
                    Row {i + 1}: {row.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 4).join(' · ') || '(empty)'}
                  </option>
                ))}
              </select>
            </label>
            {evaluated && evaluated.skippedBlank > 0 && (
              <span className="text-ink-faint">{evaluated.skippedBlank} blank rows will be ignored</span>
            )}
          </div>

          <div className="overflow-hidden rounded-lg border border-hairline bg-surface">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-hairline bg-gray-100 text-left text-[11px] font-medium text-ink-soft">
                  <th className="px-3 py-2">Column in file</th>
                  <th className="px-3 py-2">Sample values</th>
                  <th className="w-56 px-3 py-2">CRM field</th>
                </tr>
              </thead>
              <tbody>
                {headers.map((h, colIndex) => {
                  const field = mappedFieldOfCol(colIndex)
                  const suggestion = field ? autoMatch[field] ?? null : null
                  const samples = dataRows.slice(0, 3).map((r) => String(r[`__c${colIndex}`] ?? '').trim()).filter(Boolean)
                  const isBlankCol = h === '(blank column)'
                  return (
                    <tr key={colIndex} className={cn('border-b border-hairline last:border-b-0', isBlankCol && 'opacity-50')}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-ink">{h}</span>
                        {field ? (
                          <span className="badge ml-2 bg-successBg text-success">
                            {mapping[field]?.confidence === 'suggested' ? 'suggested' : 'matched'}
                          </span>
                        ) : (
                          !isBlankCol && <span className="badge ml-2 bg-warningBg text-warning">unmapped</span>
                        )}
                        {!field && suggestion && (
                          <span className="badge ml-1 bg-infoBg text-info">try: {FIELD_LABELS[suggestion.field]}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {samples.length > 0 ? (
                          <span className="text-ink-soft">
                            {samples.map((sv, i) => (
                              <span key={i}>
                                {i > 0 && ' · '}
                                <span className="num">{sv.length > 24 ? `${sv.slice(0, 24)}…` : sv}</span>
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-ink-faint">no data</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          className="input h-8 text-[12px]"
                          value={field ?? ''}
                          onChange={(e) => setFieldForCol(colIndex, (e.target.value || null) as ImportField | null)}
                          aria-label={`Map column ${h}`}
                        >
                          <option value="">Ignore this column</option>
                          {IMPORT_FIELDS.map((f) => {
                            const taken = mapping[f] && mapping[f]!.colIndex !== colIndex
                            return (
                              <option key={f} value={f} disabled={!!taken}>
                                {FIELD_LABELS[f]}
                                {taken ? ' (already mapped)' : ''}
                              </option>
                            )
                          })}
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {requiredMissing.length > 0 && (
            <p className="flex items-center gap-2 rounded-md bg-warningBg px-3 py-2 text-[12px] font-medium text-warning">
              <TriangleAlert size={14} strokeWidth={1.5} />
              Required fields not mapped: {requiredMissing.map((f) => FIELD_LABELS[f]).join(', ')}
            </p>
          )}

          {/* default course — the backend rejects rows without one */}
          <label className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-medium text-ink-soft">
              Default course for rows without a recognizable course:
            </span>
            <select
              className="input h-7 !w-auto text-[12px]"
              value={defaultCourse}
              onChange={(e) => setDefaultCourse(e.target.value)}
            >
              <option value="">— pick a course —</option>
              {COURSES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            {rowsWithoutCourse > 0 && !defaultCourse && (
              <span className="text-[11px] font-medium text-warning num">
                {rowsWithoutCourse} row{rowsWithoutCourse === 1 ? '' : 's'} need{rowsWithoutCourse === 1 ? 's' : ''} a course
              </span>
            )}
          </label>
          {needsDefaultCourse && (
            <p className="flex items-center gap-2 rounded-md bg-warningBg px-3 py-2 text-[12px] font-medium text-warning">
              <TriangleAlert size={14} strokeWidth={1.5} />
              The CRM requires a course on every lead — pick a default course above to continue.
            </p>
          )}
        </div>
      )}

      {/* ── STEP 3: Preview ── */}
      {step === 2 && evaluated && (
        <div className="space-y-3 animate-fade-up">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="badge bg-successBg text-success num">{validRows.length} valid</span>
            {dupRows.length > 0 && <span className="badge bg-warningBg text-warning num">{dupRows.length} duplicates in file</span>}
            {skipRows.length > 0 && <span className="badge bg-errorBg text-error num">{skipRows.length} will be skipped</span>}
            {warnedRows.length > 0 && <span className="badge bg-infoBg text-info num">{warnedRows.length} with warnings</span>}
            {evaluated.skippedBlank > 0 && <span className="text-ink-faint num">{evaluated.skippedBlank} blank rows ignored</span>}
          </div>

          <div className="thin-scroll overflow-auto rounded-lg border border-hairline bg-surface">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-hairline bg-gray-100 text-left text-[11px] font-medium text-ink-soft">
                  <th className="px-2.5 py-2">Row</th>
                  {(['name', 'phone', 'email', 'course', 'source', 'city', 'budget', 'joining', 'language', 'remark'] as ImportField[]).map((f) => (
                    <th key={f} className="whitespace-nowrap px-2.5 py-2">{FIELD_LABELS[f]}</th>
                  ))}
                  <th className="px-2.5 py-2">Check</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.map((r) => (
                  <tr key={r.row} className={cn('border-b border-hairline last:border-b-0', r.status !== 'valid' && 'opacity-70')}>
                    <td className="num px-2.5 py-1.5 text-ink-faint">#{r.row}</td>
                    {(['name', 'phone', 'email', 'course', 'source', 'city', 'budget', 'joining', 'language', 'remark'] as ImportField[]).map((f) => {
                      const v = r.values[f]
                      const issue = r.issues.find((i) => i.field === f)
                      return (
                        <td key={f} className={cn('px-2.5 py-1.5 align-top', issue && 'bg-warningBg/60')}>
                          {v === '' || v === 0 ? (
                            <span className="text-ink-faint">—</span>
                          ) : (
                            <span className="num">{String(v).length > 18 ? `${String(v).slice(0, 18)}…` : String(v)}</span>
                          )}
                          {issue && <span className="block max-w-[160px] text-[10px] leading-tight text-warning">{issue.message}</span>}
                        </td>
                      )
                    })}
                    <td className="px-2.5 py-1.5 align-top">
                      {r.status === 'valid' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-success">
                          <CheckCircle2 size={13} strokeWidth={1.5} /> OK
                        </span>
                      ) : r.status === 'duplicate' ? (
                        <span className="font-medium text-warning">{r.reason}</span>
                      ) : (
                        <span className="font-medium text-error">{r.reason}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {evaluated.rows.length > 10 && (
              <p className="border-t border-hairline px-3 py-1.5 text-[11px] text-ink-faint">
                Showing first 10 of {evaluated.rows.length} mapped rows
              </p>
            )}
          </div>

          <fieldset className="rounded-lg border border-hairline p-3">
            <legend className="px-1 text-[12px] font-semibold text-ink">If a lead already exists (same phone)</legend>
            <div className="mt-1 space-y-1.5">
              {(
                [
                  ['skip', 'Skip duplicates', 'Existing lead stays untouched, row is reported'],
                  ['update', 'Update existing', 'Append a re-inquiry remark to the existing lead'],
                  ['anyway', 'Import anyway', 'Attempt creation — exact duplicates are still blocked by the database'],
                ] as [DupMode, string, string][]
              ).map(([value, label, desc]) => (
                <label key={value} className="flex items-start gap-2">
                  <input type="radio" name="dupmode" className="mt-0.5 accent-[#3E63DD]" checked={dupMode === value} onChange={() => setDupMode(value)} />
                  <span>
                    <b className="text-[12.5px] font-medium text-ink">{label}</b>
                    <span className="block text-[11px] text-ink-faint">{desc}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      {/* ── STEP 4: Import + result ── */}
      {step === 3 && (
        <div className="space-y-3 animate-fade-up">
          {importing ? (
            <div className="space-y-2 rounded-lg border border-hairline bg-surface p-4">
              <div className="flex items-center justify-between text-[12px] font-medium text-ink">
                <span>Importing… {progress.done} of {progress.total}</span>
                <span className="num">{pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
              </div>
              <button
                className="btn-ghost text-[12px]"
                onClick={() => {
                  cancelRef.current = true
                  setCancelled(true)
                }}
              >
                Cancel remaining rows
              </button>
            </div>
          ) : results ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="badge bg-successBg text-success num">{imported} imported</span>
                {crossRouted > 0 && <span className="badge bg-infoBg text-info num">{crossRouted} cross-course routed</span>}
                {dupCount > 0 && <span className="badge bg-warningBg text-warning num">{dupCount} duplicates</span>}
                {errored > 0 && <span className="badge bg-errorBg text-error num">{errored} skipped / failed</span>}
                {(evaluated?.skippedBlank ?? 0) > 0 && (
                  <span className="text-ink-faint num">{evaluated?.skippedBlank} blank rows ignored</span>
                )}
                {cancelled && <span className="text-[11px] text-ink-faint">cancelled early</span>}
              </div>
              <div className="thin-scroll max-h-72 overflow-auto rounded-lg border border-hairline bg-surface">
                <table className="w-full text-[12px]">
                  <tbody>
                    {results.map((r, i) => (
                      <tr key={`${r.row}-${i}`} className="border-b border-hairline last:border-b-0">
                        <td className="num px-2.5 py-1.5 text-ink-faint">#{r.row}</td>
                        <td className="px-2.5 py-1.5 font-medium">{r.name || '—'}</td>
                        <td className="num px-2.5 py-1.5">{r.phone || '—'}</td>
                        <td className="px-2.5 py-1.5">
                          <span
                            className={cn(
                              'font-medium',
                              r.status === 'created' ? 'text-success'
                                : r.status === 'duplicate' ? 'text-warning'
                                : r.status === 'cross_course' ? 'text-primary'
                                : r.status === 'skipped' ? 'text-ink-faint'
                                : 'text-error'
                            )}
                          >
                            {r.status === 'created' ? 'Created'
                              : r.status === 'duplicate' ? 'Duplicate'
                              : r.status === 'cross_course' ? 'Routed'
                              : r.status === 'skipped' ? 'Skipped'
                              : 'Failed'}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-ink-soft">{r.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(errored > 0 || dupCount > 0) && (
                <button onClick={downloadErrors} className="btn-secondary text-[12px]">
                  <Download size={13} strokeWidth={1.5} />
                  Download error report (CSV)
                </button>
              )}
              <div className="flex gap-2">
                <button
                  className="btn-secondary text-[12px]"
                  onClick={() => {
                    setResults(null)
                    setPf(null)
                    setMapping({})
                    setStep(0)
                  }}
                >
                  Import another file
                </button>
                <button className="btn-primary text-[12px]" onClick={onDone}>
                  Done
                </button>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* wizard navigation */}
      {step < 3 && (
        <div className="flex items-center gap-2 border-t border-hairline pt-4">
          {step > 0 && (
            <button
              className="btn-secondary text-[12px]"
              onClick={() => setStep((s) => s - 1)}
              disabled={importing}
            >
              <ArrowLeft size={13} strokeWidth={1.5} />
              Back
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            {step === 1 && (
              <button
                className="btn-secondary text-[12px]"
                onClick={() => {
                  saveMappingMemory()
                  setStep(2)
                }}
                disabled={requiredMissing.length > 0 || needsDefaultCourse}
                title={
                  requiredMissing.length > 0
                    ? `Map ${requiredMissing.map((f) => FIELD_LABELS[f]).join(', ')} first`
                    : needsDefaultCourse
                      ? 'Pick a default course — rows without a recognizable course will be rejected'
                      : undefined
                }
              >
                Preview import
                <ArrowRight size={13} strokeWidth={1.5} />
              </button>
            )}
            {step === 2 && (
              <button
                className="btn-primary text-[12px]"
                onClick={() => {
                  setStep(3)
                  void runImport()
                }}
                disabled={validRows.length === 0}
              >
                Import {validRows.length} lead{validRows.length === 1 ? '' : 's'}
                <ArrowRight size={13} strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
