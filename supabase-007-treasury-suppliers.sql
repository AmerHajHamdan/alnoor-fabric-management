-- 007: shop treasury and suppliers. Run once, after supabase-006-transfers.sql.
-- Every shop has a treasury in dinars, kept as cash and bank, apart from the daily drawer. Closing the drawer fills it;
-- management pays suppliers from it. A bill is owed in its own currency: for a dollar bill each payment says how many
-- dollars its dinars settled, and no exchange rate is assumed.
begin;

-- Same as 005, plus treasury.manage: management, and whoever it is granted to by name.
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
        when sm.role = 'executive' then true
        when sm.role = 'shop_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.manage')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.manage')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create','return.request')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','treasury.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- ---- Treasury ----
create table public.treasury_entries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  account text not null check (account in ('cash','bank')),
  amount_lyd numeric(14,2) not null check (amount_lyd <> 0),
  kind text not null check (kind in ('session_close','deposit','withdrawal','move','supplier_payment','supplier_payment_cancelled')),
  reference_id uuid,
  details text,
  entry_date date not null default public.business_today(),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  request_id uuid,
  unique (request_id, account)
);
create index treasury_entries_shop_idx on public.treasury_entries(shop_id, created_at desc);
alter table public.treasury_entries enable row level security;
create policy treasury_entries_read on public.treasury_entries for select to authenticated using (public.user_has_shop_permission(shop_id, 'treasury.manage'));
revoke all on public.treasury_entries from public, anon, authenticated;
grant select on public.treasury_entries to authenticated;

create or replace function public.treasury_balance(p_shop_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if not public.user_has_shop_permission(p_shop_id, 'treasury.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  select coalesce(sum(amount_lyd) filter (where account = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where account = 'bank'), 0) as bank
    into r from public.treasury_entries where shop_id = p_shop_id;
  return jsonb_build_object('cash', r.cash, 'bank', r.bank);
end;
$$;

-- Internal: one payment out at a time per shop, and never more than each account holds.
create or replace function public.require_treasury_funds(p_shop_id uuid, p_cash numeric, p_bank numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  perform pg_advisory_xact_lock(hashtextextended('treasury:' || p_shop_id, 0));
  select coalesce(sum(amount_lyd) filter (where account = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where account = 'bank'), 0) as bank
    into r from public.treasury_entries where shop_id = p_shop_id;
  if p_cash > 0 and p_cash > r.cash then raise exception 'treasury cash too low'; end if;
  if p_bank > 0 and p_bank > r.bank then raise exception 'treasury bank too low'; end if;
end;
$$;

-- p_from and p_to are 'cash', 'bank', or null for outside the treasury.
create or replace function public.record_treasury_move(p_shop_id uuid, p_from text, p_to text, p_amount numeric, p_details text, p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare entry_kind text; note text := nullif(left(trim(p_details), 500), '');
begin
  if not public.user_has_shop_permission(p_shop_id, 'treasury.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null or p_from is not distinct from p_to or (p_from is not null and p_from not in ('cash','bank')) or (p_to is not null and p_to not in ('cash','bank')) then raise exception 'invalid treasury move'; end if;
  if exists (select 1 from public.treasury_entries where request_id = p_request_id and shop_id = p_shop_id and created_by = auth.uid()) then return; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  if (p_from is null or p_to is null) and note is null then raise exception 'treasury details required'; end if;
  entry_kind := case when p_from is null then 'deposit' when p_to is null then 'withdrawal' else 'move' end;
  if p_from is not null then
    perform public.require_treasury_funds(p_shop_id, case when p_from = 'cash' then p_amount else 0 end, case when p_from = 'bank' then p_amount else 0 end);
    insert into public.treasury_entries(shop_id, account, amount_lyd, kind, details, created_by, request_id) values (p_shop_id, p_from, -p_amount, entry_kind, note, auth.uid(), p_request_id);
  end if;
  if p_to is not null then
    insert into public.treasury_entries(shop_id, account, amount_lyd, kind, details, created_by, request_id) values (p_shop_id, p_to, p_amount, entry_kind, note, auth.uid(), p_request_id);
  end if;
end;
$$;

-- Closing also says how much stays in the drawer; the rest of the counted cash enters the treasury.
-- Card takings and bank transfers of the session enter its bank side, less what the session paid out by bank.
alter table public.cash_sessions add column left_cash_lyd numeric(12,2) check (left_cash_lyd >= 0);
drop function public.close_cash_session(uuid,numeric,numeric,numeric,numeric);
create or replace function public.close_cash_session(target_session_id uuid, p_counted_cash_lyd numeric, p_counted_card_lyd numeric, p_left_cash_lyd numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; t jsonb; to_cash numeric; to_bank numeric;
begin
  select * into cs from public.cash_sessions where id = target_session_id for update;
  if not found or not public.user_has_shop_permission(cs.shop_id, 'cash.close') then raise exception 'permission required' using errcode = '42501'; end if;
  if cs.state <> 'open' then raise exception 'no open session'; end if;
  if p_counted_cash_lyd is null or p_counted_card_lyd is null or p_left_cash_lyd is null
    or least(p_counted_cash_lyd, p_counted_card_lyd, p_left_cash_lyd) < 0 or greatest(p_counted_cash_lyd, p_counted_card_lyd, p_left_cash_lyd) > 9999999
    or p_counted_cash_lyd <> round(p_counted_cash_lyd, 2) or p_counted_card_lyd <> round(p_counted_card_lyd, 2) or p_left_cash_lyd <> round(p_left_cash_lyd, 2) then raise exception 'invalid amount'; end if;
  if p_left_cash_lyd > p_counted_cash_lyd then raise exception 'left cash too large'; end if;
  t := public.cash_session_totals(cs.id);
  update public.cash_sessions set state = 'closed', closed_by = auth.uid(), closed_at = now(), left_cash_lyd = p_left_cash_lyd,
    counted_cash_lyd = p_counted_cash_lyd, counted_card_lyd = p_counted_card_lyd, counted_cash_usd = 0, counted_card_usd = 0,
    difference_lyd = p_counted_cash_lyd - (t->>'expected_cash_lyd')::numeric, card_difference_lyd = p_counted_card_lyd - (t->>'expected_card_lyd')::numeric,
    cash_difference_usd = 0, card_difference_usd = 0
    where id = cs.id returning * into cs;
  to_cash := p_counted_cash_lyd - p_left_cash_lyd;
  to_bank := p_counted_card_lyd + (t->>'bank_in')::numeric - (t->>'bank_expenses')::numeric - (t->>'bank_refunds')::numeric;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select cs.shop_id, x.account, x.amount, 'session_close', cs.id, auth.uid() from (values ('cash', to_cash), ('bank', to_bank)) as x(account, amount) where x.amount <> 0;
  return t || jsonb_build_object('cash_difference_lyd', cs.difference_lyd, 'card_difference_lyd', cs.card_difference_lyd, 'to_treasury_cash', to_cash, 'to_treasury_bank', to_bank);
end;
$$;

-- ---- Suppliers ----
alter table public.suppliers add constraint suppliers_name_given check (trim(name) <> '');
alter table public.supplier_bills
  add constraint supplier_bills_one_currency check (total_lyd = 0 or total_usd = 0),
  add column cancelled_by uuid references auth.users(id),
  add column cancelled_at timestamptz,
  add column request_id uuid unique;
-- amount_lyd is what left the treasury; amount_usd is what it settled of a dollar bill. Payments no longer touch
-- the drawer, so method and cash_session_id stay empty.
alter table public.supplier_bill_payments
  alter column method drop not null,
  alter column paid_at set default public.business_today(),
  add column cash_lyd numeric(14,2) not null default 0 check (cash_lyd >= 0),
  add column bank_lyd numeric(14,2) not null default 0 check (bank_lyd >= 0),
  add column cancelled_by uuid references auth.users(id),
  add column cancelled_at timestamptz,
  add column request_id uuid unique,
  add constraint supplier_payments_from_treasury check (amount_lyd > 0 and amount_lyd = cash_lyd + bank_lyd and method is null and cash_session_id is null);
create index supplier_bills_supplier_idx on public.supplier_bills(supplier_id);
create index supplier_payments_bill_idx on public.supplier_bill_payments(supplier_bill_id);

-- What a shop owes is seen by those who manage suppliers or the treasury, not by every cashier.
alter policy suppliers_read on public.suppliers using (public.user_has_shop_permission(shop_id, 'supplier.manage') or public.user_has_shop_permission(shop_id, 'treasury.manage'));
alter policy supplier_bills_read on public.supplier_bills using (public.user_has_shop_permission(shop_id, 'supplier.manage') or public.user_has_shop_permission(shop_id, 'treasury.manage'));
alter policy supplier_payments_read on public.supplier_bill_payments using (public.user_has_shop_permission(shop_id, 'supplier.manage') or public.user_has_shop_permission(shop_id, 'treasury.manage'));
drop policy supplier_bills_manage on public.supplier_bills;
revoke insert, update, delete on public.suppliers, public.supplier_bills, public.supplier_bill_payments from authenticated;
grant insert (shop_id, name, phone, city, notes) on public.suppliers to authenticated;
grant update (name, phone, city, notes, archived_at) on public.suppliers to authenticated;
drop function public.record_supplier_bill_payment(uuid,numeric,numeric,text,date,uuid);

create or replace function public.record_supplier_bill(p_supplier_id uuid, p_number text, p_date date, p_currency text, p_total numeric, p_notes text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare sp public.suppliers%rowtype; new_id uuid; bill_no text := nullif(left(trim(p_number), 100), '');
begin
  select * into sp from public.suppliers where id = p_supplier_id for update;
  if not found or not public.user_has_shop_permission(sp.shop_id, 'supplier.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid bill'; end if;
  select id into new_id from public.supplier_bills where request_id = p_request_id and supplier_id = sp.id;
  if found then return new_id; end if;
  if sp.archived_at is not null then raise exception 'supplier is archived'; end if;
  if p_date is null or p_date > public.business_today() or p_date < date '2000-01-01' then raise exception 'invalid bill date'; end if;
  if p_currency is null or p_currency not in ('LYD','USD') or p_total is null or p_total <= 0 or p_total > 99999999 or p_total <> round(p_total, 2) then raise exception 'invalid bill'; end if;
  if bill_no is not null and exists (select 1 from public.supplier_bills where supplier_id = sp.id and cancelled_at is null and lower(bill_number) = lower(bill_no)) then raise exception 'bill number used'; end if;
  insert into public.supplier_bills(shop_id, supplier_id, bill_number, bill_date, total_lyd, total_usd, notes, created_by, request_id)
    values (sp.shop_id, sp.id, bill_no, p_date, case when p_currency = 'LYD' then p_total else 0 end, case when p_currency = 'USD' then p_total else 0 end, nullif(left(trim(p_notes), 500), ''), auth.uid(), p_request_id)
    returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.cancel_supplier_bill(p_bill_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.supplier_bills%rowtype;
begin
  select * into b from public.supplier_bills where id = p_bill_id for update;
  if not found or not public.user_has_shop_permission(b.shop_id, 'supplier.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if b.cancelled_at is not null then return; end if;
  if exists (select 1 from public.supplier_bill_payments where supplier_bill_id = b.id and cancelled_at is null) then raise exception 'bill already paid'; end if;
  update public.supplier_bills set cancelled_by = auth.uid(), cancelled_at = now() where id = b.id;
end;
$$;

-- p_cash and p_bank are the dinars taken from each side of the treasury; p_usd is what they settle of a dollar bill.
create or replace function public.record_supplier_payment(p_bill_id uuid, p_cash numeric, p_bank numeric, p_usd numeric, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.supplier_bills%rowtype; paid record; new_id uuid; supplier_name text; usd numeric := coalesce(p_usd, 0);
begin
  select * into b from public.supplier_bills where id = p_bill_id for update;
  if not found or not public.user_has_shop_permission(b.shop_id, 'treasury.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.supplier_bill_payments where request_id = p_request_id and supplier_bill_id = b.id;
  if found then return new_id; end if;
  if b.cancelled_at is not null then raise exception 'bill already cancelled'; end if;
  if p_cash is null or p_bank is null or least(p_cash, p_bank) < 0 or greatest(p_cash, p_bank) > 99999999 or p_cash + p_bank <= 0
    or p_cash <> round(p_cash, 2) or p_bank <> round(p_bank, 2) then raise exception 'invalid payment'; end if;
  select coalesce(sum(amount_lyd), 0) as lyd, coalesce(sum(amount_usd), 0) as usd into paid from public.supplier_bill_payments where supplier_bill_id = b.id and cancelled_at is null;
  if b.total_usd > 0 then
    if usd <= 0 or usd <> round(usd, 2) then raise exception 'dollar amount required'; end if;
    if paid.usd + usd > b.total_usd then raise exception 'payment exceeds bill balance'; end if;
  else
    if usd <> 0 then raise exception 'invalid payment'; end if;
    if paid.lyd + p_cash + p_bank > b.total_lyd then raise exception 'payment exceeds bill balance'; end if;
  end if;
  perform public.require_treasury_funds(b.shop_id, p_cash, p_bank);
  select name into supplier_name from public.suppliers where id = b.supplier_id;
  insert into public.supplier_bill_payments(shop_id, supplier_bill_id, paid_by, amount_lyd, amount_usd, cash_lyd, bank_lyd, request_id)
    values (b.shop_id, b.id, auth.uid(), p_cash + p_bank, usd, p_cash, p_bank, p_request_id) returning id into new_id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select b.shop_id, x.account, -x.amount, 'supplier_payment', new_id, supplier_name, auth.uid() from (values ('cash', p_cash), ('bank', p_bank)) as x(account, amount) where x.amount > 0;
  return new_id;
end;
$$;

-- A payment entered by mistake: the debt returns to the bill and the dinars to the sides they came from.
create or replace function public.cancel_supplier_payment(p_payment_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.supplier_bill_payments%rowtype;
begin
  -- The bill is locked first, as when paying it.
  perform 1 from public.supplier_bills b join public.supplier_bill_payments x on x.supplier_bill_id = b.id where x.id = p_payment_id for update of b;
  select * into p from public.supplier_bill_payments where id = p_payment_id for update;
  if not found or not public.user_has_shop_permission(p.shop_id, 'treasury.manage') then raise exception 'permission required' using errcode = '42501'; end if;
  if p.cancelled_at is not null then return; end if;
  update public.supplier_bill_payments set cancelled_by = auth.uid(), cancelled_at = now() where id = p.id;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
    select shop_id, account, -amount_lyd, 'supplier_payment_cancelled', p.id, details, auth.uid() from public.treasury_entries where kind = 'supplier_payment' and reference_id = p.id;
end;
$$;

revoke all on function public.require_treasury_funds(uuid,numeric,numeric) from public, anon, authenticated;
revoke all on function public.treasury_balance(uuid) from public, anon;
grant execute on function public.treasury_balance(uuid) to authenticated;
revoke all on function public.record_treasury_move(uuid,text,text,numeric,text,uuid) from public, anon;
grant execute on function public.record_treasury_move(uuid,text,text,numeric,text,uuid) to authenticated;
revoke all on function public.close_cash_session(uuid,numeric,numeric,numeric) from public, anon;
grant execute on function public.close_cash_session(uuid,numeric,numeric,numeric) to authenticated;
revoke all on function public.record_supplier_bill(uuid,text,date,text,numeric,text,uuid) from public, anon;
grant execute on function public.record_supplier_bill(uuid,text,date,text,numeric,text,uuid) to authenticated;
revoke all on function public.cancel_supplier_bill(uuid) from public, anon;
grant execute on function public.cancel_supplier_bill(uuid) to authenticated;
revoke all on function public.record_supplier_payment(uuid,numeric,numeric,numeric,uuid) from public, anon;
grant execute on function public.record_supplier_payment(uuid,numeric,numeric,numeric,uuid) to authenticated;
revoke all on function public.cancel_supplier_payment(uuid) from public, anon;
grant execute on function public.cancel_supplier_payment(uuid) to authenticated;

commit;
