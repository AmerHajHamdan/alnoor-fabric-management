-- 022: employee codes of 4 to 8 digits. Run once, after supabase-021-price-for-one-sale.sql.
-- Supabase refuses passwords under 6 characters, and 4 digits alone are quickly guessed. So the server turns
-- the code into a long password with a key that never leaves this database, and wrong tries lock the account.
begin;

-- Losing this key only means that management sets new codes.
create table public.employee_code_key (
  only_row boolean primary key default true check (only_row),
  secret text not null default gen_random_uuid()::text || gen_random_uuid()::text
);
insert into public.employee_code_key default values;

create table public.employee_sign_in_attempts (
  user_id uuid primary key references public.employee_profiles(user_id) on delete cascade,
  failed integer not null default 0,
  locked_until timestamptz
);

-- No policies and no grants: only the functions below read these tables.
alter table public.employee_code_key enable row level security;
alter table public.employee_sign_in_attempts enable row level security;
revoke all on public.employee_code_key, public.employee_sign_in_attempts from public, anon, authenticated, service_role;

create function public.employee_password(p_user_id uuid, p_pin text)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(secret || ':' || p_user_id || ':' || p_pin, 'UTF8')), 'hex') from public.employee_code_key
$$;

-- Counts the try before it is made, so tries sent together cannot pass the limit. A right code clears the count.
create function public.begin_employee_sign_in(p_code text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare employee uuid; tries public.employee_sign_in_attempts; pause interval;
begin
  select user_id into employee from public.employee_profiles where employee_code = p_code;
  if employee is null then return '{}'; end if;
  insert into public.employee_sign_in_attempts(user_id) values (employee) on conflict do nothing;
  select * into tries from public.employee_sign_in_attempts where user_id = employee for update;
  if tries.locked_until > now() then
    return jsonb_build_object('locked_minutes', ceil(extract(epoch from tries.locked_until - now()) / 60));
  end if;
  pause := case when (tries.failed + 1) % 5 <> 0 then null when tries.failed + 1 = 5 then interval '15 minutes'
    when tries.failed + 1 = 10 then interval '1 hour' else interval '24 hours' end;
  update public.employee_sign_in_attempts set failed = failed + 1, locked_until = now() + pause where user_id = employee;
  return jsonb_build_object('user_id', employee, 'password', public.employee_password(employee, p_pin),
    'pause_minutes', extract(epoch from pause) / 60);
end;
$$;

create function public.clear_employee_sign_in(p_user_id uuid)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.employee_sign_in_attempts where user_id = p_user_id
$$;

revoke all on function public.employee_password(uuid,text) from public, anon, authenticated;
revoke all on function public.begin_employee_sign_in(text,text) from public, anon, authenticated;
revoke all on function public.clear_employee_sign_in(uuid) from public, anon, authenticated;
grant execute on function public.employee_password(uuid,text) to service_role;
grant execute on function public.begin_employee_sign_in(text,text) to service_role;
grant execute on function public.clear_employee_sign_in(uuid) to service_role;

commit;
