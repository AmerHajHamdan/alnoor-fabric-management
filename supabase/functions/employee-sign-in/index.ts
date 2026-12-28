// Signs an employee in by number and code. "Verify JWT" stays on: the page's publishable key is enough to call it.
// The database counts wrong tries and locks the account; see supabase-022-short-employee-codes.sql.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

// Same addresses as in manage-employee.
const ALLOWED_ORIGINS = Deno.env.get('SUPABASE_URL') === 'https://pbnyiljmscsjlbalgtte.supabase.co'
  ? ['https://app.nourtextiles.com', 'https://amerhajhamdan.github.io']
  : ['https://test.nourtextiles.com'];
const corsFor = (request: Request) => ({
  'Access-Control-Allow-Origin': ALLOWED_ORIGINS.find(origin => origin === request.headers.get('Origin')) || ALLOWED_ORIGINS[0],
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
});

const key = (dictionary: string, legacy: string) => {
  const keys = JSON.parse(Deno.env.get(dictionary) || '{}');
  return keys.default || Deno.env.get(legacy)!;
};
const url = Deno.env.get('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve(async request => {
  const cors = corsFor(request);
  const reply = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply(405, { ok: false, error: 'method' });
  try {
    const input = await request.json();
    const code = String(input.code || '');
    const pin = String(input.pin || '');
    if (!/^[0-9]{2,8}$/.test(code) || !/^[0-9]{4,12}$/.test(pin)) return reply(200, { ok: false, error: 'invalid' });

    const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), options);
    const { data: attempt, error: attemptError } = await admin.rpc('begin_employee_sign_in', { p_code: code, p_pin: pin });
    if (attemptError) throw attemptError;
    if (attempt.locked_minutes) return reply(200, { ok: false, error: 'locked', minutes: attempt.locked_minutes });
    if (!attempt.user_id) return reply(200, { ok: false, error: 'invalid' });

    const visitor = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), options);
    // Codes set before 022 were the password itself, and stay so until they are changed.
    for (const password of pin.length < 6 ? [attempt.password] : [attempt.password, pin]) {
      const { data, error } = await visitor.auth.signInWithPassword({ email: `emp-${code}@staff.alnoor.invalid`, password });
      if (!error) {
        await admin.rpc('clear_employee_sign_in', { p_user_id: attempt.user_id });
        return reply(200, { ok: true, access_token: data.session.access_token, refresh_token: data.session.refresh_token });
      }
      if (error.code !== 'invalid_credentials') throw error;
    }
    return reply(200, attempt.pause_minutes ? { ok: false, error: 'locked', minutes: attempt.pause_minutes } : { ok: false, error: 'invalid' });
  } catch (error) {
    console.error(error);
    return reply(500, { ok: false, error: 'server' });
  }
});
