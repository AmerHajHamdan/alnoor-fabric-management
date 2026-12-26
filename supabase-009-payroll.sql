-- 009: payroll. Run once, after supabase-008-reports.sql.
-- An employee's account runs from month to month: salary and bonuses add to it; deductions, advances and salary
-- payments take from it. What is left, or was taken beyond the salary, carries into the next month by itself.
begin;

-- Append-only: a new salary counts from its month on, and earlier months keep the salary they had. Zero stops it.
create table public.employee_salaries (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.employee_profiles(user_id),
  shop_id uuid not null references public.shops(id),
  from_month date not null check (extract(day from from_month) = 1),
  monthly_lyd numeric(12,2) not null check (monthly_lyd >= 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  request_id uuid not null unique
);
create index employee_salaries_user_idx on public.employee_salaries(user_id, from_month desc, id desc);

create table public.payroll_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.employee_profiles(user_id),
  shop_id uuid not null references public.shops(id),
  month date not null check (extract(day from month) = 1),
  kind text not null check (kind in ('bonus','deduction','advance','salary')),
  amount_lyd numeric(12,2) not null check (amount_lyd > 0),
  cash_lyd numeric(12,2) not null default 0 check (cash_lyd >= 0),
  bank_lyd numeric(12,2) not null default 0 check (bank_lyd >= 0),
  details text,
  entry_date date not null default public.business_today(),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  request_id uuid not null unique,
  check (case when kind in ('advance','salary') then amount_lyd = cash_lyd + bank_lyd else cash_lyd = 0 and bank_lyd = 0 and details is not null end)
);
create index payroll_entries_user_idx on public.payroll_entries(user_id, month);

-- No direct access at all; the functions below are the only way in.
alter table public.employee_salaries enable row level security;
alter table public.payroll_entries enable row level security;
revoke all on public.employee_salaries, public.payroll_entries from public, anon, authenticated;

alter table public.treasury_entries drop constraint treasury_entries_kind_check;
alter table public.treasury_entries add constraint treasury_entries_kind_check
  check (kind in ('session_close','deposit','withdrawal','move','supplier_payment','supplier_payment_cancelled','payroll_payment','payroll_payment_cancelled'));

-- Internal: the salary row in force for a month.
create or replace function public.salary_in_month(p_user_id uuid, p_month date)
returns public.employee_salaries language sql stable security definer set search_path = public, pg_temp as $$
  select * from public.employee_salaries where user_id = p_user_id and from_month <= p_month order by from_month desc, id desc limit 1
$$;

-- Internal: what the employee was owed when the month began; negative when they had taken more than they earned.
create or replace function public.payroll_opening(p_user_id uuid, p_month date)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select sum((public.salary_in_month(p_user_id, g::date)).monthly_lyd)
      from generate_series((select min(from_month) from public.employee_salaries where user_id = p_user_id)::timestamp, p_month::timestamp - interval '1 month', interval '1 month') g), 0)
    + coalesce((select sum(case when kind = 'bonus' then amount_lyd else -amount_lyd end) from public.payroll_entries where user_id = p_user_id and month < p_month and cancelled_at is null), 0)
$$;

-- Internal: checks shared by every entry; returns the shop that pays the employee that month.
create or replace function public.payroll_shop(p_user_id uuid, p_month date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.employee_salaries%rowtype; this_month date := date_trunc('month', public.business_today())::date;
begin
  perform pg_advisory_xact_lock(hashtextextended('payroll:' || p_user_id, 0));
  s := public.salary_in_month(p_user_id, p_month);
  if s.id is null then
    if exists (select 1 from public.employee_salaries x where x.user_id = p_user_id and public.user_has_shop_permission(x.shop_id, 'payroll.edit')) then raise exception 'salary not set'; end if;
    raise exception 'permission required' using errcode = '42501';
  end if;
  if not public.user_has_shop_permission(s.shop_id, 'payroll.edit') then raise exception 'permission required' using errcode = '42501'; end if;
  if extract(day from p_month) <> 1 or p_month > this_month or p_month < this_month - interval '12 months' then raise exception 'invalid payroll month'; end if;
  return s.shop_id;
end;
$$;

create or replace function public.set_employee_salary(p_user_id uuid, p_shop_id uuid, p_from_month date, p_monthly numeric, p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare this_month date := date_trunc('month', public.business_today())::date;
begin
  if p_user_id is null or not public.user_has_shop_permission(p_shop_id, 'payroll.edit') then raise exception 'permission required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payroll:' || p_user_id, 0));
  if exists (select 1 from public.employee_salaries where user_id = p_user_id and not public.user_has_shop_permission(shop_id, 'payroll.edit'))
    or not exists (select 1 from public.employee_profiles e join public.shops s on s.company_id = e.company_id where e.user_id = p_user_id and s.id = p_shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid salary'; end if;
  if exists (select 1 from public.employee_salaries where request_id = p_request_id and user_id = p_user_id) then return; end if;
  if p_monthly is null or p_monthly < 0 or p_monthly > 999999 or p_monthly <> round(p_monthly, 2) then raise exception 'invalid salary'; end if;
  if p_from_month is null or extract(day from p_from_month) <> 1 or p_from_month < this_month - interval '1 month' or p_from_month > this_month + interval '1 month' then raise exception 'invalid payroll month'; end if;
  insert into public.employee_salaries(user_id, shop_id, from_month, monthly_lyd, created_by, request_id) values (p_user_id, p_shop_id, p_from_month, p_monthly, auth.uid(), p_request_id);
end;
$$;

create or replace function public.record_payroll_adjustment(p_user_id uuid, p_month date, p_kind text, p_amount numeric, p_details text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare shop uuid := public.payroll_shop(p_user_id, p_month); new_id uuid; note text := nullif(left(trim(p_details), 500), '');
begin
  if p_request_id is null or p_kind is null or p_kind not in ('bonus','deduction') then raise exception 'invalid payroll entry'; end if;
  select id into new_id from public.payroll_entries where request_id = p_request_id and user_id = p_user_id;
  if found then return new_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  if note is null then raise exception 'payroll details required'; end if;
  insert into public.payroll_entries(user_id, shop_id, month, kind, amount_lyd, details, created_by, request_id) values (p_user_id, shop, p_month, p_kind, p_amount, note, auth.uid(), p_request_id) returning id into new_id;
  return new_id;
end;
$$;

-- An advance and a salary payment differ in name only. Both leave the treasury, so both need its permission too.
create or replace function public.record_payroll_payment(p_user_id uuid, p_month date, p_kind text, p_cash numeric, p_bank numeric, p_details text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare shop uuid := public.payroll_shop(p_user_id, p_month); new_id uuid;
begin
  if not public.user_has_shop_permission(shop, 'treasury.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('advance','salary') then raise exception 'invalid payroll entry'; end if;
  select id into new_id from public.payroll_entries where request_id = p_request_id and user_id = p_user_id;
  if found then return new_id; end if;
  if p_cash is null or p_bank is null or least(p_cash, p_bank) < 0 or p_cash + p_bank <= 0 or p_cash + p_bank > 999999 or p_cash <> round(p_cash, 2) or p_bank <> round(p_bank, 2) then raise exception 'invalid payment'; end if;
  perform public.require_treasury_funds(shop, p_cash, p_bank);
  insert into public.payroll_entries(user_id, shop_id, month, kind, amount_lyd, cash_lyd, bank_lyd, details, created_by, request_id)
    values (p_user_id, shop, p_month, p_kind, p_cash + p_bank, p_cash, p_bank, nullif(left(trim(p_details), 500), ''), auth.uid(), p_request_id) returning id into new_id;
  -- No name here: whoever is allowed to see the treasury is not thereby allowed to see salaries.
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select shop, x.account, -x.amount, 'payroll_payment', new_id, auth.uid() from (values ('cash', p_cash), ('bank', p_bank)) as x(account, amount) where x.amount > 0;
  return new_id;
end;
$$;

create or replace function public.cancel_payroll_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.payroll_entries%rowtype;
begin
  select * into e from public.payroll_entries where id = p_entry_id for update;
  if not found or not public.user_has_shop_permission(e.shop_id, 'payroll.edit') or (e.kind in ('advance','salary') and not public.user_has_shop_permission(e.shop_id, 'treasury.manage')) then
    raise exception 'permission required' using errcode = '42501'; end if;
  if e.cancelled_at is not null then return; end if;
  update public.payroll_entries set cancelled_by = auth.uid(), cancelled_at = now() where id = e.id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select shop_id, account, -amount_lyd, 'payroll_payment_cancelled', e.id, auth.uid() from public.treasury_entries where kind = 'payroll_payment' and reference_id = e.id;
end;
$$;

create or replace function public.payroll_month(p_shop_ids uuid[], p_month date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid;
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null or p_month is null or extract(day from p_month) <> 1
    or p_month > date_trunc('month', public.business_today()) or p_month < date '2020-01-01' then raise exception 'invalid payroll month'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'payroll.view') then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.user_id, 'shop_id', coalesce(s.shop_id, n.shop_id), 'monthly', s.monthly_lyd, 'opening', public.payroll_opening(u.user_id, p_month),
      'next_month', n.from_month, 'next_monthly', n.monthly_lyd,
      'entries', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount_lyd, 'cash', e.cash_lyd, 'bank', e.bank_lyd, 'details', e.details,
          'created_at', e.created_at, 'created_by', e.created_by, 'cancelled', e.cancelled_at is not null) order by e.created_at, e.id), '[]')
        from public.payroll_entries e where e.user_id = u.user_id and e.month = p_month)) order by u.user_id), '[]')
    from (select distinct user_id from public.employee_salaries) u
    left join lateral public.salary_in_month(u.user_id, p_month) s on true
    left join lateral (select x.shop_id, x.from_month, x.monthly_lyd from public.employee_salaries x where x.user_id = u.user_id and x.from_month > p_month order by x.from_month, x.id desc limit 1) n on true
    where coalesce(s.shop_id, n.shop_id) = any(p_shop_ids));
end;
$$;

revoke all on function public.salary_in_month(uuid,date) from public, anon, authenticated;
revoke all on function public.payroll_opening(uuid,date) from public, anon, authenticated;
revoke all on function public.payroll_shop(uuid,date) from public, anon, authenticated;
revoke all on function public.set_employee_salary(uuid,uuid,date,numeric,uuid) from public, anon;
grant execute on function public.set_employee_salary(uuid,uuid,date,numeric,uuid) to authenticated;
revoke all on function public.record_payroll_adjustment(uuid,date,text,numeric,text,uuid) from public, anon;
grant execute on function public.record_payroll_adjustment(uuid,date,text,numeric,text,uuid) to authenticated;
revoke all on function public.record_payroll_payment(uuid,date,text,numeric,numeric,text,uuid) from public, anon;
grant execute on function public.record_payroll_payment(uuid,date,text,numeric,numeric,text,uuid) to authenticated;
revoke all on function public.cancel_payroll_entry(uuid) from public, anon;
grant execute on function public.cancel_payroll_entry(uuid) to authenticated;
revoke all on function public.payroll_month(uuid[],date) from public, anon;
grant execute on function public.payroll_month(uuid[],date) to authenticated;

commit;
