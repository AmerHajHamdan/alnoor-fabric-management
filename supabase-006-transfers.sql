-- 006: transfers between shops. Run once, after supabase-005-returns.sql.
-- Sending takes the goods out of the source warehouse at once; the receiving shop records what really arrived.
-- An optional value is owed by the receiving shop; each cash payment is booked in both drawers together.
begin;

alter table public.stock_transfers
  add column number bigint generated always as identity unique,
  add column note text,
  add column receipt_note text,
  add column cancelled_by uuid references auth.users(id),
  add column cancelled_at timestamptz,
  add column request_id uuid unique;
alter table public.stock_transfer_lines
  add column received_quantity numeric(14,1) check (received_quantity between 0 and quantity),
  add constraint stock_transfer_lines_variant_once unique (transfer_id, variant_id);
alter table public.intershop_cash_settlements add column request_id uuid unique;
create index intershop_settlements_transfer_idx on public.intershop_cash_settlements(transfer_id);

-- Either shop follows its own transfers. All writes go through the functions below.
alter policy transfers_shop_read on public.stock_transfers
  using (public.user_has_shop_access(source_shop_id) or public.user_has_shop_access(destination_shop_id));
alter policy transfer_lines_read on public.stock_transfer_lines
  using (exists (select 1 from public.stock_transfers t where t.id = transfer_id
    and (public.user_has_shop_access(t.source_shop_id) or public.user_has_shop_access(t.destination_shop_id))));
alter policy intershop_cash_read on public.intershop_cash_settlements
  using (public.user_has_shop_access(source_shop_id) or public.user_has_shop_access(destination_shop_id));
drop policy transfers_create on public.stock_transfers;
drop policy transfers_update on public.stock_transfers;
drop policy transfer_lines_create on public.stock_transfer_lines;
revoke insert, update, delete on public.stock_transfers, public.stock_transfer_lines from authenticated;
drop function public.send_stock_transfer(uuid);
drop function public.receive_stock_transfer(uuid);
drop function public.record_transfer_cash_payment(uuid,numeric,date,uuid,uuid);

-- Employees read only their own shops, but need the names of the others to send goods to them.
create or replace function public.transfer_shops()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'active', s.active, 'warehouse_id', s.warehouse_id, 'warehouse_name', w.name) order by s.name, s.id), '[]')
  from public.shops s join public.warehouses w on w.id = s.warehouse_id
  where public.user_works_for_company(s.company_id)
$$;

-- p_items: [{"variant_id": ..., "quantity": ...}]
create or replace function public.send_transfer(p_source_shop_id uuid, p_destination_shop_id uuid, p_items jsonb, p_value numeric, p_note text, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare src public.shops%rowtype; dst public.shops%rowtype; it record; new_id uuid; new_number bigint;
begin
  if not public.user_has_shop_permission(p_source_shop_id, 'inventory.transfer') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid transfer'; end if;
  -- A repeated send returns the transfer already recorded.
  select id, number into new_id, new_number from public.stock_transfers where request_id = p_request_id and source_shop_id = p_source_shop_id and created_by = auth.uid();
  if found then return jsonb_build_object('id', new_id, 'number', new_number); end if;

  select * into src from public.shops where id = p_source_shop_id;
  select * into dst from public.shops where id = p_destination_shop_id and company_id = src.company_id;
  if not found then raise exception 'invalid transfer'; end if;
  if not src.active or not dst.active then raise exception 'shop is not active'; end if;
  if src.warehouse_id = dst.warehouse_id then raise exception 'same warehouse'; end if;
  if p_value is null or p_value < 0 or p_value > 9999999 or p_value <> round(p_value, 2) then raise exception 'invalid amount'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'invalid transfer'; end if;

  insert into public.stock_transfers(company_id, source_shop_id, destination_shop_id, source_warehouse_id, destination_warehouse_id, state, created_by, sent_by, sent_at, value_lyd, note, request_id)
    values (src.company_id, src.id, dst.id, src.warehouse_id, dst.warehouse_id, 'in_transit', auth.uid(), auth.uid(), now(), p_value, nullif(left(trim(p_note), 500), ''), p_request_id)
    returning id, number into new_id, new_number;
  -- Stock rows are always locked in colour order, as in sales and returns.
  for it in select x.variant_id, sum(x.quantity) as quantity, min(x.quantity) as smallest, count(*) - count(x.quantity) as missing, v.unit, v.active and p.active as active, p.company_id
    from jsonb_to_recordset(p_items) as x(variant_id uuid, quantity numeric)
    left join public.product_variants v on v.id = x.variant_id left join public.products p on p.id = v.product_id
    group by x.variant_id, v.unit, v.active, p.active, p.company_id order by x.variant_id loop
    if it.company_id is distinct from src.company_id then raise exception 'invalid transfer'; end if;
    if not it.active then raise exception 'item is not active'; end if;
    if it.missing > 0 or it.smallest <= 0 or it.quantity > 9999999 or it.quantity <> round(it.quantity, case when it.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    update public.stock_levels set quantity = quantity - it.quantity, updated_at = now()
      where warehouse_id = src.warehouse_id and variant_id = it.variant_id and quantity >= it.quantity;
    if not found then raise exception 'source stock changed'; end if;
    insert into public.stock_transfer_lines(transfer_id, variant_id, quantity) values (new_id, it.variant_id, it.quantity);
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (src.company_id, src.id, src.warehouse_id, it.variant_id, 'transfer_out', -it.quantity, 'stock_transfer', new_id, auth.uid(), 'تحويل رقم ' || new_number || ' إلى ' || dst.name);
  end loop;
  return jsonb_build_object('id', new_id, 'number', new_number);
end;
$$;

-- p_items: [{"line_id": ..., "quantity": what arrived}], one entry for every line; 0 when nothing of it arrived.
create or replace function public.receive_transfer(p_transfer_id uuid, p_items jsonb, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; ln record; sender text;
begin
  select * into t from public.stock_transfers where id = p_transfer_id for update;
  if not found or not public.user_has_shop_permission(t.destination_shop_id, 'inventory.transfer') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) <> (select count(*) from public.stock_transfer_lines where transfer_id = t.id)
    or (select count(distinct x.line_id) from jsonb_to_recordset(p_items) as x(line_id uuid) join public.stock_transfer_lines l on l.id = x.line_id and l.transfer_id = t.id) <> jsonb_array_length(p_items) then
    raise exception 'invalid transfer';
  end if;
  if t.state <> 'in_transit' then
    -- A repeated send of the same receipt is accepted quietly.
    if t.state = 'received' and t.received_by = auth.uid() and not exists (select 1 from jsonb_to_recordset(p_items) as x(line_id uuid, quantity numeric)
      join public.stock_transfer_lines l on l.id = x.line_id where l.received_quantity is distinct from x.quantity) then return; end if;
    raise exception 'transfer already closed';
  end if;
  select name into sender from public.shops where id = t.source_shop_id;
  for ln in select l.id, l.variant_id, l.quantity as sent, x.quantity, v.unit from jsonb_to_recordset(p_items) as x(line_id uuid, quantity numeric)
    join public.stock_transfer_lines l on l.id = x.line_id join public.product_variants v on v.id = l.variant_id order by l.variant_id loop
    if ln.quantity is null or ln.quantity < 0 then raise exception 'invalid quantity'; end if;
    if ln.quantity > ln.sent then raise exception 'received more than sent'; end if;
    if ln.quantity <> round(ln.quantity, case when ln.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    update public.stock_transfer_lines set received_quantity = ln.quantity where id = ln.id;
    if ln.quantity > 0 then
      insert into public.stock_levels(warehouse_id, variant_id, quantity) values (t.destination_warehouse_id, ln.variant_id, ln.quantity)
        on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
      insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
        values (t.company_id, t.destination_shop_id, t.destination_warehouse_id, ln.variant_id, 'transfer_in', ln.quantity, 'stock_transfer', t.id, auth.uid(), 'تحويل رقم ' || t.number || ' من ' || sender);
    end if;
  end loop;
  update public.stock_transfers set state = 'received', received_by = auth.uid(), received_at = now(), receipt_note = nullif(left(trim(p_note), 500), '') where id = t.id;
end;
$$;

-- Before receipt the sending shop can take the goods back, unless money was already paid for them.
create or replace function public.cancel_transfer(p_transfer_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; ln record;
begin
  select * into t from public.stock_transfers where id = p_transfer_id for update;
  if not found or not public.user_has_shop_permission(t.source_shop_id, 'inventory.transfer') then raise exception 'permission required' using errcode = '42501'; end if;
  if t.state = 'cancelled' and t.cancelled_by = auth.uid() then return; end if;
  if t.state <> 'in_transit' then raise exception 'transfer already closed'; end if;
  if exists (select 1 from public.intershop_cash_settlements where transfer_id = t.id) then raise exception 'transfer already paid'; end if;
  for ln in select variant_id, quantity from public.stock_transfer_lines where transfer_id = t.id order by variant_id loop
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (t.source_warehouse_id, ln.variant_id, ln.quantity)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (t.company_id, t.source_shop_id, t.source_warehouse_id, ln.variant_id, 'transfer_in', ln.quantity, 'stock_transfer', t.id, auth.uid(), 'إلغاء التحويل رقم ' || t.number);
  end loop;
  update public.stock_transfers set state = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now() where id = t.id;
end;
$$;

-- Recorded by the shop that takes the cash (the sender): nobody can add money to another shop's drawer.
create or replace function public.record_transfer_payment(p_transfer_id uuid, p_amount numeric, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; paid numeric; new_id uuid; source_session uuid; destination_session uuid;
begin
  select * into t from public.stock_transfers where id = p_transfer_id for update;
  if not found or not public.user_has_shop_permission(t.source_shop_id, 'inventory.transfer') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.intershop_cash_settlements where request_id = p_request_id and transfer_id = t.id;
  if found then return new_id; end if;
  if t.state not in ('in_transit', 'received') then raise exception 'transfer already closed'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  select coalesce(sum(amount_lyd), 0) into paid from public.intershop_cash_settlements where transfer_id = t.id;
  if paid + p_amount > t.value_lyd then raise exception 'payment exceeds transfer value'; end if;
  select id into source_session from public.cash_sessions where shop_id = t.source_shop_id and state = 'open' for share;
  if not found then raise exception 'source session closed'; end if;
  select id into destination_session from public.cash_sessions where shop_id = t.destination_shop_id and state = 'open' for share;
  if not found then raise exception 'destination session closed'; end if;
  insert into public.intershop_cash_settlements(transfer_id, source_shop_id, destination_shop_id, source_cash_session_id, destination_cash_session_id, paid_by, paid_at, amount_lyd, request_id)
    values (t.id, t.source_shop_id, t.destination_shop_id, source_session, destination_session, auth.uid(), public.business_today(), p_amount, p_request_id) returning id into new_id;
  return new_id;
end;
$$;

-- Same as 005, except: the cash moved between shops is also listed on its own.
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
    'transfers_in', settled_in, 'transfers_out', settled_out,
    'expected_cash_lyd', cs.opening_cash_lyd + r.cash + settled_in - b.cash - e.cash - s.cash - settled_out,
    'expected_card_lyd', cs.opening_card_lyd + r.card - b.card - e.card - s.card,
    'expected_cash_usd', cs.opening_cash_usd - s.cash_usd, 'expected_card_usd', cs.opening_card_usd - s.card_usd);
end;
$$;

revoke all on function public.transfer_shops() from public, anon;
grant execute on function public.transfer_shops() to authenticated;
revoke all on function public.send_transfer(uuid,uuid,jsonb,numeric,text,uuid) from public, anon;
grant execute on function public.send_transfer(uuid,uuid,jsonb,numeric,text,uuid) to authenticated;
revoke all on function public.receive_transfer(uuid,jsonb,text) from public, anon;
grant execute on function public.receive_transfer(uuid,jsonb,text) to authenticated;
revoke all on function public.cancel_transfer(uuid) from public, anon;
grant execute on function public.cancel_transfer(uuid) to authenticated;
revoke all on function public.record_transfer_payment(uuid,numeric,uuid) from public, anon;
grant execute on function public.record_transfer_payment(uuid,numeric,uuid) to authenticated;

commit;
