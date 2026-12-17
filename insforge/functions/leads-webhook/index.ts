// syvaxia.com lead capture webhook.
// Endpoint: POST {INSFORGE_BASE_URL}/functions/leads-webhook
// Auth:     X-Webhook-Secret header (create with: insforge secrets add LEADS_WEBHOOK_SECRET <value>)
// Body:     { name, phone, course, source, email?, city?, budget?, joining_month?, language?, remark? }
// Behavior: identical zero-duplicate pipeline — exact Phone+Course blocked with a
//           timestamped note on the existing record; cross-course routed to the
//           existing counselor; fresh leads round-robined to the least-loaded
//           counselor with a mandatory IST follow-up date.
import { createAdminClient } from 'npm:@insforge/sdk';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Webhook-Secret',
} as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

const COURSES = [
  'SAP ABAP', 'SAP FICO', 'SAP MM', 'SAP WM', 'SAP SuccessFactors',
  'Full Stack', 'Data Science', 'AI/ML', 'Business Analytics',
];

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const base = Deno.env.get('INSFORGE_BASE_URL')!;
  const apiKey = Deno.env.get('API_KEY')!;
  const expected = Deno.env.get('LEADS_WEBHOOK_SECRET');

  try {
    // secret gate
    if (!expected) return json({ error: 'Webhook secret not configured' }, 500);
    const provided = req.headers.get('X-Webhook-Secret');
    if (!provided || provided !== expected) {
      return json({ error: 'Invalid webhook secret' }, 401);
    }

    const body = await req.json().catch(() => null);
    if (!body) return json({ error: 'Invalid JSON body' }, 400);

    const name = String(body.name ?? '').trim();
    const phone = String(body.phone ?? '');
    const course = String(body.course ?? '').trim();
    const source = String(body.source ?? 'Website').trim() || 'Website';

    if (name.length < 2) return json({ error: 'INVALID_NAME' }, 422);
    if (!/^[6-9][0-9]{9}$/.test(phone.replace(/[^0-9]/g, '').replace(/^91(?=[0-9]{10}$)/, ''))) {
      return json({ error: 'INVALID_PHONE — need a 10-digit Indian mobile' }, 422);
    }
    if (!COURSES.includes(course)) return json({ error: `UNKNOWN_COURSE — allowed: ${COURSES.join(', ')}` }, 422);

    const admin = createAdminClient({ baseUrl: base, apiKey });
    const { data, error } = await admin.database.rpc('webhook_create_lead', {
      p_name: name,
      p_phone: phone,
      p_course: course,
      p_source: source,
      p_email: body.email ? String(body.email).trim() : null,
      p_city: body.city ? String(body.city).trim() : null,
      p_budget_told: Number(body.budget) || 0,
      p_joining_month: body.joining_month ? String(body.joining_month) : null,
      p_language: body.language ? String(body.language) : 'English',
      p_remark: body.remark ? String(body.remark) : null,
    });

    if (error) {
      console.error('webhook_create_lead failed:', error);
      return json({ error: String((error as Error).message ?? 'Ingestion failed') }, 422);
    }

    return json(data ?? { result: 'unknown' });
  } catch (err) {
    console.error('leads-webhook failed:', err);
    return json({ error: 'Internal error' }, 500);
  }
}
