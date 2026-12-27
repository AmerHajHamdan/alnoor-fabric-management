-- 017: money a customer leaves with the shop before buying. Run once, after supabase-016-launch.sql.
-- The money enters the drawer on the day it is left and is then the customer's balance, not a sale. Using it pays an
-- invoice with the method 'deposit', which touches no drawer. The balance is always worked out from the entries.
begin;

create table public.customer_deposits (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  customer_id uuid not null references public.customers(id),
  kind text not null check (kind in ('deposit','withdrawal')),
  amount_lyd numeric(12,2) not null check (amount_lyd > 0),
  method text not null check (method in ('cash','card','bank_transfer')),
  note text check (char_length(note) <= 300),
  cash_session_id uuid not null references public.cash_sessions(id),
  entry_date date not null default public.business_today(),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  request_id uuid not null unique
);
create index customer_deposits_customer_idx on public.customer_deposits(customer_id);
create index customer_deposits_shop_date_idx on public.customer_deposits(shop_id, entry_date);
create index customer_deposits_session_idx on public.customer_deposits(cash_session_id);
alter table public.customer_deposits enable row level security;
create policy customer_deposits_read on public.customer_deposits for select to authenticated using (public.user_has_shop_access(shop_id));
revoke all on public.customer_deposits from public, anon, authenticated;
grant select on public.customer_deposits to authenticated;

alter table public.customer_payments drop constraint customer_payments_method_check,
  add constraint customer_payments_method_check check (method in ('cash','card','bank_transfer','deposit'));
alter table public.return_requests drop constraint return_requests_refund_method_check,
  add constraint return_requests_refund_method_check check (refund_method in ('cash','card','bank_transfer','deposit'));

-- Internal: what is left of the customer's money.
create or replace function public.customer_deposit_balance(p_customer_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select (select coalesce(sum(case kind when 'deposit' then amount_lyd else -amount_lyd end), 0) from public.customer_deposits where customer_id = p_customer_id)
    - (select coalesce(sum(p.amount_lyd), 0) from public.invoices i join public.customer_payments p on p.invoice_id = i.id where i.customer_id = p_customer_id and p.method = 'deposit')
    + (select coalesce(sum(r.refund_lyd), 0) from public.invoices i join public.return_requests r on r.invoice_id = i.id where i.customer_id = p_customer_id and r.refund_method = 'deposit' and r.state = 'completed')
$$;

-- Internal: two devices cannot spend the same money, because the second waits here for the first.
create or replace function public.require_customer_deposit(p_customer_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_customer_id is null then raise exception 'customer required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('deposit:' || p_customer_id, 0));
  if p_amount > public.customer_deposit_balance(p_customer_id) then raise exception 'deposit too low'; end if;
end;
$$;

-- Balances above zero, as {"customer id": amount}.
create or replace function public.customer_deposit_balances(p_shop_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid;
begin
  foreach shop in array coalesce(p_shop_ids, '{}') loop
    if shop is null or not public.user_has_shop_access(shop) then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  return (select coalesce(jsonb_object_agg(id, balance), '{}') from (
    select c.id, public.customer_deposit_balance(c.id) as balance from public.customers c where c.shop_id = any(p_shop_ids) and (
      exists (select 1 from public.customer_deposits d where d.customer_id = c.id)
      or exists (select 1 from public.invoices i join public.return_requests r on r.invoice_id = i.id where i.customer_id = c.id and r.refund_method = 'deposit' and r.state = 'completed'))) t where balance > 0);
end;
$$;

-- Whoever collects may take a deposit. Handing money back needs whoever may approve returns.
create or replace function public.record_customer_deposit(p_customer_id uuid, p_kind text, p_amount numeric, p_method text, p_note text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare who public.customers%rowtype; session uuid; new_id uuid;
begin
  select * into who from public.customers where id = p_customer_id;
  if p_kind is null or p_kind not in ('deposit','withdrawal') then raise exception 'invalid payment'; end if;
  if who.id is null or not public.user_has_shop_permission(who.shop_id, case p_kind when 'deposit' then 'invoice.collect' else 'return.approve' end) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.customer_deposits where request_id = p_request_id and customer_id = who.id;
  if found then return new_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 9999999 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if p_kind = 'deposit' and who.archived_at is not null then raise exception 'customer not in shop'; end if;
  session := public.require_open_session(who.shop_id);
  if p_kind = 'withdrawal' then perform public.require_customer_deposit(who.id, p_amount); end if;
  insert into public.customer_deposits(shop_id, customer_id, kind, amount_lyd, method, note, cash_session_id, created_by, request_id)
    values (who.shop_id, who.id, p_kind, p_amount, p_method, nullif(left(trim(p_note), 300), ''), session, auth.uid(), p_request_id) returning id into new_id;
  return new_id;
end;
$$;

-- Same as 004, except: a payment may come from the customer's deposit.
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
    if pay.method is null or pay.method not in ('cash','card','bank_transfer','deposit') or pay.amount is null or pay.amount <= 0 or pay.amount > total or pay.amount <> round(pay.amount, 2) then raise exception 'invalid payment'; end if;
    if pay.method = 'deposit' then perform public.require_customer_deposit(p_customer_id, pay.amount); end if;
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

-- Same as 014, except: a payment may come from the customer's deposit.
create or replace function public.record_collection(p_invoice_id uuid, p_amount numeric, p_method text, p_request_id uuid, p_discount numeric default 0)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; session uuid; paid numeric; new_id uuid;
begin
  select * into inv from public.invoices where id = p_invoice_id and state = 'posted' for update;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.customer_payments where request_id = p_request_id and invoice_id = inv.id;
  if found then return new_id; end if;
  session := public.require_open_session(inv.shop_id);
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer','deposit') then raise exception 'invalid payment'; end if;
  if p_discount is null or not p_discount >= 0 or p_discount > 99999999 or p_discount <> round(p_discount, 2) then raise exception 'invalid amount'; end if;
  if p_discount > 0 then
    if not public.user_has_shop_permission(inv.shop_id, 'sale.discount') then raise exception 'discount not allowed'; end if;
    -- Goods already returned were valued at the old total, and a lower one would no longer add up.
    if exists (select 1 from public.return_requests where invoice_id = inv.id and state in ('pending', 'completed')) then raise exception 'discount after return'; end if;
  end if;
  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  if paid - inv.refunded_lyd + p_amount + p_discount > inv.total_lyd - inv.returned_lyd then raise exception 'payment exceeds balance'; end if;
  if p_method = 'deposit' then perform public.require_customer_deposit(inv.customer_id, p_amount); end if;
  insert into public.customer_payments(invoice_id, shop_id, cash_session_id, received_by, amount_lyd, method, request_id, discount_lyd)
    values (inv.id, inv.shop_id, session, auth.uid(), p_amount, p_method, p_request_id, p_discount) returning id into new_id;
  if p_discount > 0 then update public.invoices set discount_lyd = discount_lyd + p_discount, total_lyd = total_lyd - p_discount where id = inv.id; end if;
  return new_id;
end;
$$;

-- Same as 005, except: the refund may stay with the shop as the customer's deposit.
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
  if p_refund_method is null or p_refund_method not in ('cash','card','bank_transfer','deposit') or (p_refund_method = 'deposit' and inv.customer_id is null) then raise exception 'invalid payment'; end if;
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

-- Same as 005, except: the refund may stay with the shop as the customer's deposit.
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
    if p_refund_method is null or p_refund_method not in ('cash','card','bank_transfer','deposit') or (p_refund_method = 'deposit' and inv.customer_id is null) then raise exception 'invalid payment'; end if;
    -- Money kept as the customer's deposit does not leave the drawer.
    if p_refund_method <> 'deposit' then
      select id into session from public.cash_sessions where shop_id = inv.shop_id and state = 'open' for share;
      if not found then raise exception 'no open session'; end if;
    end if;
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

-- Same as 006, except: deposits taken and handed back are listed on their own and count in the drawer.
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; r record; e record; s record; b record; d record; settled_in numeric; settled_out numeric;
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
    'expected_cash_lyd', cs.opening_cash_lyd + r.cash + d.cash - d.cash_out + settled_in - b.cash - e.cash - s.cash - settled_out,
    'expected_card_lyd', cs.opening_card_lyd + r.card + d.card - d.card_out - b.card - e.card - s.card,
    'expected_cash_usd', cs.opening_cash_usd - s.cash_usd, 'expected_card_usd', cs.opening_card_usd - s.card_usd);
end;
$$;

-- Same as 007, except: deposits by bank transfer also enter the bank side.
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
  to_bank := p_counted_card_lyd + (t->>'bank_in')::numeric - (t->>'bank_expenses')::numeric - (t->>'bank_refunds')::numeric
    + (t->>'bank_deposits')::numeric - (t->>'bank_deposits_out')::numeric;
  insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, created_by)
    select cs.shop_id, x.account, x.amount, 'session_close', cs.id, auth.uid() from (values ('cash', to_cash), ('bank', to_bank)) as x(account, amount) where x.amount <> 0;
  return t || jsonb_build_object('cash_difference_lyd', cs.difference_lyd, 'card_difference_lyd', cs.card_difference_lyd, 'to_treasury_cash', to_cash, 'to_treasury_bank', to_bank);
end;
$$;

-- Same as 008, except: money counts as received on the day it is left, not again when it is used.
create or replace function public.sales_report(p_shop_ids uuid[], p_from date, p_to date, p_variant_ids uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid; picked uuid[] := nullif(p_variant_ids, '{}'); result jsonb; money jsonb;
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null then raise exception 'invalid report'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'reports.view') then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  if p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > date '2100-01-01' then raise exception 'invalid report'; end if;

  with sold as (
    select i.id as invoice_id, i.shop_id, i.sale_date as day, i.created_by as seller, l.variant_id, l.quantity as sold_qty, 0::numeric as returned_qty,
      l.line_total_lyd as gross, coalesce(l.line_total_lyd * i.total_lyd / nullif(i.subtotal_lyd, 0), 0) as sold, 0::numeric as returned
    from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and i.sale_date between p_from and p_to
  ), back as (
    select r.id, r.shop_id, r.completed_on, r.value_lyd, i.created_by, l.variant_id, x.quantity, round(l.line_total_lyd * x.quantity / l.quantity, 2) as gross
    from public.return_requests r join public.invoices i on i.id = r.invoice_id join public.return_lines x on x.return_id = r.id join public.invoice_lines l on l.id = x.invoice_line_id
    where r.shop_id = any(p_shop_ids) and r.state = 'completed' and r.completed_on between p_from and p_to
  ), moves as (
    select * from sold
    union all
    select null::uuid, shop_id, completed_on, created_by, variant_id, 0, quantity, 0, 0, coalesce(value_lyd * gross / nullif(sum(gross) over (partition by id), 0), 0) from back
  ), m as (select * from moves where picked is null or variant_id = any(picked))
  select jsonb_build_object(
    'sales', (select jsonb_build_object('invoices', count(distinct invoice_id), 'gross', round(coalesce(sum(gross), 0), 2), 'sold', round(coalesce(sum(sold), 0), 2), 'returned', round(coalesce(sum(returned), 0), 2)) from m),
    'items', (select coalesce(jsonb_agg(to_jsonb(t) order by t.sold - t.returned desc, t.code, t.color_code), '[]') from (
      select m.variant_id, p.code, p.name, v.color_code, v.color_name, v.unit, sum(sold_qty) as sold_qty, sum(returned_qty) as returned_qty, round(sum(sold), 2) as sold, round(sum(returned), 2) as returned
      from m join public.product_variants v on v.id = m.variant_id join public.products p on p.id = v.product_id group by m.variant_id, p.code, p.name, v.color_code, v.color_name, v.unit) t),
    'days', (select coalesce(jsonb_agg(to_jsonb(t) order by t.day), '[]') from (select day, count(distinct invoice_id) as invoices, round(sum(sold), 2) as sold, round(sum(returned), 2) as returned from m group by day) t),
    'shops', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from (select shop_id, count(distinct invoice_id) as invoices, round(sum(sold), 2) as sold, round(sum(returned), 2) as returned from m group by shop_id) t),
    'sellers', (select coalesce(jsonb_agg(to_jsonb(t) order by t.sold - t.returned desc, t.user_id), '[]') from (select seller as user_id, count(distinct invoice_id) as invoices, round(sum(sold), 2) as sold, round(sum(returned), 2) as returned from m group by seller) t)
  ) into result;
  if picked is not null then return result; end if;

  select jsonb_build_object(
    'received', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to and method <> 'deposit' group by method) t),
    'deposited', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_deposits where shop_id = any(p_shop_ids) and entry_date between p_from and p_to and kind = 'deposit' group by method) t),
    'deposits_returned', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_deposits where shop_id = any(p_shop_ids) and entry_date between p_from and p_to and kind = 'withdrawal' group by method) t),
    'refunded', (select coalesce(jsonb_object_agg(refund_method, total), '{}') from (select refund_method, sum(refund_lyd) as total from public.return_requests
      where shop_id = any(p_shop_ids) and state = 'completed' and completed_on between p_from and p_to and refund_lyd > 0 and refund_method <> 'deposit' group by refund_method) t),
    'spent', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.expenses where shop_id = any(p_shop_ids) and expense_date between p_from and p_to group by method) t),
    'expenses', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.category), '[]') from (select c.name as category, count(*) as entries, sum(e.amount_lyd) as total
      from public.expenses e left join public.expense_categories c on c.id = e.category_id where e.shop_id = any(p_shop_ids) and e.expense_date between p_from and p_to group by c.name) t),
    'collectors', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.user_id), '[]') from (select user_id, sum(amount) as total from (
        select received_by as user_id, amount_lyd as amount from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to and method <> 'deposit'
        union all select created_by, amount_lyd from public.customer_deposits where shop_id = any(p_shop_ids) and entry_date between p_from and p_to and kind = 'deposit') x group by user_id) t),
    'transfers_in', (select coalesce(sum(amount_lyd), 0) from public.intershop_cash_settlements where source_shop_id = any(p_shop_ids) and paid_at between p_from and p_to),
    'transfers_out', (select coalesce(sum(amount_lyd), 0) from public.intershop_cash_settlements where destination_shop_id = any(p_shop_ids) and paid_at between p_from and p_to),
    -- Shortages and surpluses are kept apart so that one cannot hide the other.
    'drawers', (select jsonb_build_object('closed', count(*),
        'short', coalesce(sum(least(difference_lyd, 0) + least(card_difference_lyd, 0)), 0), 'over', coalesce(sum(greatest(difference_lyd, 0) + greatest(card_difference_lyd, 0)), 0))
      from public.cash_sessions where shop_id = any(p_shop_ids) and state = 'closed' and (closed_at at time zone 'Africa/Tripoli')::date between p_from and p_to),
    -- Held for customers today, whatever the period.
    'deposits_held', (select coalesce(sum(public.customer_deposit_balance(c.id)), 0) from public.customers c
      where c.id in (select customer_id from public.customer_deposits where shop_id = any(p_shop_ids)
        union select i.customer_id from public.return_requests r join public.invoices i on i.id = r.invoice_id where r.shop_id = any(p_shop_ids) and r.refund_method = 'deposit' and r.state = 'completed')),
    -- Owed today, whatever the period.
    'owed', (select coalesce(sum(greatest(i.total_lyd - i.returned_lyd - coalesce(p.paid, 0) + i.refunded_lyd, 0)), 0) from public.invoices i
      left join (select invoice_id, sum(amount_lyd) as paid from public.customer_payments where shop_id = any(p_shop_ids) group by invoice_id) p on p.invoice_id = i.id
      where i.shop_id = any(p_shop_ids) and i.state = 'posted')
  ) into money;
  return result || money;
end;
$$;

revoke all on function public.customer_deposit_balance(uuid) from public, anon, authenticated;
revoke all on function public.require_customer_deposit(uuid,numeric) from public, anon, authenticated;
revoke all on function public.customer_deposit_balances(uuid[]) from public, anon;
grant execute on function public.customer_deposit_balances(uuid[]) to authenticated;
revoke all on function public.record_customer_deposit(uuid,text,numeric,text,text,uuid) from public, anon;
grant execute on function public.record_customer_deposit(uuid,text,numeric,text,text,uuid) to authenticated;

commit;
