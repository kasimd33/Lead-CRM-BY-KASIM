import type { Alert, CallFlagType, CallOutcome, LeadStatus } from './types'

export const COURSES = [
  'SAP ABAP',
  'SAP FICO',
  'SAP MM',
  'SAP WM',
  'SAP SuccessFactors',
  'Full Stack',
  'Data Science',
  'AI/ML',
  'Business Analytics',
] as const

export const STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Demo Scheduled',
  'Demo Attended',
  'Negotiation',
  'Enrolled',
  'Lost',
]

export const ACTIVE_STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Demo Scheduled',
  'Demo Attended',
  'Negotiation',
]

export const TERMINAL_STATUSES: LeadStatus[] = ['Enrolled', 'Lost']

export const SOURCES = [
  'Website',
  'WhatsApp',
  'LinkedIn',
  'Instagram',
  'Referral',
  'Walk-In',
  'Bulk Import',
] as const

export const LANGUAGES = ['English', 'Kannada', 'Hindi', 'Telugu', 'Tamil', 'Malayalam'] as const

export const LOSS_REASONS = [
  'Budget Issue',
  'Joined Competitor',
  'Unresponsive',
  'Timing Mismatch',
  'Course Unavailable',
  'Other',
] as const

export const ALERTS: Alert[] = ['OVERDUE', 'TODAY', 'UPCOMING', 'ON TRACK', 'CLOSED']

/** Muted status pills — light tint bg, darker text, thin inset ring. */
export const ALERT_STYLES: Record<Alert, string> = {
  OVERDUE: 'bg-errorBg text-error ring-1 ring-inset ring-error/15',
  TODAY: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  UPCOMING: 'bg-infoBg text-info ring-1 ring-inset ring-info/15',
  'ON TRACK': 'bg-successBg text-success ring-1 ring-inset ring-success/15',
  CLOSED: 'bg-gray-100 text-ink-soft ring-1 ring-inset ring-gray-300/60',
}

export const STATUS_STYLES: Record<LeadStatus, string> = {
  New: 'bg-infoBg text-info ring-1 ring-inset ring-info/15',
  Contacted: 'bg-[#EEF2FB] text-[#3538CD] ring-1 ring-inset ring-[#3538CD]/15',
  'Demo Scheduled': 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  'Demo Attended': 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  Negotiation: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  Enrolled: 'bg-successBg text-success ring-1 ring-inset ring-success/15',
  Lost: 'bg-errorBg text-error ring-1 ring-inset ring-error/15',
}

export const ALERT_RANK: Record<Alert, number> = {
  OVERDUE: 1,
  TODAY: 2,
  UPCOMING: 3,
  'ON TRACK': 4,
  CLOSED: 99,
}

/** Exact 20-column CSV header sequence — Lead ID through rank. */
export const CSV_COLUMNS = [
  { key: 'lead_id', header: 'Lead ID' },
  { key: 'name', header: 'Name' },
  { key: 'phone', header: 'Phone' },
  { key: 'course', header: 'Course' },
  { key: 'status', header: 'Status' },
  { key: 'email', header: 'Email' },
  { key: 'city', header: 'City' },
  { key: 'source', header: 'Source' },
  { key: 'date_added', header: 'Date Added' },
  { key: 'budget_told', header: 'Budget Told (₹)' },
  { key: 'joining_month', header: 'Joining Month' },
  { key: 'last_contacted', header: 'Last Contacted' },
  { key: 'follow_up_date', header: 'Follow-up Date' },
  { key: 'days_to_followup', header: 'Days to Follow-up' },
  { key: 'followup_alert', header: 'Follow-up Alert' },
  { key: 'remarks_history', header: 'Remarks / Call History' },
  { key: 'language', header: 'Language' },
  { key: 'duplicate_check', header: 'Duplicate Check' },
  { key: 'key', header: 'key' },
  { key: 'rank', header: 'rank' },
] as const

/** Course + Language localized WhatsApp pitch templates. */
export const WHATSAPP_TEMPLATES: Record<string, string> = {
  English:
    'Hi {name}! Thank you for your interest in {course} at Syvaxia Technologies. Here is our latest {course} syllabus with batch timings, fees and placement assistance: {link}. Reply here and our counselor will walk you through it. — Team Syvaxia',
  Kannada:
    'ನಮಸ್ಕಾರ {name}! Syvaxia Technologies ನಲ್ಲಿ {course} ತರಬೇತಿಗಾಗಿ ನಿಮ್ಮ ಆಸಕ್ತಿಗೆ ಧನ್ಯವಾದಗಳು. {course} ಸಿಲೆಬಸ್, ಬ್ಯಾಚ್ ಸಮಯ ಮತ್ತು ಪ್ಲೇಸ್‌ಮೆಂಟ್ ವಿವರಗಳು: {link}. — Team Syvaxia',
  Hindi:
    'नमस्ते {name}! Syvaxia Technologies में {course} में आपकी रुचि के लिए धन्यवाद। {course} सिलेबस, बैच टाइमिंग और प्लेसमेंट विवरण: {link}। — Team Syvaxia',
  Telugu:
    'నమస్కారం {name}! Syvaxia Technologies లో {course} శిక్షణపై మీ ఆసక్తికి ధన్యవాదాలు. {course} సిలబస్, బ్యాచ్ టైమింగ్స్ మరియు ప్లేస్‌మెంట్ వివరాలు: {link}. — Team Syvaxia',
  Tamil:
    'வணக்கம் {name}! Syvaxia Technologies இல் {course} பயிற்சிக்கான உங்கள் ஆர்வத்திற்கு நன்றி. {course} பாடத்திட்டம், பேட்ச் நேரம் மற்றும் வேலைவாய்ப்பு விவரங்கள்: {link}. — Team Syvaxia',
  Malayalam:
    'നമസ്കാരം {name}! Syvaxia Technologies-ൽ {course} പരിശീലനത്തിനുള്ള താൽപ്പര്യത്തിന് നന്ദി. {course} സിലബസ്, ബാച്ച് സമയം, പ്ലേസ്മെന്റ് വിവരങ്ങൾ: {link}. — Team Syvaxia',
}

export const MAJOR_CITIES = [
  'Bangalore', 'Mysore', 'Hubli', 'Mangalore', 'Udupi',
  'Chennai', 'Hyderabad', 'Vijayawada', 'Visakhapatnam', 'Warangal',
  'Mumbai', 'Pune', 'Nagpur', 'Delhi', 'Noida', 'Gurugram',
  'Kochi', 'Trivandrum', 'Coimbatore', 'Kolkata',
]

export const STATUS_STEPPER: { status: LeadStatus; label: string }[] = [
  { status: 'New', label: 'New' },
  { status: 'Contacted', label: 'Contacted' },
  { status: 'Demo Scheduled', label: 'Demo Scheduled' },
  { status: 'Demo Attended', label: 'Demo Attended' },
  { status: 'Negotiation', label: 'Negotiation' },
  { status: 'Enrolled', label: 'Enrolled' },
]

/* ---- Call Logs module ---- */

export const CALL_OUTCOMES: CallOutcome[] = [
  'ANSWERED',
  'NO_ANSWER',
  'BUSY',
  'SWITCHED_OFF',
  'WRONG_NUMBER',
  'CALL_BACK_LATER',
]

/** Outcome colors follow the muted pill language of STATUS_STYLES. */
export const OUTCOME_STYLES: Record<CallOutcome, string> = {
  ANSWERED: 'bg-successBg text-success ring-1 ring-inset ring-success/15',
  CALL_BACK_LATER: 'bg-infoBg text-info ring-1 ring-inset ring-info/15',
  NO_ANSWER: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  BUSY: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  SWITCHED_OFF: 'bg-gray-100 text-ink-soft ring-1 ring-inset ring-gray-300/60',
  WRONG_NUMBER: 'bg-errorBg text-error ring-1 ring-inset ring-error/15',
}

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  ANSWERED: 'Answered',
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  SWITCHED_OFF: 'Switched off',
  WRONG_NUMBER: 'Wrong number',
  CALL_BACK_LATER: 'Call back later',
}

export const FLAG_LABEL: Record<CallFlagType, string> = {
  LONG_CALL: 'Long call',
  ANSWERED_NO_NOTES: 'Answered, no notes',
  IDENTICAL_DURATIONS: 'Identical durations',
  LATE_LOGGED: 'Logged late',
  GHOST_CONTACTED: 'Contacted, no log',
}

export const FLAG_STYLES: Record<CallFlagType, string> = {
  LONG_CALL: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  ANSWERED_NO_NOTES: 'bg-warningBg text-warning ring-1 ring-inset ring-warning/15',
  IDENTICAL_DURATIONS: 'bg-errorBg text-error ring-1 ring-inset ring-error/15',
  LATE_LOGGED: 'bg-errorBg text-error ring-1 ring-inset ring-error/15',
  GHOST_CONTACTED: 'bg-infoBg text-info ring-1 ring-inset ring-info/15',
}

/** Max timer run before the UI asks the counsellor to confirm (60 min). */
export const CALL_TIMER_WARN_SEC = 3600
