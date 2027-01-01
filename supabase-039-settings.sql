-- 039: settings that management changes from the app: the largest discount for each role, leaving the app by itself,
-- and hiding the expected drawer amounts from the cashier until closing. Run once, after supabase-038-supplier-accounts.sql.
-- Nothing changes until management fills them in.
begin;

create table public.company_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  -- In percent of the goods at their list price. Empty: no limit. Management has none.
  cashier_max_discount numeric(5,2) check (cashier_max_discount between 0 and 100),
  manager_max_discount numeric(5,2) check (manager_max_discount between 0 and 100),
  -- 0: nobody is signed out by the clock.
  auto_sign_out_minutes integer not null default 0 check (auto_sign_out_minutes between 0 and 240),
  auto_sign_out_management boolean not null default false,
  hide_expected_cash boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.company_settings enable row level security;
revoke all on public.company_settings from public, anon, authenticated;
grant select on public.company_settings to authenticated;
create policy company_settings_read on public.company_settings for select to authenticated using (public.user_works_for_company(company_id));
insert into public.company_settings(company_id) select id from public.companies;
create trigger company_settings_audit after insert or update on public.company_settings for each row execute function public.audit_record_change('company_id');

create or replace function public.save_company_settings(p_company_id uuid, p_cashier_max_discount numeric, p_manager_max_discount numeric, p_auto_sign_out_minutes integer, p_auto_sign_out_management boolean, p_hide_expected_cash boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_company_id is null or not public.user_is_company_executive(p_company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_cashier_max_discount not between 0 and 100 or p_manager_max_discount not between 0 and 100
    or p_cashier_max_discount <> round(p_cashier_max_discount, 2) or p_manager_max_discount <> round(p_manager_max_discount, 2)
    or p_auto_sign_out_minutes is null or p_auto_sign_out_minutes not between 0 and 240
    or p_auto_sign_out_management is null or p_hide_expected_cash is null then raise exception 'invalid settings'; end if;
  insert into public.company_settings as s (company_id, cashier_max_discount, manager_max_discount, auto_sign_out_minutes, auto_sign_out_management, hide_expected_cash, updated_by)
    values (p_company_id, p_cashier_max_discount, p_manager_max_discount, p_auto_sign_out_minutes, p_auto_sign_out_management, p_hide_expected_cash, auth.uid())
  on conflict (company_id) do update set cashier_max_discount = excluded.cashier_max_discount, manager_max_discount = excluded.manager_max_discount,
    auto_sign_out_minutes = excluded.auto_sign_out_minutes, auto_sign_out_management = excluded.auto_sign_out_management,
    hide_expected_cash = excluded.hide_expected_cash, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- The largest discount this person may give in this shop, in percent; null means no limit.
create or replace function public.user_discount_limit(p_shop_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when public.user_is_company_executive(s.company_id) or sm.role = 'executive' then null
    when sm.role = 'cashier' then cs.cashier_max_discount else cs.manager_max_discount end
  from public.shops s
  left join public.company_settings cs on cs.company_id = s.company_id
  left join public.shop_memberships sm on sm.shop_id = s.id and sm.user_id = auth.uid() and sm.active
  where s.id = p_shop_id
$$;

-- One rule for every way to take money off an invoice: a discount on the whole, a lower price for one item, and a
-- discount given while collecting. Looked at when the sale is recorded and whenever its discount grows.
create or replace function public.check_discount_limit()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare most numeric; full_price numeric; taken_off numeric;
begin
  if auth.uid() is null or new.state <> 'posted' or (old.state = 'posted' and new.discount_lyd <= old.discount_lyd) then return new; end if;
  most := public.user_discount_limit(new.shop_id);
  if most is null then return new; end if;
  select coalesce(sum(greatest(round(quantity * coalesce(list_price_lyd, unit_price_lyd), 2), line_total_lyd)), new.subtotal_lyd),
    coalesce(sum(greatest(round(quantity * coalesce(list_price_lyd, unit_price_lyd), 2) - line_total_lyd, 0)), 0) + new.discount_lyd
    into full_price, taken_off from public.invoice_lines where invoice_id = new.id;
  if taken_off > round(full_price * most / 100, 2) then raise exception 'discount above limit'; end if;
  return new;
end;
$$;
create trigger invoices_discount_limit before update of discount_lyd, state on public.invoices for each row execute function public.check_discount_limit();

-- The sums themselves are for the server only. What a screen asks for goes through the function after it.
alter function public.cash_session_totals(uuid) rename to cash_session_sums;
revoke all on function public.cash_session_sums(uuid) from public, anon, authenticated;
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype;
begin
  select * into cs from public.cash_sessions where id = p_session_id;
  if not found or not public.user_has_shop_access(cs.shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if cs.state = 'open' and exists (
    select 1 from public.shops s join public.company_settings st on st.company_id = s.company_id and st.hide_expected_cash
      join public.shop_memberships sm on sm.shop_id = s.id and sm.user_id = auth.uid() and sm.active and sm.role = 'cashier'
    where s.id = cs.shop_id and not public.user_is_company_executive(s.company_id)) then return '{"hidden": true}'::jsonb; end if;
  return public.cash_session_sums(cs.id);
end;
$$;

-- Same as 032, reading the sums directly: the difference is shown once the drawer is closed.
create or replace function public.close_cash_session(target_session_id uuid, p_counted_cash_lyd numeric, p_counted_card_lyd numeric, p_left_cash_lyd numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; t jsonb; to_cash numeric; to_bank numeric; rate numeric; fee numeric;
begin
  select * into cs from public.cash_sessions where id = target_session_id for update;
  if not found or not public.user_has_shop_permission(cs.shop_id, 'cash.close') then raise exception 'permission required' using errcode = '42501'; end if;
  if cs.state <> 'open' then raise exception 'no open session'; end if;
  if p_counted_cash_lyd is null or p_counted_card_lyd is null or p_left_cash_lyd is null
    or least(p_counted_cash_lyd, p_counted_card_lyd, p_left_cash_lyd) < 0 or greatest(p_counted_cash_lyd, p_counted_card_lyd, p_left_cash_lyd) > 9999999
    or p_counted_cash_lyd <> round(p_counted_cash_lyd, 2) or p_counted_card_lyd <> round(p_counted_card_lyd, 2) or p_left_cash_lyd <> round(p_left_cash_lyd, 2) then raise exception 'invalid amount'; end if;
  if p_left_cash_lyd > p_counted_cash_lyd then raise exception 'left cash too large'; end if;
  t := public.cash_session_sums(cs.id);
  select card_fee_rate into rate from public.shops where id = cs.shop_id;
  fee := round(p_counted_card_lyd * rate / 100, 2);
  update public.cash_sessions set state = 'closed', closed_by = auth.uid(), closed_at = now(), left_cash_lyd = p_left_cash_lyd,
    counted_cash_lyd = p_counted_cash_lyd, counted_card_lyd = p_counted_card_lyd, counted_cash_usd = 0, counted_card_usd = 0,
    difference_lyd = p_counted_cash_lyd - (t->>'expected_cash_lyd')::numeric, card_difference_lyd = p_counted_card_lyd - (t->>'expected_card_lyd')::numeric,
    cash_difference_usd = 0, card_difference_usd = 0, card_fee_rate = rate, card_fee_lyd = fee
    where id = cs.id returning * into cs;
  to_cash := p_counted_cash_lyd - p_left_cash_lyd;
  to_bank := p_counted_card_lyd + (t->>'bank_in')::numeric - (t->>'bank_expenses')::numeric - (t->>'bank_refunds')::numeric
    + (t->>'bank_deposits')::numeric - (t->>'bank_deposits_out')::numeric;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select cs.shop_id, x.account, x.amount, x.kind, cs.id, auth.uid() from (values ('cash', to_cash, 'session_close'), ('bank', to_bank, 'session_close'), ('bank', -fee, 'card_fee')) as x(account, amount, kind) where x.amount <> 0;
  return t || jsonb_build_object('cash_difference_lyd', cs.difference_lyd, 'card_difference_lyd', cs.card_difference_lyd, 'to_treasury_cash', to_cash, 'to_treasury_bank', to_bank - fee, 'card_fee', fee);
end;
$$;

revoke all on function public.save_company_settings(uuid,numeric,numeric,integer,boolean,boolean) from public, anon;
revoke all on function public.user_discount_limit(uuid) from public, anon;
revoke all on function public.check_discount_limit() from public, anon, authenticated;
revoke all on function public.cash_session_totals(uuid) from public, anon;
grant execute on function public.save_company_settings(uuid,numeric,numeric,integer,boolean,boolean), public.user_discount_limit(uuid), public.cash_session_totals(uuid) to authenticated;
commit;
