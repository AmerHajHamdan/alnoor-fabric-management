// Creates employee sign-in accounts and resets their codes. Keep "Verify JWT" on.
// The secret key stays here; every permission check runs in the database as the caller.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

// The old address stays until every device has moved to the new one. The test project accepts only the test copy.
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

const signInEmail = (code: string) => `emp-${code}@staff.alnoor.invalid`;
const weakPin = (pin: string) =>
  !/^[0-9]{4,8}$/.test(pin) || /^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin);

Deno.serve(async request => {
  const cors = corsFor(request);
  const reply = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  const refuse = (error: string) => reply(200, { ok: false, error });
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply(405, { ok: false, error: 'method' });
  try {
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const caller = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), {
      ...options, global: { headers: { Authorization: `Bearer ${token}` } }
    });
    const { data: identity, error: identityError } = await caller.auth.getUser(token);
    if (identityError || !identity.user) return reply(401, { ok: false, error: 'session' });
    const admin = createClient(url, key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), options);
    const input = await request.json();
    const pin = String(input.pin || '');
    if (weakPin(pin)) return refuse('weak_pin');

    // The database turns a code into the real password; see supabase-022-short-employee-codes.sql.
    const passwordFor = async (userId: string) => {
      const { data, error } = await admin.rpc('employee_password', { p_user_id: userId, p_pin: pin });
      if (error) throw error;
      return data as string;
    };

    if (input.action === 'create') {
      const code = String(input.code || '');
      if (!/^[0-9]{2,8}$/.test(code)) return refuse('invalid_code');
      // Refuse before creating any account; register_employee checks again.
      const { data: allowed } = await caller.rpc('user_has_shop_permission', { target_shop_id: input.shop_id, permission_code: 'users.manage' });
      if (allowed !== true) return refuse('forbidden');
      const id = crypto.randomUUID();
      const created = await admin.auth.admin.createUser({
        id, email: signInEmail(code), password: await passwordFor(id), email_confirm: true, user_metadata: { must_change_pin: true }
      });
      if (created.error) return refuse(created.error.code === 'email_exists' ? 'code_taken' : created.error.message);
      const registered = await caller.rpc('register_employee', {
        p_user_id: created.data.user.id, p_shop_id: input.shop_id, p_code: code, p_full_name: String(input.full_name || ''), p_role: input.role
      });
      if (registered.error) {
        await admin.auth.admin.deleteUser(created.data.user.id); // The account made just above.
        return refuse(registered.error.code === '23505' ? 'code_taken' : registered.error.message);
      }
      return reply(200, { ok: true, user_id: created.data.user.id });
    }

    if (input.action === 'reset_pin') {
      const { data: allowed } = await caller.rpc('can_reset_employee_code', { p_user_id: input.user_id });
      if (allowed !== true) return refuse('forbidden');
      const updated = await admin.auth.admin.updateUserById(input.user_id, { password: await passwordFor(input.user_id), user_metadata: { must_change_pin: true } });
      if (updated.error) return refuse(updated.error.message);
      await admin.rpc('clear_employee_sign_in', { p_user_id: input.user_id });
      const recorded = await caller.rpc('record_employee_code_reset', { p_user_id: input.user_id });
      return reply(200, { ok: true, recorded: !recorded.error });
    }
    // An employee replaces the temporary code. This ends every session of the account, so a new one is returned.
    if (input.action === 'change_own_pin') {
      const user = identity.user;
      if (!user.user_metadata?.must_change_pin || !/^emp-[0-9]+@staff\.alnoor\.invalid$/.test(user.email || '')) return refuse('forbidden');
      const visitor = createClient(url, key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), options);
      const signIn = async (password: string) => (await visitor.auth.signInWithPassword({ email: user.email!, password })).data.session;
      const password = await passwordFor(user.id);
      if (await signIn(password) || (pin.length > 5 && await signIn(pin))) return refuse('same_pin');
      const updated = await admin.auth.admin.updateUserById(user.id, { password, user_metadata: { must_change_pin: false } });
      if (updated.error) return refuse(updated.error.message);
      const session = await signIn(password);
      return reply(200, { ok: true, access_token: session?.access_token, refresh_token: session?.refresh_token });
    }
    return refuse('unknown_action');
  } catch (error) {
    console.error(error);
    return reply(500, { ok: false, error: 'server' });
  }
});
