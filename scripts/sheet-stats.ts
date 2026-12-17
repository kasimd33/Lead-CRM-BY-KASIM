/* Dry-run the user's legacy master sheet through the import engine. */
import { readFileSync } from 'node:fs'
import Papa from 'papaparse'
import { autoMapColumns, buildImportRows, detectHeaderRow } from '../lib/import-parser.ts'

const csv = readFileSync('C:/Users/91701/AppData/Local/Temp/figshot/gs.csv', 'utf8')
const parsed = Papa.parse<unknown[]>(csv, { skipEmptyLines: false })
const matrix = parsed.data as unknown[][]
const headerIdx = detectHeaderRow(matrix)
const rawHeaders = (matrix[headerIdx] as unknown[]).map((h) => String(h ?? '').trim())

// build __c-keyed rows (blank rows dropped by the engine)
const rows = matrix.slice(headerIdx + 1).map((line) => {
  const obj: Record<string, unknown> = {}
  for (let c = 0; c < rawHeaders.length; c++) obj[`__c${c}`] = String(line?.[c] ?? '').trim()
  return obj
})

const m = autoMapColumns(rawHeaders)
console.log('auto-mapping:')
for (const [field, mapping] of Object.entries(m)) {
  console.log(`  ${field.padEnd(8)} ← "${mapping!.header}" (${mapping!.confidence})`)
}

const { rows: built, skippedBlank } = buildImportRows(
  rawHeaders, rows, m, { defaultCourse: 'SAP ABAP', remarkSuffix: 'Imported via bulk file' }
)
const valid = built.filter((r) => r.status === 'valid')
const dups = built.filter((r) => r.status === 'duplicate')
const skips = built.filter((r) => r.status === 'skip')
const warned = valid.filter((r) => r.issues.length > 0)

console.log(`\nrows in file: ${built.length + skippedBlank}`)
console.log(`valid: ${valid.length}`)
console.log(`in-file duplicates: ${dups.length}`)
console.log(`skipped: ${skips.length}`)
console.log(`blank rows ignored: ${skippedBlank}`)
console.log(`valid rows with warnings: ${warned.length}`)

// issue breakdown
const byField: Record<string, number> = {}
for (const r of built) for (const i of r.issues) byField[i.field] = (byField[i.field] ?? 0) + 1
console.log('issue breakdown:', byField)

const srcClamped = new Set(
  valid.filter((r) => r.raw.source && r.values.remark.includes('Source in file')).map((r) => r.raw.source)
)
console.log('file sources preserved into remarks:', [...srcClamped])
console.log('\nsample stored values (first 3 valid):')
for (const r of valid.slice(0, 3)) {
  console.log(`  #${r.row} ${r.values.name} | ${r.values.phone} | ${r.values.course} | budget ${r.values.budget} | joining ${r.values.joining || '—'}`)
}
