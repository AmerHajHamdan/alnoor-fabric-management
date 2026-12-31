-- 032: the bank's commission on card payments (عمولة البطاقة), borne by the shop. The customer's invoice does not change.
-- Taken once, when the drawer is closed, from the card terminal's total. Bank transfers carry none.
-- Run once, after supabase-031-cut-extra.sql.
begin;

-- In percent, for each shop. A closed drawer keeps the rate and the amount it was closed with.
alter table public.shops add column card_fee_rate numeric(4,2) not null default 1 check (card_fee_rate between 0 and 10);
alter table public.cash_sessions add column card_fee_rate numeric(4,2), add column card_fee_lyd numeric(12,2) not null default 0 check (card_fee_lyd >= 0);

alter table public.treasury_entries drop constraint treasury_entries_kind_check;
alter table public.treasury_entries add constraint treasury_entries_kind_check
  check (kind in ('session_close','deposit','withdrawal','move','supplier_payment','supplier_payment_cancelled','payroll_payment','payroll_payment_cancelled','shop_expense','shop_expense_cancelled','card_fee'));

-- Same as 017, except: the card total enters the bank side whole, and its commission leaves on a line of its own.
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
  t := public.cash_session_totals(cs.id);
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

-- Same as 031, plus card_fee_rate inside p_supply. An older page does not send it: it stays as it is.
create or replace function public.save_shop(p_id uuid, p_name text, p_city text, p_warehouse_id uuid, p_prefix text, p_active boolean, p_supply jsonb default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; old public.shops%rowtype; saved uuid; prefix text := upper(trim(p_prefix)); supplier uuid; own_only boolean; extra numeric; fee_rate numeric;
begin
  if p_id is null then select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  else select * into old from public.shops where id = p_id for update; company := old.company_id; end if;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if nullif(trim(p_name), '') is null or char_length(p_name) > 80 or nullif(trim(p_city), '') is null or char_length(p_city) > 80 or p_active is null
    or prefix is null or prefix !~ '^[A-Z][A-Z0-9]{1,5}$' then raise exception 'invalid shop'; end if;
  if exists (select 1 from public.shops where company_id = company and invoice_prefix = prefix and id is distinct from p_id) then raise exception 'prefix in use'; end if;
  if not exists (select 1 from public.warehouses where id = p_warehouse_id and company_id = company and (active or id = old.warehouse_id)) then raise exception 'invalid shop'; end if;
  -- An older page does not send p_supply: the settings stay as they are.
  if p_supply is null then supplier := old.supplied_by_shop_id; own_only := coalesce(old.own_stock_only, false);
  else supplier := (p_supply ->> 'supplied_by')::uuid; own_only := coalesce((p_supply ->> 'own_stock_only')::boolean, false); end if;
  extra := coalesce((p_supply ->> 'cut_extra')::numeric, old.cut_extra, 0.1);
  if extra < 0 or extra > 1 or extra <> round(extra, 1) then raise exception 'invalid cut extra'; end if;
  fee_rate := coalesce((p_supply ->> 'card_fee_rate')::numeric, old.card_fee_rate, 1);
  if fee_rate < 0 or fee_rate > 10 or fee_rate <> round(fee_rate, 2) then raise exception 'invalid card fee'; end if;
  if supplier is not null and (supplier = p_id or not exists (select 1 from public.shops where id = supplier and company_id = company and warehouse_id <> p_warehouse_id)) then raise exception 'invalid supplier shop'; end if;
  if exists (select 1 from public.shops where supplied_by_shop_id = p_id and warehouse_id = p_warehouse_id) then raise exception 'invalid supplier shop'; end if;
  if p_id is null then
    insert into public.shops(company_id, warehouse_id, name, city, invoice_prefix, active, supplied_by_shop_id, own_stock_only, cut_extra, card_fee_rate) values (company, p_warehouse_id, trim(p_name), trim(p_city), prefix, p_active, supplier, own_only, extra, fee_rate) returning id into saved;
    return saved;
  end if;
  if old.active and not p_active and exists (select 1 from public.cash_sessions where shop_id = p_id and state = 'open') then raise exception 'shop drawer open'; end if;
  if (old.warehouse_id <> p_warehouse_id or (old.active and not p_active))
    and exists (select 1 from public.stock_transfers where state = 'in_transit' and p_id in (source_shop_id, destination_shop_id)) then raise exception 'shop has transfers'; end if;
  update public.shops set name = trim(p_name), city = trim(p_city), warehouse_id = p_warehouse_id, invoice_prefix = prefix, active = p_active,
    supplied_by_shop_id = supplier, own_stock_only = own_only, cut_extra = extra, card_fee_rate = fee_rate where id = p_id;
  return p_id;
end;
$$;

-- Card totals and their commission for each shop, by the day the drawer was closed.
create function public.card_fee_report(p_shop_ids uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid;
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null
    or p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > date '2100-01-01' then raise exception 'invalid report'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'reports.view') then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  return (select coalesce(jsonb_agg(to_jsonb(t) order by t.fee desc, t.shop_id), '[]') from (
    select shop_id, sum(counted_card_lyd) as card, sum(card_fee_lyd) as fee from public.cash_sessions
    where shop_id = any(p_shop_ids) and state = 'closed' and card_fee_lyd > 0 and (closed_at at time zone 'Africa/Tripoli')::date between p_from and p_to group by shop_id) t);
end;
$$;
revoke all on function public.card_fee_report(uuid[],date,date) from public, anon;
grant execute on function public.card_fee_report(uuid[],date,date) to authenticated;

commit;
