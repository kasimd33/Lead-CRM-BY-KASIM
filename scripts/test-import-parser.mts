// Quick parser test against a deliberately messy real-world-style sheet.
import { mapRows } from '../lib/import-parser.ts'

const headers = [
  'Sr No', 'Student Name', 'Mobile No.', 'Course Interested', 'Email ID',
  'Location', 'Fees Quoted (₹)', 'Expected Joining', 'Language', 'Enquiry Source', 'Notes',
]

const rows = [
  {
    'Sr No': '1',
    'Student Name': '  anil   kumar  ',
    'Mobile No.': '+91 98450 12345',
    'Course Interested': 'sap-fico',
    'Email ID': 'ANIL.K@Gmail.Com ',
    Location: 'Bangalore',
    'Fees Quoted (₹)': '₹35,000',
    'Expected Joining': 'Immediate',
    Language: 'kannada',
    'Enquiry Source': 'Website',
    Notes: 'Wants weekend batch',
  },
  {
    'Sr No': '2',
    'Student Name': 'meera nair',
    'Mobile No.': '9886077890',
    'Course Interested': 'Data Science',
    Email: '',
    'Fees Quoted (₹)': '60k',
    'Expected Joining': 'Dec 2026',
    'Enquiry Source': 'instagram',
  },
  {
    'Sr No': '3',
    'Student Name': 'Ravi Teja',
    'Mobile No.': '09701122334', // leading 0 + 11 digits
    'Course Interested': 'SAP MM Module',
    'Fees Quoted (₹)': 'Rs. 25,000/-',
    'Expected Joining': '01/2027',
  },
  {
    'Sr No': '4',
    'Student Name': 'Divya Rao',
    'Mobile No.': '9812345678',
    'Course Interested': 'ml course', // alias → AI/ML
    'Expected Joining': 'undecided',
  },
  {
    'Sr No': '5',
    'Student Name': 'Bad Phone',
    'Mobile No.': '12345', // invalid
    'Course Interested': 'SAP ABAP',
  },
  { 'Sr No': '6' }, // junk row
]

const result = mapRows(headers, rows, 'Business Analytics')
console.log('mapping:', JSON.stringify(result.mapping, null, 0).slice(0, 400))
console.log('skippedEmpty:', result.skippedEmpty)
for (const l of result.leads) {
  console.log(
    `row ${l.row}: ${l.name} | ${l.phone || 'INVALID'} | ${l.course} | ${l.email ?? '—'} | ${l.city ?? '—'} | ${l.budget} | ${l.joining} | ${l.language} | ${l.source} | ${l.remark ?? '—'}${l.problems.length ? ' ⚠ ' + l.problems.join('; ') : ''}`
  )
}
