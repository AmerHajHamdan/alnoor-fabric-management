-- 025: expenses of the shop in sections, paid from its treasury, and what its manager may do.
-- Run once, after supabase-024-item-categories.sql.
-- Small daily expenses stay in the cash drawer. Logistics, rent and services are paid from the shop treasury.
-- Salaries are paid from the payroll screen and only counted here.
begin;

-- Same as 012, plus treasury.view. The shop manager sees the treasury, pays expenses and salaries out of it;
-- putting money in, taking it out and paying suppliers still need treasury.manage, which also lets one see it.
create or replace function public.user_has_shop_permission(target_shop_id uuid, permission_code text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shop_memberships sm
    where sm.shop_id = target_shop_id and sm.user_id = auth.uid() and sm.active
      and permission_code <> 'users.manage'
      and not public.user_is_deactivated_employee()
      and case
        when sm.permission_overrides ->> permission_code = 'true' then true
        when sm.permission_overrides ->> permission_code = 'false' then false
        when permission_code = 'treasury.view' and sm.permission_overrides ->> 'treasury.manage' = 'true' then true
        when sm.role = 'executive' then true
        when sm.role = 'shop_manager' then permission_code not in ('treasury.manage','profit.view')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.view','treasury.manage','profit.view')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create','return.request')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','treasury.view','treasury.manage','profit.view','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- Internal: management of the company that owns this shop.
create or replace function public.user_is_shop_executive(p_shop_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.shops s where s.id = p_shop_id and public.user_is_company_executive(s.company_id))
$$;
revoke all on function public.user_is_shop_executive(uuid) from public, anon, authenticated;

alter policy treasury_entries_read on public.treasury_entries using (public.user_has_shop_permission(shop_id, 'treasury.view'));
create or replace function public.treasury_balance(p_shop_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if not public.user_has_shop_permission(p_shop_id, 'treasury.view') then raise exception 'permission required' using errcode = '42501'; end if;
  select coalesce(sum(amount_lyd) filter (where account = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where account = 'bank'), 0) as bank
    into r from public.treasury_entries where shop_id = p_shop_id;
  return jsonb_build_object('cash', r.cash, 'bank', r.bank);
end;
$$;

create table public.shop_expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  section text not null check (section in ('logistics','rent','services')),
  details text not null check (char_length(details) between 1 and 300),
  cash_lyd numeric(12,2) not null check (cash_lyd >= 0),
  bank_lyd numeric(12,2) not null check (bank_lyd >= 0),
  amount_lyd numeric(12,2) not null generated always as (cash_lyd + bank_lyd) stored check (amount_lyd > 0),
  -- Rent only: the first month it pays for, and how many.
  rent_from date check (extract(day from rent_from) = 1),
  rent_months integer check (rent_months between 1 and 24),
  entry_date date not null default public.business_today(),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  request_id uuid not null unique,
  check ((section = 'rent') = (rent_from is not null) and (rent_from is null) = (rent_months is null))
);
create index shop_expenses_shop_idx on public.shop_expenses(shop_id, entry_date desc);
alter table public.shop_expenses enable row level security;
create policy shop_expenses_read on public.shop_expenses for select to authenticated using (public.user_has_shop_permission(shop_id, 'treasury.view'));
revoke all on public.shop_expenses from public, anon, authenticated;
grant select on public.shop_expenses to authenticated;

alter table public.treasury_entries drop constraint treasury_entries_kind_check;
alter table public.treasury_entries add constraint treasury_entries_kind_check
  check (kind in ('session_close','deposit','withdrawal','move','supplier_payment','supplier_payment_cancelled','payroll_payment','payroll_payment_cancelled','shop_expense','shop_expense_cancelled'));

create or replace function public.record_shop_expense(p_shop_id uuid, p_section text, p_details text, p_cash numeric, p_bank numeric, p_rent_from date, p_rent_months integer, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare new_id uuid; note text := nullif(trim(p_details), ''); this_month date := date_trunc('month', public.business_today())::date;
begin
  if not public.user_has_shop_permission(p_shop_id, 'expense.manage') or not public.user_has_shop_permission(p_shop_id, 'treasury.view') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null or p_section is null or p_section not in ('logistics','rent','services') then raise exception 'invalid expense'; end if;
  if note is null or char_length(note) > 300 then raise exception 'expense details required'; end if;
  if p_cash is null or p_bank is null or least(p_cash, p_bank) < 0 or p_cash + p_bank <= 0 or p_cash + p_bank > 9999999 or p_cash <> round(p_cash, 2) or p_bank <> round(p_bank, 2) then raise exception 'invalid payment'; end if;
  if p_section = 'rent' and (p_rent_from is null or extract(day from p_rent_from) <> 1 or p_rent_from not between this_month - interval '12 months' and this_month + interval '12 months'
    or p_rent_months is null or p_rent_months not between 1 and 24) then raise exception 'invalid rent month'; end if;
  perform public.require_treasury_funds(p_shop_id, 0, 0);
  -- After the lock, so that the same request sent twice is one expense.
  select id into new_id from public.shop_expenses where request_id = p_request_id and shop_id = p_shop_id;
  if found then return new_id; end if;
  perform public.require_treasury_funds(p_shop_id, p_cash, p_bank);
  insert into public.shop_expenses(shop_id, section, details, cash_lyd, bank_lyd, rent_from, rent_months, created_by, request_id)
    values (p_shop_id, p_section, note, p_cash, p_bank, case when p_section = 'rent' then p_rent_from end, case when p_section = 'rent' then p_rent_months end, auth.uid(), p_request_id) returning id into new_id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select p_shop_id, x.account, -x.amount, 'shop_expense', new_id, note, auth.uid() from (values ('cash', p_cash), ('bank', p_bank)) as x(account, amount) where x.amount > 0;
  return new_id;
end;
$$;

create or replace function public.cancel_shop_expense(p_expense_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.shop_expenses%rowtype;
begin
  select * into e from public.shop_expenses where id = p_expense_id for update;
  if not found or not public.user_has_shop_permission(e.shop_id, 'expense.manage') or not public.user_has_shop_permission(e.shop_id, 'treasury.view') then raise exception 'permission required' using errcode = '42501'; end if;
  if e.cancelled_at is not null then return; end if;
  update public.shop_expenses set cancelled_by = auth.uid(), cancelled_at = now() where id = e.id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select shop_id, account, -amount_lyd, 'shop_expense_cancelled', e.id, e.details, auth.uid() from public.treasury_entries where kind = 'shop_expense' and reference_id = e.id;
end;
$$;

-- What each shop spent, by the day it was paid. Salaries are null for whoever may not see them.
create or replace function public.expense_report(p_shop_ids uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid;
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null
    or p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > date '2100-01-01' then raise exception 'invalid report'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'reports.view') and not public.user_has_shop_permission(shop, 'treasury.view') then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  return (select jsonb_agg(jsonb_build_object('shop_id', s.id,
      'daily', (select coalesce(sum(amount_lyd), 0) from public.expenses where shop_id = s.id and expense_date between p_from and p_to),
      'logistics', x.logistics, 'rent', x.rent, 'services', x.services,
      'salaries', case when public.user_has_shop_permission(s.id, 'payroll.view') then
        (select coalesce(sum(amount_lyd), 0) from public.payroll_entries where shop_id = s.id and kind in ('advance','salary') and cancelled_at is null and entry_date between p_from and p_to) end))
    from public.shops s cross join lateral (select coalesce(sum(amount_lyd) filter (where section = 'logistics'), 0) as logistics, coalesce(sum(amount_lyd) filter (where section = 'rent'), 0) as rent,
      coalesce(sum(amount_lyd) filter (where section = 'services'), 0) as services from public.shop_expenses where shop_id = s.id and cancelled_at is null and entry_date between p_from and p_to) x
    where s.id = any(p_shop_ids));
end;
$$;

revoke all on function public.record_shop_expense(uuid,text,text,numeric,numeric,date,integer,uuid) from public, anon;
grant execute on function public.record_shop_expense(uuid,text,text,numeric,numeric,date,integer,uuid) to authenticated;
revoke all on function public.cancel_shop_expense(uuid) from public, anon;
grant execute on function public.cancel_shop_expense(uuid) to authenticated;
revoke all on function public.expense_report(uuid[],date,date) from public, anon;
grant execute on function public.expense_report(uuid[],date,date) to authenticated;

-- Same as 004, but from the drawer only cash can go out.
create or replace function public.record_expense(p_shop_id uuid, p_category_id uuid, p_details text, p_amount numeric, p_method text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare session uuid; new_id uuid;
begin
  if not public.user_has_shop_permission(p_shop_id, 'expense.create') then raise exception 'permission required' using errcode = '42501'; end if;
  session := public.require_open_session(p_shop_id);
  if p_request_id is null or nullif(trim(p_details), '') is null then raise exception 'expense details required'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 9999999 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if p_method <> 'cash' then raise exception 'drawer expense is cash'; end if;
  if p_category_id is not null and not exists (select 1 from public.expense_categories where id = p_category_id and shop_id = p_shop_id and active) then raise exception 'invalid category'; end if;
  insert into public.expenses(shop_id, cash_session_id, category_id, created_by, details, amount_lyd, method, request_id)
    values (p_shop_id, session, p_category_id, auth.uid(), trim(p_details), p_amount, p_method, p_request_id)
    on conflict (request_id) do nothing returning id into new_id;
  if new_id is null then select id into new_id from public.expenses where request_id = p_request_id and shop_id = p_shop_id; end if;
  return new_id;
end;
$$;

-- Same as 009, with treasury.view in place of treasury.manage, and nobody but management changes their own salary, additions or deductions.
create or replace function public.set_employee_salary(p_user_id uuid, p_shop_id uuid, p_from_month date, p_monthly numeric, p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare this_month date := date_trunc('month', public.business_today())::date;
begin
  if p_user_id is null or not public.user_has_shop_permission(p_shop_id, 'payroll.edit') then raise exception 'permission required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payroll:' || p_user_id, 0));
  if exists (select 1 from public.employee_salaries where user_id = p_user_id and not public.user_has_shop_permission(shop_id, 'payroll.edit'))
    or not exists (select 1 from public.employee_profiles e join public.shops s on s.company_id = e.company_id where e.user_id = p_user_id and s.id = p_shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if not public.user_is_shop_executive(p_shop_id) and not exists (select 1 from public.shop_memberships m where m.user_id = p_user_id and public.user_has_shop_permission(m.shop_id, 'payroll.edit')) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_user_id = auth.uid() and not public.user_is_shop_executive(p_shop_id) then raise exception 'own salary' using errcode = 'P0001'; end if;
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
  if p_user_id = auth.uid() and not public.user_is_shop_executive(shop) then raise exception 'own salary' using errcode = 'P0001'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('bonus','deduction') then raise exception 'invalid payroll entry'; end if;
  select id into new_id from public.payroll_entries where request_id = p_request_id and user_id = p_user_id;
  if found then return new_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  if note is null then raise exception 'payroll details required'; end if;
  insert into public.payroll_entries(user_id, shop_id, month, kind, amount_lyd, details, created_by, request_id) values (p_user_id, shop, p_month, p_kind, p_amount, note, auth.uid(), p_request_id) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.record_payroll_payment(p_user_id uuid, p_month date, p_kind text, p_cash numeric, p_bank numeric, p_details text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare shop uuid := public.payroll_shop(p_user_id, p_month); new_id uuid;
begin
  if not public.user_has_shop_permission(shop, 'treasury.view') then raise exception 'permission required' using errcode = '42501'; end if;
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
  if not found or not public.user_has_shop_permission(e.shop_id, 'payroll.edit') or (e.kind in ('advance','salary') and not public.user_has_shop_permission(e.shop_id, 'treasury.view')) then
    raise exception 'permission required' using errcode = '42501'; end if;
  if e.cancelled_at is not null then return; end if;
  if e.kind in ('bonus','deduction') and e.user_id = auth.uid() and not public.user_is_shop_executive(e.shop_id) then raise exception 'own salary'; end if;
  update public.payroll_entries set cancelled_by = auth.uid(), cancelled_at = now() where id = e.id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select shop_id, account, -amount_lyd, 'payroll_payment_cancelled', e.id, auth.uid() from public.treasury_entries where kind = 'payroll_payment' and reference_id = e.id;
end;
$$;

commit;
