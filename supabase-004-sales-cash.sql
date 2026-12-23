-- 004: cash sessions, sales, collections and expenses. Run once, after supabase-003-inventory.sql.
-- Every money or stock change goes through a function; the browser cannot write these tables.
begin;

-- Business dates follow Libya; the server clock is UTC and changes day two hours late.
create or replace function public.business_today()
returns date language sql stable set search_path = public, pg_temp as $$ select (now() at time zone 'Africa/Tripoli')::date $$;
alter table public.invoices alter column sale_date set default public.business_today();
alter table public.customer_payments alter column received_at set default public.business_today();
alter table public.expenses alter column expense_date set default public.business_today();

-- Invoice numbers read TR-0001, SB-0001, JM1-0001, JM2-0001. A shop without a prefix uses the number alone.
alter table public.shops add column invoice_prefix text;
update public.shops set invoice_prefix = case
  when name like '%طرابلس%' then 'TR' when name like '%صبراتة%' then 'SB'
  when name like '%الجميل%1%' then 'JM1' when name like '%الجميل%2%' then 'JM2' end;

-- The same request sent twice (a lost reply, a double press) must be recorded once.
alter table public.invoices add column request_id uuid unique;
alter table public.customer_payments add column request_id uuid unique;
alter table public.expenses add column request_id uuid unique;
create index customer_payments_session_idx on public.customer_payments(cash_session_id);
create index expenses_session_idx on public.expenses(cash_session_id);

revoke insert, update on public.invoices, public.invoice_lines, public.expenses, public.cash_sessions, public.cash_session_members, public.audit_events from authenticated;
revoke execute on function public.post_sale_invoice(uuid,jsonb) from authenticated;
revoke execute on function public.record_customer_payment(uuid,numeric,text,date,uuid,uuid) from authenticated;
-- Closed until the supplier and transfer screens are connected: neither holds the cash session open while paying,
-- and the supplier one fails on an ambiguous column name.
revoke execute on function public.record_supplier_bill_payment(uuid,numeric,numeric,text,date,uuid) from authenticated;
revoke execute on function public.record_transfer_cash_payment(uuid,numeric,date,uuid,uuid) from authenticated;

-- Same as 003, plus sale.discount for everyone who sells; an override can refuse it.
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
        when sm.role = 'shop_manager' then permission_code not in ('payroll.view','payroll.edit')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- Locks the shop's open session so it cannot be closed while an operation is being recorded.
create or replace function public.require_open_session(p_shop_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare found_id uuid;
begin
  select cs.id into found_id from public.cash_sessions cs where cs.shop_id = p_shop_id and cs.state = 'open' for share;
  if not found then raise exception 'no open session'; end if;
  if not exists (select 1 from public.cash_session_members m where m.session_id = found_id and m.user_id = auth.uid()) then
    raise exception 'not authorized on session';
  end if;
  return found_id;
end;
$$;

create or replace function public.open_cash_session(p_shop_id uuid, p_opening_cash numeric)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare new_id uuid;
begin
  if not public.user_has_shop_permission(p_shop_id, 'cash.open') then raise exception 'permission required' using errcode = '42501'; end if;
  if not exists (select 1 from public.shops where id = p_shop_id and active) then raise exception 'shop is not active'; end if;
  if p_opening_cash is null or p_opening_cash < 0 or p_opening_cash > 9999999 or p_opening_cash <> round(p_opening_cash, 2) then raise exception 'invalid amount'; end if;
  begin
    insert into public.cash_sessions(shop_id, opened_by, opening_cash_lyd) values (p_shop_id, auth.uid(), p_opening_cash) returning id into new_id;
  exception when unique_violation then raise exception 'session already open';
  end;
  return new_id;
end;
$$;

-- The opener belongs to the session. Others are added by a manager, who may also add themselves.
create or replace function public.authorize_session_member(p_session_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare target_shop uuid;
begin
  select shop_id into target_shop from public.cash_sessions where id = p_session_id and state = 'open' for share;
  if not found then raise exception 'no open session'; end if;
  if not public.user_has_shop_permission(target_shop, 'cash.authorize') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_user_id <> auth.uid() and not exists (select 1 from public.shop_memberships sm join public.employee_profiles ep on ep.user_id = sm.user_id
      where sm.shop_id = target_shop and sm.user_id = p_user_id and sm.active and ep.active) then raise exception 'employee is not active in this shop'; end if;
  insert into public.cash_session_members(session_id, user_id, authorized_by) values (p_session_id, p_user_id, auth.uid()) on conflict do nothing;
end;
$$;

-- Prices come from the item, never from the browser. p_expected_total is what the seller saw.
-- p_items: [{"variant_id": ..., "quantity": ...}]; p_payments: [{"method": ..., "amount": ...}].
-- Whatever is not paid stays on the customer's account.
create or replace function public.record_sale(p_shop_id uuid, p_customer_id uuid, p_items jsonb, p_discount numeric, p_payments jsonb, p_expected_total numeric, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target record; sale record; ln record; pay record; session uuid; new_id uuid; new_number text;
  subtotal numeric(12,2) := 0; total numeric(12,2); paid numeric := 0; sequence int;
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid sale'; end if;
  -- One sale at a time per shop keeps invoice numbers in order.
  select company_id, warehouse_id, invoice_prefix into target from public.shops where id = p_shop_id and active for no key update;
  if not found then raise exception 'shop is not active'; end if;
  select id, invoice_number, total_lyd into sale from public.invoices where request_id = p_request_id and shop_id = p_shop_id and created_by = auth.uid();
  if found then return jsonb_build_object('id', sale.id, 'number', sale.invoice_number, 'total', sale.total_lyd); end if;
  session := public.require_open_session(p_shop_id);

  if p_customer_id is not null and not exists (select 1 from public.customers where id = p_customer_id and shop_id = p_shop_id and archived_at is null) then raise exception 'customer not in shop'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'invalid sale'; end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' then raise exception 'invalid payment'; end if;

  new_id := gen_random_uuid();
  select coalesce(max(substring(invoice_number from '[0-9]+$')::int), 0) + 1 into sequence from public.invoices where shop_id = p_shop_id;
  new_number := coalesce(target.invoice_prefix || '-', '') || lpad(sequence::text, greatest(4, length(sequence::text)), '0');
  insert into public.invoices(id, shop_id, invoice_number, customer_id, cash_session_id, created_by, subtotal_lyd, discount_lyd, total_lyd, state, request_id)
    values (new_id, p_shop_id, new_number, p_customer_id, session, auth.uid(), 0, 0, 0, 'draft', p_request_id);

  -- Stock rows are always locked in the same order, so shops sharing a warehouse cannot block each other.
  for ln in select i.variant_id, sum(i.quantity) as quantity, bool_or(i.quantity is null or i.quantity <= 0) as bad
    from jsonb_to_recordset(p_items) as i(variant_id uuid, quantity numeric) group by i.variant_id order by i.variant_id loop
    select p.code, p.name, pv.color_code, pv.color_name, pv.unit, pv.price_lyd into sale
      from public.product_variants pv join public.products p on p.id = pv.product_id
      where pv.id = ln.variant_id and p.company_id = target.company_id and pv.active and p.active;
    if not found then raise exception 'item is not active'; end if;
    if sale.price_lyd <= 0 then raise exception 'item has no price'; end if;
    if ln.bad or ln.quantity > 100000 or ln.quantity <> round(ln.quantity, case when sale.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    update public.stock_levels set quantity = quantity - ln.quantity, updated_at = now()
      where warehouse_id = target.warehouse_id and variant_id = ln.variant_id and quantity >= ln.quantity;
    if not found then raise exception 'insufficient stock' using detail = ln.variant_id::text; end if;
    insert into public.invoice_lines(invoice_id, variant_id, product_code_snapshot, product_name_snapshot, color_code_snapshot, color_name_snapshot, unit, quantity, unit_price_lyd, line_total_lyd)
      values (new_id, ln.variant_id, sale.code, sale.name, sale.color_code, sale.color_name, sale.unit, ln.quantity, sale.price_lyd, round(ln.quantity * sale.price_lyd, 2));
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id)
      values (target.company_id, p_shop_id, target.warehouse_id, ln.variant_id, 'sale', -ln.quantity, 'invoice', new_id, auth.uid());
    subtotal := subtotal + round(ln.quantity * sale.price_lyd, 2);
  end loop;

  if p_discount is null or p_discount < 0 or p_discount > subtotal or p_discount <> round(p_discount, 2) then raise exception 'invalid discount'; end if;
  if p_discount > 0 and not public.user_has_shop_permission(p_shop_id, 'sale.discount') then raise exception 'discount not allowed'; end if;
  total := subtotal - p_discount;
  if p_expected_total is distinct from total then raise exception 'price changed'; end if;

  for pay in select x.method, x.amount from jsonb_to_recordset(p_payments) as x(method text, amount numeric) loop
    if pay.method is null or pay.method not in ('cash','card','bank_transfer') or pay.amount is null or pay.amount <= 0 or pay.amount > total or pay.amount <> round(pay.amount, 2) then raise exception 'invalid payment'; end if;
    paid := paid + pay.amount;
    insert into public.customer_payments(invoice_id, shop_id, cash_session_id, received_by, amount_lyd, method)
      values (new_id, p_shop_id, session, auth.uid(), pay.amount, pay.method);
  end loop;
  if paid > total then raise exception 'payment exceeds balance'; end if;
  if paid < total and p_customer_id is null then raise exception 'customer required'; end if;
  update public.invoices set subtotal_lyd = subtotal, discount_lyd = p_discount, total_lyd = total, state = 'posted' where id = new_id;
  return jsonb_build_object('id', new_id, 'number', new_number, 'total', total);
end;
$$;

-- A later payment belongs to the original invoice and to today's session.
create or replace function public.record_collection(p_invoice_id uuid, p_amount numeric, p_method text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; session uuid; paid numeric; new_id uuid;
begin
  select * into inv from public.invoices where id = p_invoice_id and state = 'posted' for update;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.customer_payments where request_id = p_request_id and invoice_id = inv.id;
  if found then return new_id; end if;
  session := public.require_open_session(inv.shop_id);
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  if paid + p_amount > inv.total_lyd then raise exception 'payment exceeds balance'; end if;
  insert into public.customer_payments(invoice_id, shop_id, cash_session_id, received_by, amount_lyd, method, request_id)
    values (inv.id, inv.shop_id, session, auth.uid(), p_amount, p_method, p_request_id) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.record_expense(p_shop_id uuid, p_category_id uuid, p_details text, p_amount numeric, p_method text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare session uuid; new_id uuid;
begin
  if not public.user_has_shop_permission(p_shop_id, 'expense.create') then raise exception 'permission required' using errcode = '42501'; end if;
  session := public.require_open_session(p_shop_id);
  if p_request_id is null or nullif(trim(p_details), '') is null then raise exception 'expense details required'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 9999999 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if p_category_id is not null and not exists (select 1 from public.expense_categories where id = p_category_id and shop_id = p_shop_id and active) then raise exception 'invalid category'; end if;
  insert into public.expenses(shop_id, cash_session_id, category_id, created_by, details, amount_lyd, method, request_id)
    values (p_shop_id, session, p_category_id, auth.uid(), trim(p_details), p_amount, p_method, p_request_id)
    on conflict (request_id) do nothing returning id into new_id;
  if new_id is null then select id into new_id from public.expenses where request_id = p_request_id and shop_id = p_shop_id; end if;
  return new_id;
end;
$$;

-- One calculation for both the screen and the close, so they can never disagree.
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; r record; e record; s record; settled_in numeric; settled_out numeric;
begin
  select * into cs from public.cash_sessions where id = p_session_id;
  if not found or not public.user_has_shop_access(cs.shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  select coalesce(sum(amount_lyd) filter (where method = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card'), 0) as card,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer'), 0) as bank into r from public.customer_payments where cash_session_id = cs.id;
  select coalesce(sum(amount_lyd) filter (where method = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card'), 0) as card,
    coalesce(sum(amount_lyd) filter (where method = 'bank_transfer'), 0) as bank into e from public.expenses where cash_session_id = cs.id;
  select coalesce(sum(amount_lyd) filter (where method = 'cash'), 0) as cash, coalesce(sum(amount_lyd) filter (where method = 'card'), 0) as card,
    coalesce(sum(amount_usd) filter (where method = 'cash'), 0) as cash_usd, coalesce(sum(amount_usd) filter (where method = 'card'), 0) as card_usd
    into s from public.supplier_bill_payments where cash_session_id = cs.id;
  -- The shop that sent the goods receives the cash; the shop that received them pays it.
  select coalesce(sum(amount_lyd), 0) into settled_in from public.intershop_cash_settlements where source_cash_session_id = cs.id;
  select coalesce(sum(amount_lyd), 0) into settled_out from public.intershop_cash_settlements where destination_cash_session_id = cs.id;
  return jsonb_build_object('opening_cash', cs.opening_cash_lyd, 'cash_in', r.cash, 'card_in', r.card, 'bank_in', r.bank,
    'cash_expenses', e.cash, 'card_expenses', e.card, 'bank_expenses', e.bank,
    'expected_cash_lyd', cs.opening_cash_lyd + r.cash + settled_in - e.cash - s.cash - settled_out,
    'expected_card_lyd', cs.opening_card_lyd + r.card - e.card - s.card,
    'expected_cash_usd', cs.opening_cash_usd - s.cash_usd, 'expected_card_usd', cs.opening_card_usd - s.card_usd);
end;
$$;

-- Supplier payments in USD now leave the drawer; the first version added them.
create or replace function public.close_cash_session(target_session_id uuid, p_counted_cash_lyd numeric, p_counted_card_lyd numeric, p_counted_cash_usd numeric, p_counted_card_usd numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; t jsonb;
begin
  select * into cs from public.cash_sessions where id = target_session_id for update;
  if not found or not public.user_has_shop_permission(cs.shop_id, 'cash.close') then raise exception 'permission required' using errcode = '42501'; end if;
  if cs.state <> 'open' then raise exception 'no open session'; end if;
  if p_counted_cash_lyd is null or p_counted_card_lyd is null or p_counted_cash_usd is null or p_counted_card_usd is null
    or least(p_counted_cash_lyd, p_counted_card_lyd, p_counted_cash_usd, p_counted_card_usd) < 0
    or greatest(p_counted_cash_lyd, p_counted_card_lyd, p_counted_cash_usd, p_counted_card_usd) > 9999999 then raise exception 'invalid amount'; end if;
  t := public.cash_session_totals(cs.id);
  update public.cash_sessions set state = 'closed', closed_by = auth.uid(), closed_at = now(),
    counted_cash_lyd = p_counted_cash_lyd, counted_card_lyd = p_counted_card_lyd, counted_cash_usd = p_counted_cash_usd, counted_card_usd = p_counted_card_usd,
    difference_lyd = p_counted_cash_lyd - (t->>'expected_cash_lyd')::numeric, card_difference_lyd = p_counted_card_lyd - (t->>'expected_card_lyd')::numeric,
    cash_difference_usd = p_counted_cash_usd - (t->>'expected_cash_usd')::numeric, card_difference_usd = p_counted_card_usd - (t->>'expected_card_usd')::numeric
    where id = cs.id returning * into cs;
  return t || jsonb_build_object('cash_difference_lyd', cs.difference_lyd, 'card_difference_lyd', cs.card_difference_lyd,
    'cash_difference_usd', cs.cash_difference_usd, 'card_difference_usd', cs.card_difference_usd);
end;
$$;

revoke all on function public.business_today() from public, anon;
revoke all on function public.require_open_session(uuid) from public, anon, authenticated;
revoke all on function public.open_cash_session(uuid,numeric) from public, anon;
revoke all on function public.authorize_session_member(uuid,uuid) from public, anon;
revoke all on function public.record_sale(uuid,uuid,jsonb,numeric,jsonb,numeric,uuid) from public, anon;
revoke all on function public.record_collection(uuid,numeric,text,uuid) from public, anon;
revoke all on function public.record_expense(uuid,uuid,text,numeric,text,uuid) from public, anon;
revoke all on function public.cash_session_totals(uuid) from public, anon;
grant execute on function public.business_today() to authenticated;
grant execute on function public.open_cash_session(uuid,numeric) to authenticated;
grant execute on function public.authorize_session_member(uuid,uuid) to authenticated;
grant execute on function public.record_sale(uuid,uuid,jsonb,numeric,jsonb,numeric,uuid) to authenticated;
grant execute on function public.record_collection(uuid,numeric,text,uuid) to authenticated;
grant execute on function public.record_expense(uuid,uuid,text,numeric,text,uuid) to authenticated;
grant execute on function public.cash_session_totals(uuid) to authenticated;

commit;
