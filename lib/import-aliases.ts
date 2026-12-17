/**
 * Import alias config — the single place where file-header vocabulary is
 * defined. Adding a new synonym here is all that is needed to teach the
 * importer a new header spelling.
 */

import type { ImportField } from './import-parser.ts'

/** Canonical CRM fields and their accepted header aliases (normalized: lowercase, alphanumerics only). */
export const FIELD_ALIASES: Record<ImportField, string[]> = {
  name: [
    'name', 'fullname', 'studentname', 'leadname', 'customername', 'clientname',
    'enquiryname', 'inquiryname', 'candidatename', 'candidate', 'firstname',
    'givenname', 'contactperson', 'personname', 'who',
  ],
  phone: [
    'phone', 'phoneno', 'phonenumber', 'mobile', 'mobileno', 'mobilenumber',
    'contactno', 'contactnumber', 'contact', 'whatsapp', 'whatsappno',
    'whatsappnumber', 'number', 'cell', 'cellno', 'msisdn', 'tel', 'telephone',
  ],
  email: [
    'email', 'emailid', 'emailaddress', 'mail', 'mailid', 'gmail', 'emailid1',
  ],
  course: [
    'course', 'courses', 'courseinterested', 'interestedcourse', 'courseofinterest',
    'training', 'trainingprogram', 'program', 'programme', 'technology',
    'module', 'subject', 'domain', 'stream',
  ],
  source: [
    'source', 'leadsource', 'enquirysource', 'inquirysource', 'channel',
    'campaign', 'platform', 'sourceofenquiry', 'mediumsource', 'medium',
  ],
  city: [
    'city', 'location', 'place', 'town', 'district', 'area', 'locality',
    'region', 'statecity',
  ],
  budget: [
    'budget', 'budgettold', 'budgetinr', 'budgettoldinr', 'fees', 'fee',
    'feesquoted', 'feequoted', 'quotedfee', 'expectedfee', 'totalfee',
    'totalfees', 'coursefee', 'coursefees', 'feestructure', 'amount', 'price',
    'offeredprice', 'package',
  ],
  joining: [
    'joiningmonth', 'joining', 'expectedjoining', 'probablejoining',
    'joiningdate', 'startmonth', 'startmonthyear', 'month', 'doj', 'dateofjoining',
    'preferredmonth', 'when',
  ],
  language: [
    'language', 'preferredlanguage', 'preflanguage', 'communicationlanguage',
    'mediumofinstruction', 'mothertongue',
  ],
  remark: [
    'remark', 'remarks', 'note', 'notes', 'comment', 'comments', 'message',
    'description', 'feedback', 'additionalinfo', 'extra',
  ],
}

/** CRM fields that must be mapped (or the wizard blocks Next). */
export const REQUIRED_FIELDS: ImportField[] = ['name', 'phone']

/** Human labels for the mapping dropdown. */
export const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Name',
  phone: 'Phone',
  email: 'Email',
  course: 'Course',
  source: 'Source',
  city: 'City',
  budget: 'Budget told (₹)',
  joining: 'Joining month',
  language: 'Language',
  remark: 'Opening remark',
}

/** Source vocabulary — unknown file values fall back to 'Bulk Import'. */
export const SOURCE_ALIASES: Record<string, string> = {
  website: 'Website', web: 'Website', landingpage: 'Website', google: 'Website',
  form: 'Website', organic: 'Website', seo: 'Website',
  whatsapp: 'WhatsApp', wa: 'WhatsApp', whatsup: 'WhatsApp',
  linkedin: 'LinkedIn', linked: 'LinkedIn',
  instagram: 'Instagram', insta: 'Instagram', ig: 'Instagram',
  referral: 'Referral', reference: 'Referral', referred: 'Referral', wordofmouth: 'Referral',
  walkin: 'Walk-In', walk: 'Walk-In', storevisit: 'Walk-In', visit: 'Walk-In',
  bulkimport: 'Bulk Import', import: 'Bulk Import', list: 'Bulk Import', data: 'Bulk Import',
}

/** Status vocabulary — unknown values fall back to 'New'. (Status lives on
 * existing leads; imported rows always start at 'New' via createLead, so
 * status columns are accepted but informational.) */
export const STATUS_ALIASES: Record<string, string> = {
  new: 'New', fresh: 'New',
  contacted: 'Contacted', called: 'Contacted', reached: 'Contacted',
  demoscheduled: 'Demo Scheduled', demo: 'Demo Scheduled', demos: 'Demo Scheduled',
  demoattended: 'Demo Attended', attended: 'Demo Attended',
  negotiation: 'Negotiation', negotiating: 'Negotiation', negotiationstage: 'Negotiation',
  enrolled: 'Enrolled', joined: 'Enrolled', won: 'Enrolled', admitted: 'Enrolled', converted: 'Enrolled',
  lost: 'Lost', rejected: 'Lost', dead: 'Lost', dropped: 'Lost',
}

/** Fuzzy-matching tolerance: headers within this edit distance of an alias
 * are offered as "suggested", never auto-confirmed. */
export const FUZZY_THRESHOLD = 2
