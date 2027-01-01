-- 038: one running account for each supplier, for all shops together. Run once, after supabase-037-faster-lists.sql.
-- A bill adds to what we owe; a payment, a return or a discount takes from it, whatever the bill. Paying more than is
-- owed leaves money with the supplier. Dinars and dollars are two balances that never mix. Mistakes are cancelled, not deleted.
begin;

create table public.supplier_entries (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id),
  -- The shop that received the goods, or whose treasury paid. What was owed before this system belongs to no shop.
  shop_id uuid references public.shops(id),
  kind text not null check (kind in ('opening','bill','payment','return','discount')),
  currency text not null check (currency in ('LYD','USD')),
  -- What it changes in the balance: above zero we owe more, below zero less.
  amount numeric(14,2) not null check (amount <> 0),
  cash_lyd numeric(14,2) not null default 0 check (cash_lyd >= 0),
  bank_lyd numeric(14,2) not null default 0 check (bank_lyd >= 0),
  document_number text check (char_length(document_number) between 1 and 100),
  notes text check (char_length(notes) between 1 and 500),
  entry_date date not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  request_id uuid unique,
  check ((kind = 'opening') = (shop_id is null)),
  check (case kind when 'opening' then true when 'bill' then amount > 0 else amount < 0 end),
  check (case when kind = 'payment' then cash_lyd + bank_lyd > 0 and (currency = 'USD' or amount = -(cash_lyd + bank_lyd)) else cash_lyd = 0 and bank_lyd = 0 end)
);
create index supplier_entries_supplier_idx on public.supplier_entries(supplier_id, entry_date);
create index supplier_entries_shop_idx on public.supplier_entries(shop_id);
create unique index supplier_entries_one_opening on public.supplier_entries(supplier_id, currency) where kind = 'opening' and cancelled_at is null;

-- Everything entered so far moves over with its own ids, so the treasury still points at the same payments.
insert into public.supplier_entries(id, supplier_id, shop_id, kind, currency, amount, document_number, notes, entry_date, created_by, created_at, cancelled_by, cancelled_at, request_id)
  select id, supplier_id, shop_id, 'bill', case when total_usd > 0 then 'USD' else 'LYD' end, total_lyd + total_usd, nullif(left(trim(bill_number), 100), ''), nullif(left(trim(notes), 500), ''), bill_date, created_by, created_at, cancelled_by, cancelled_at, request_id
  from public.supplier_bills where total_lyd + total_usd > 0;
insert into public.supplier_entries(id, supplier_id, shop_id, kind, currency, amount, cash_lyd, bank_lyd, entry_date, created_by, created_at, cancelled_by, cancelled_at, request_id)
  select p.id, b.supplier_id, p.shop_id, 'payment', case when b.total_usd > 0 then 'USD' else 'LYD' end, -case when b.total_usd > 0 then p.amount_usd else p.amount_lyd end, p.cash_lyd, p.bank_lyd, p.paid_at, p.paid_by, p.created_at, p.cancelled_by, p.cancelled_at, p.request_id
  from public.supplier_bill_payments p join public.supplier_bills b on b.id = p.supplier_bill_id;
do $$ begin
  if (select count(*) from public.supplier_entries) <> (select count(*) from public.supplier_bills) + (select count(*) from public.supplier_bill_payments) then raise exception 'supplier records did not all move'; end if;
end $$;

-- As in 017, without the payments that suppliers once took from the drawer; the treasury has paid them since 007.
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; r record; e record; b record; d record; settled_in numeric; settled_out numeric;
begin
  select * into cs from public.cash_sessions where id = p_session_id;
  if not found or not public.user_has_shop_access(cs.shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  select coalesce(sum(amount_lyd) filter (where method = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card'), 0) as card,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer'), 0) as bank into r from public.customer_payments where cash_session_id = cs.id;
  select coalesce(sum(amount_lyd) filter (where method = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card'), 0) as card,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer'), 0) as bank into e from public.expenses where cash_session_id = cs.id;
  select coalesce(sum(refund_lyd) filter (where refund_method = 'cash'), 0) as cash, coalesce(sum(refund_lyd) filter (where refund_method = 'card'), 0) as card,
    coalesce(sum(refund_lyd) filter (where refund_method = 'bank_transfer'), 0) as bank into b from public.return_requests where cash_session_id = cs.id and state = 'completed';
  select coalesce(sum(amount_lyd) filter (where method = 'cash' and kind = 'deposit'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card' and kind = 'deposit'), 0) as card,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer' and kind = 'deposit'), 0) as bank,
    coalesce(sum(amount_lyd) filter (where method = 'cash' and kind = 'withdrawal'), 0) as cash_out, coalesce(sum(amount_lyd) filter (where method = 'card' and kind = 'withdrawal'), 0) as card_out,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer' and kind = 'withdrawal'), 0) as bank_out into d from public.customer_deposits where cash_session_id = cs.id;
  -- The shop that sent the goods receives the cash; the shop that received them pays it.
  select coalesce(sum(amount_lyd), 0) into settled_in from public.intershop_cash_settlements where source_cash_session_id = cs.id;
  select coalesce(sum(amount_lyd), 0) into settled_out from public.intershop_cash_settlements where destination_cash_session_id = cs.id;
  return jsonb_build_object('opening_cash', cs.opening_cash_lyd, 'cash_in', r.cash, 'card_in', r.card, 'bank_in', r.bank,
    'cash_expenses', e.cash, 'card_expenses', e.card, 'bank_expenses', e.bank,
    'cash_refunds', b.cash, 'card_refunds', b.card, 'bank_refunds', b.bank,
    'cash_deposits', d.cash, 'card_deposits', d.card, 'bank_deposits', d.bank,
    'cash_deposits_out', d.cash_out, 'card_deposits_out', d.card_out, 'bank_deposits_out', d.bank_out,
    'transfers_in', settled_in, 'transfers_out', settled_out,
    'expected_cash_lyd', cs.opening_cash_lyd + r.cash + d.cash - d.cash_out + settled_in - b.cash - e.cash - settled_out,
    'expected_card_lyd', cs.opening_card_lyd + r.card + d.card - d.card_out - b.card - e.card,
    'expected_cash_usd', cs.opening_cash_usd, 'expected_card_usd', cs.opening_card_usd);
end;
$$;

drop function public.record_supplier_bill(uuid,text,date,text,numeric,text,uuid);
drop function public.cancel_supplier_bill(uuid);
drop function public.record_supplier_payment(uuid,numeric,numeric,numeric,uuid);
drop function public.cancel_supplier_payment(uuid);
drop table public.supplier_bill_payments;
drop table public.supplier_bills;

-- ---- The supplier belongs to the company, not to one shop ----
alter table public.suppliers add column company_id uuid references public.companies(id);
update public.suppliers sp set company_id = s.company_id from public.shops s where s.id = sp.shop_id;
alter table public.suppliers alter column company_id set not null;
drop policy suppliers_read on public.suppliers;
drop policy suppliers_manage on public.suppliers;
revoke insert, update on public.suppliers from authenticated;
alter table public.suppliers drop column shop_id;
create index suppliers_company_idx on public.suppliers(company_id, name);

-- Managers add suppliers and bills for their own shops. They see the movements of those shops only; management sees all.
create function public.user_has_company_permission(p_company_id uuid, p_code text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.shops s where s.company_id = p_company_id and public.user_has_shop_permission(s.id, p_code))
$$;
revoke all on function public.user_has_company_permission(uuid,text) from public, anon;
grant execute on function public.user_has_company_permission(uuid,text) to authenticated;
create policy suppliers_read on public.suppliers for select to authenticated
  using (public.user_has_company_permission(company_id, 'supplier.manage') or public.user_has_company_permission(company_id, 'treasury.manage'));
alter table public.supplier_entries enable row level security;
revoke all on public.supplier_entries from public, anon, authenticated;
grant select on public.supplier_entries to authenticated;
create policy supplier_entries_read on public.supplier_entries for select to authenticated
  using (shop_id in (select public.user_shop_ids_with('supplier.manage')) or shop_id in (select public.user_shop_ids_with('treasury.manage'))
    or (shop_id is null and exists (select 1 from public.suppliers sp where sp.id = supplier_entries.supplier_id and public.user_is_company_executive(sp.company_id))));

-- The page chooses the id, so a repeated request adds one supplier.
create function public.save_supplier(p_id uuid, p_company_id uuid, p_name text, p_phone text, p_city text, p_notes text, p_archived boolean)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), '');
begin
  if not public.user_has_company_permission(p_company_id, 'supplier.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_id is null or new_name is null or char_length(new_name) > 120 or greatest(char_length(p_phone), char_length(p_city)) > 100 or char_length(p_notes) > 1000 then raise exception 'invalid supplier'; end if;
  perform pg_advisory_xact_lock(hashtextextended('suppliers:' || p_company_id, 0));
  if exists (select 1 from public.suppliers where company_id = p_company_id and id <> p_id and lower(name) = lower(new_name)) then raise exception 'supplier name used'; end if;
  insert into public.suppliers(id, company_id, name, phone, city, notes, archived_at)
    values (p_id, p_company_id, new_name, nullif(trim(p_phone), ''), nullif(trim(p_city), ''), nullif(trim(p_notes), ''), case when p_archived then now() end)
    on conflict (id) do update set name = excluded.name, phone = excluded.phone, city = excluded.city, notes = excluded.notes,
      archived_at = case when p_archived then coalesce(suppliers.archived_at, now()) end
    where suppliers.company_id = p_company_id;
  if not found then raise exception 'invalid supplier'; end if;
  return p_id;
end;
$$;

-- A bill, a return of goods or a discount (supplier.manage in that shop), or what was owed before this system (management).
-- p_amount is written above zero, except an opening balance below zero: money of ours with the supplier.
create function public.record_supplier_entry(p_supplier_id uuid, p_shop_id uuid, p_kind text, p_currency text, p_amount numeric, p_number text, p_date date, p_notes text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare sp public.suppliers%rowtype; new_id uuid; doc text := nullif(left(trim(p_number), 100), '');
begin
  select * into sp from public.suppliers where id = p_supplier_id for update;
  if not found or p_kind is null or p_kind not in ('opening','bill','return','discount') or p_request_id is null then raise exception 'invalid supplier entry'; end if;
  if (case when p_kind = 'opening' then not public.user_is_company_executive(sp.company_id)
    else not public.user_has_shop_permission(p_shop_id, 'supplier.manage') or not exists (select 1 from public.shops where id = p_shop_id and company_id = sp.company_id) end) then raise exception 'permission required' using errcode = '42501'; end if;
  select id into new_id from public.supplier_entries where request_id = p_request_id and supplier_id = sp.id;
  if found then return new_id; end if;
  if sp.archived_at is not null then raise exception 'supplier is archived'; end if;
  if p_date is null or p_date > public.business_today() or p_date < date '2000-01-01' then raise exception 'invalid supplier date'; end if;
  if p_currency is null or p_currency not in ('LYD','USD') or p_amount is null or p_amount = 0 or (p_amount < 0 and p_kind <> 'opening') or abs(p_amount) > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid supplier amount'; end if;
  if p_kind = 'opening' and exists (select 1 from public.supplier_entries where supplier_id = sp.id and currency = p_currency and kind = 'opening' and cancelled_at is null) then raise exception 'opening balance already set'; end if;
  if p_kind = 'bill' and doc is not null and exists (select 1 from public.supplier_entries where supplier_id = sp.id and kind = 'bill' and cancelled_at is null and lower(document_number) = lower(doc)) then raise exception 'bill number used'; end if;
  insert into public.supplier_entries(supplier_id, shop_id, kind, currency, amount, document_number, notes, entry_date, created_by, request_id)
    values (sp.id, case when p_kind <> 'opening' then p_shop_id end, p_kind, p_currency, case when p_kind in ('return','discount') then -p_amount else p_amount end, doc, nullif(left(trim(p_notes), 500), ''), p_date, auth.uid(), p_request_id)
    returning id into new_id;
  return new_id;
end;
$$;

-- p_cash and p_bank are the dinars taken from each side of the shop's treasury. For a dollar account p_usd says how many
-- dollars they settle; no exchange rate is assumed. The treasury moves today, whatever date the payment carries.
create function public.record_supplier_payment(p_supplier_id uuid, p_shop_id uuid, p_currency text, p_cash numeric, p_bank numeric, p_usd numeric, p_date date, p_notes text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare sp public.suppliers%rowtype; new_id uuid; usd numeric := coalesce(p_usd, 0);
begin
  select * into sp from public.suppliers where id = p_supplier_id for update;
  if not found or not public.user_has_shop_permission(p_shop_id, 'treasury.manage') or not exists (select 1 from public.shops where id = p_shop_id and company_id = sp.company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.supplier_entries where request_id = p_request_id and supplier_id = sp.id;
  if found then return new_id; end if;
  if p_date is null or p_date > public.business_today() or p_date < date '2000-01-01' then raise exception 'invalid supplier date'; end if;
  if p_currency is null or p_currency not in ('LYD','USD') or p_cash is null or p_bank is null or least(p_cash, p_bank) < 0 or p_cash + p_bank <= 0 or p_cash + p_bank > 99999999
    or p_cash <> round(p_cash, 2) or p_bank <> round(p_bank, 2) then raise exception 'invalid payment'; end if;
  if p_currency = 'USD' and (usd <= 0 or usd > 99999999 or usd <> round(usd, 2)) then raise exception 'dollar amount required'; end if;
  if p_currency = 'LYD' and usd <> 0 then raise exception 'invalid payment'; end if;
  perform public.require_treasury_funds(p_shop_id, p_cash, p_bank);
  insert into public.supplier_entries(supplier_id, shop_id, kind, currency, amount, cash_lyd, bank_lyd, notes, entry_date, created_by, request_id)
    values (sp.id, p_shop_id, 'payment', p_currency, -case when p_currency = 'USD' then usd else p_cash + p_bank end, p_cash, p_bank, nullif(left(trim(p_notes), 500), ''), p_date, auth.uid(), p_request_id)
    returning id into new_id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select p_shop_id, x.account, -x.amount, 'supplier_payment', new_id, sp.name, auth.uid() from (values ('cash', p_cash), ('bank', p_bank)) as x(account, amount) where x.amount > 0;
  return new_id;
end;
$$;

-- It stays on the statement, crossed out. The dinars of a payment return to the sides they came from.
create function public.cancel_supplier_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.supplier_entries%rowtype;
begin
  select * into e from public.supplier_entries where id = p_entry_id for update;
  if not found or not (case e.kind when 'payment' then public.user_has_shop_permission(e.shop_id, 'treasury.manage')
    when 'opening' then (select public.user_is_company_executive(company_id) from public.suppliers where id = e.supplier_id) else public.user_has_shop_permission(e.shop_id, 'supplier.manage') end) then raise exception 'permission required' using errcode = '42501'; end if;
  if e.cancelled_at is not null then return; end if;
  update public.supplier_entries set cancelled_by = auth.uid(), cancelled_at = now() where id = e.id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select shop_id, account, -amount_lyd, 'supplier_payment_cancelled', e.id, details, auth.uid() from public.treasury_entries where kind = 'supplier_payment' and reference_id = e.id;
end;
$$;

revoke all on function public.save_supplier(uuid,uuid,text,text,text,text,boolean) from public, anon;
grant execute on function public.save_supplier(uuid,uuid,text,text,text,text,boolean) to authenticated;
revoke all on function public.record_supplier_entry(uuid,uuid,text,text,numeric,text,date,text,uuid) from public, anon;
grant execute on function public.record_supplier_entry(uuid,uuid,text,text,numeric,text,date,text,uuid) to authenticated;
revoke all on function public.record_supplier_payment(uuid,uuid,text,numeric,numeric,numeric,date,text,uuid) from public, anon;
grant execute on function public.record_supplier_payment(uuid,uuid,text,numeric,numeric,numeric,date,text,uuid) to authenticated;
revoke all on function public.cancel_supplier_entry(uuid) from public, anon;
grant execute on function public.cancel_supplier_entry(uuid) to authenticated;

commit;
