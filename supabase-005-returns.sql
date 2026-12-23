-- 005: returns. Run once, after supabase-004-sales-cash.sql.
-- An employee asks for a return with a reason; one approval puts the goods back in the shop's warehouse,
-- cancels what the customer still owes on that invoice first, and refunds only the rest from the shop's session.
begin;

-- What the invoice is still worth = total_lyd - returned_lyd; what was kept = payments - refunded_lyd.
alter table public.invoices add column returned_lyd numeric(12,2) not null default 0 check (returned_lyd between 0 and total_lyd);
alter table public.invoices add column refunded_lyd numeric(12,2) not null default 0 check (refunded_lyd between 0 and returned_lyd);

-- approved_by and approved_at also hold who rejected a request, and when.
alter table public.return_requests
  add column value_lyd numeric(12,2) not null default 0 check (value_lyd >= 0),
  add column refund_lyd numeric(12,2) not null default 0 check (refund_lyd between 0 and value_lyd),
  add column cash_session_id uuid references public.cash_sessions(id),
  add column completed_on date,
  add column decision_note text,
  add column request_id uuid unique;
create unique index one_pending_return_per_invoice on public.return_requests(invoice_id) where state = 'pending';
create index return_requests_shop_idx on public.return_requests(shop_id, created_at desc);
create index return_requests_session_idx on public.return_requests(cash_session_id);

create table public.return_lines (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.return_requests(id) on delete restrict,
  invoice_line_id uuid not null references public.invoice_lines(id),
  quantity numeric(14,1) not null check (quantity > 0),
  unique (return_id, invoice_line_id)
);
create index return_lines_invoice_line_idx on public.return_lines(invoice_line_id);
alter table public.return_lines enable row level security;
create policy return_lines_read on public.return_lines for select to authenticated
  using (exists (select 1 from public.return_requests r where r.id = return_id and public.user_has_shop_access(r.shop_id)));
revoke all on public.return_lines from public, anon, authenticated;
grant select on public.return_lines to authenticated;
revoke insert, update on public.return_requests from authenticated;

-- Same as 004, plus return.request for cashiers.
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
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create','return.request')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- p_items: [{"line_id": ..., "quantity": ...}]. Nothing moves until the request is approved.
create or replace function public.request_return(p_invoice_id uuid, p_items jsonb, p_reason text, p_refund_method text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; it record; ln record; new_id uuid; gross numeric; net numeric;
begin
  select * into inv from public.invoices where id = p_invoice_id and state = 'posted' for update;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'return.request') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid return'; end if;
  select id into new_id from public.return_requests where request_id = p_request_id and invoice_id = inv.id;
  if found then return new_id; end if;
  if nullif(trim(p_reason), '') is null or length(p_reason) > 500 then raise exception 'return reason required'; end if;
  if p_refund_method is null or p_refund_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'invalid return'; end if;
  if exists (select 1 from public.return_requests where invoice_id = inv.id and state = 'pending') then raise exception 'return already pending'; end if;

  insert into public.return_requests(shop_id, invoice_id, requested_by, reason, refund_method, request_id)
    values (inv.shop_id, inv.id, auth.uid(), trim(p_reason), p_refund_method, p_request_id) returning id into new_id;
  for it in select i.line_id, sum(i.quantity) as quantity, bool_or(i.quantity is null or i.quantity <= 0) as bad
    from jsonb_to_recordset(p_items) as i(line_id uuid, quantity numeric) group by i.line_id loop
    select l.quantity, l.unit, coalesce((select sum(rl.quantity) from public.return_lines rl join public.return_requests r on r.id = rl.return_id
      where rl.invoice_line_id = l.id and r.state = 'completed'), 0) as returned
      into ln from public.invoice_lines l where l.id = it.line_id and l.invoice_id = inv.id;
    if not found then raise exception 'invalid return'; end if;
    if it.bad or it.quantity <> round(it.quantity, case when ln.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    if ln.returned + it.quantity > ln.quantity then raise exception 'return quantity too large'; end if;
    insert into public.return_lines(return_id, invoice_line_id, quantity) values (new_id, it.line_id, it.quantity);
  end loop;

  -- The invoice discount is shared over the goods. Working on everything returned so far means
  -- several partial returns add up to exactly the invoice total, never a dirham more or less.
  select sum(round(l.line_total_lyd * x.quantity / l.quantity, 2)) into gross
    from (select rl.invoice_line_id, sum(rl.quantity) as quantity from public.return_lines rl join public.return_requests r on r.id = rl.return_id
      where r.invoice_id = inv.id and (r.state = 'completed' or r.id = new_id) group by rl.invoice_line_id) x
    join public.invoice_lines l on l.id = x.invoice_line_id;
  net := round(inv.total_lyd * gross / inv.subtotal_lyd, 2);
  update public.return_requests set value_lyd = net - inv.returned_lyd where id = new_id;
  return new_id;
end;
$$;

-- p_expected_refund is the amount the manager saw; a payment made meanwhile changes it.
create or replace function public.decide_return(p_return_id uuid, p_approve boolean, p_refund_method text, p_expected_refund numeric, p_note text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare ret public.return_requests%rowtype; inv public.invoices%rowtype; ln record; target record; session uuid; paid numeric; refund numeric;
begin
  -- The invoice is locked first, as in collections, so a payment and a refund cannot cross.
  select i.* into inv from public.invoices i join public.return_requests r on r.invoice_id = i.id where r.id = p_return_id for update of i;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'return.approve') then raise exception 'permission required' using errcode = '42501'; end if;
  select * into ret from public.return_requests where id = p_return_id for update;
  if p_approve is null then raise exception 'invalid return'; end if;
  if ret.state <> 'pending' then
    -- A repeated send of the same decision gets the same answer.
    if ret.approved_by = auth.uid() and (ret.state = 'completed') = p_approve then
      return jsonb_build_object('state', ret.state, 'value', ret.value_lyd, 'refund', ret.refund_lyd);
    end if;
    raise exception 'return already decided';
  end if;
  if not p_approve then
    update public.return_requests set state = 'rejected', approved_by = auth.uid(), approved_at = now(), decision_note = nullif(left(trim(p_note), 500), '') where id = ret.id;
    return jsonb_build_object('state', 'rejected', 'value', ret.value_lyd, 'refund', 0);
  end if;

  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  refund := greatest(0, ret.value_lyd - ((inv.total_lyd - inv.returned_lyd) - (paid - inv.refunded_lyd)));
  if p_expected_refund is distinct from refund then raise exception 'refund changed'; end if;
  if refund > 0 then
    if p_refund_method is null or p_refund_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
    select id into session from public.cash_sessions where shop_id = inv.shop_id and state = 'open' for share;
    if not found then raise exception 'no open session'; end if;
  end if;

  select company_id, warehouse_id into target from public.shops where id = inv.shop_id;
  for ln in select l.variant_id, sum(rl.quantity) as quantity from public.return_lines rl join public.invoice_lines l on l.id = rl.invoice_line_id
    where rl.return_id = ret.id group by l.variant_id order by l.variant_id loop
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (target.warehouse_id, ln.variant_id, ln.quantity)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (target.company_id, inv.shop_id, target.warehouse_id, ln.variant_id, 'return', ln.quantity, 'return', ret.id, auth.uid(), ret.reason);
  end loop;
  update public.invoices set returned_lyd = returned_lyd + ret.value_lyd, refunded_lyd = refunded_lyd + refund where id = inv.id;
  update public.return_requests set state = 'completed', approved_by = auth.uid(), approved_at = now(), completed_on = public.business_today(),
    refund_lyd = refund, refund_method = case when refund > 0 then p_refund_method end, cash_session_id = session, decision_note = nullif(left(trim(p_note), 500), '') where id = ret.id;
  return jsonb_build_object('state', 'completed', 'value', ret.value_lyd, 'refund', refund);
end;
$$;

-- Same as 004, except: returns lower what can still be collected.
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
  if paid - inv.refunded_lyd + p_amount > inv.total_lyd - inv.returned_lyd then raise exception 'payment exceeds balance'; end if;
  insert into public.customer_payments(invoice_id, shop_id, cash_session_id, received_by, amount_lyd, method, request_id)
    values (inv.id, inv.shop_id, session, auth.uid(), p_amount, p_method, p_request_id) returning id into new_id;
  return new_id;
end;
$$;

-- Same as 004, except: refunds leave the drawer and the card total.
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; r record; e record; s record; b record; settled_in numeric; settled_out numeric;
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
  select coalesce(sum(refund_lyd) filter (where refund_method = 'cash'), 0) as cash, coalesce(sum(refund_lyd) filter (where refund_method = 'card'), 0) as card,
    coalesce(sum(refund_lyd) filter (where refund_method = 'bank_transfer'), 0) as bank into b from public.return_requests where cash_session_id = cs.id and state = 'completed';
  -- The shop that sent the goods receives the cash; the shop that received them pays it.
  select coalesce(sum(amount_lyd), 0) into settled_in from public.intershop_cash_settlements where source_cash_session_id = cs.id;
  select coalesce(sum(amount_lyd), 0) into settled_out from public.intershop_cash_settlements where destination_cash_session_id = cs.id;
  return jsonb_build_object('opening_cash', cs.opening_cash_lyd, 'cash_in', r.cash, 'card_in', r.card, 'bank_in', r.bank,
    'cash_expenses', e.cash, 'card_expenses', e.card, 'bank_expenses', e.bank,
    'cash_refunds', b.cash, 'card_refunds', b.card, 'bank_refunds', b.bank,
    'expected_cash_lyd', cs.opening_cash_lyd + r.cash + settled_in - b.cash - e.cash - s.cash - settled_out,
    'expected_card_lyd', cs.opening_card_lyd + r.card - b.card - e.card - s.card,
    'expected_cash_usd', cs.opening_cash_usd - s.cash_usd, 'expected_card_usd', cs.opening_card_usd - s.card_usd);
end;
$$;

revoke all on function public.request_return(uuid,jsonb,text,text,uuid) from public, anon;
revoke all on function public.decide_return(uuid,boolean,text,numeric,text) from public, anon;
grant execute on function public.request_return(uuid,jsonb,text,text,uuid) to authenticated;
grant execute on function public.decide_return(uuid,boolean,text,numeric,text) to authenticated;

commit;
