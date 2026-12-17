// Admin: create a counselor/admin account. The caller's Bearer token is
// verified first; only active admins may create users.
import { createClient, createAdminClient } from 'npm:@insforge/sdk';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
} as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const base = Deno.env.get('INSFORGE_BASE_URL')!;
  const apiKey = Deno.env.get('API_KEY')!;

  try {
    // 1. verify caller
    const authHeader = req.headers.get('Authorization') ?? '';
    const userToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!userToken) return json({ error: 'Unauthorized' }, 401);

    const userClient = createClient({ baseUrl: base, edgeFunctionToken: userToken });
    const { data: meData } = await userClient.auth.getCurrentUser();
    const callerId = meData?.user?.id;
    if (!callerId) return json({ error: 'Unauthorized' }, 401);

    const admin = createAdminClient({ baseUrl: base, apiKey });
    const { data: callerProfiles } = await admin.database
      .from('profiles')
      .select('role, is_active')
      .eq('id', callerId)
      .limit(1);
    const caller = callerProfiles?.[0];
    if (!caller || caller.role !== 'admin' || caller.is_active !== true) {
      return json({ error: 'Admin access required' }, 403);
    }

    // 2. validate payload
    const body = await req.json().catch(() => null);
    const email = String(body?.email ?? '').trim();
    const password = String(body?.password ?? '');
    const name = String(body?.name ?? '').trim();
    const role = body?.role === 'admin' ? 'admin' : 'counselor';
    if (!email.includes('@') || password.length < 8 || name.length < 2) {
      return json({ error: 'Invalid input (email, name, password>=8 chars)' }, 400);
    }

    // 3. create auth user (admin key bypasses email verification)
    const createRes = await fetch(`${base}/api/auth/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ email, password, name }),
    });
    if (!createRes.ok) {
      const errBody = await createRes.json().catch(() => ({}));
      return json({ error: errBody?.message ?? 'User creation failed' }, createRes.status);
    }
    const created = await createRes.json();
    const userId = created?.user?.id ?? created?.id;

    // 4. stamp RBAC profile
    if (userId) {
      await admin.database.from('profiles').insert([
        { id: userId, email, full_name: name, role, is_active: true },
      ]);
    }

    return json({ ok: true, user_id: userId, role });
  } catch (err) {
    console.error('admin-create-user failed:', err);
    return json({ error: 'Internal error' }, 500);
  }
}
