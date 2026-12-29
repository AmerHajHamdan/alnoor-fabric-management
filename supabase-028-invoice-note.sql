-- 028: a note on the invoice, such as who will receive the order. Run once, after supabase-027-customer-from-sale.sql.
begin;

alter table public.invoices add column note text check (length(note) between 1 and 200);

-- The same sale as in 023, with the note. A page still open from before sends none.
drop function public.record_sale(uuid,uuid,jsonb,numeric,jsonb,numeric,uuid);
create or replace function public.record_sale(p_shop_id uuid, p_customer_id uuid, p_items jsonb, p_discount numeric, p_payments jsonb, p_expected_total numeric, p_request_id uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target record; sale record; ln record; pay record; session uuid; new_id uuid; new_number text;
  price numeric; subtotal numeric(12,2) := 0; total numeric(12,2); paid numeric := 0; sequence int;
  new_note text := nullif(trim(regexp_replace(p_note, '\s+', ' ', 'g')), '');
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid sale'; end if;
  if length(new_note) > 200 then raise exception 'invalid note'; end if;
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
  insert into public.invoices(id, shop_id, invoice_number, customer_id, cash_session_id, created_by, subtotal_lyd, discount_lyd, total_lyd, state, request_id, note)
    values (new_id, p_shop_id, new_number, p_customer_id, session, auth.uid(), 0, 0, 0, 'draft', p_request_id, new_note);

  -- Stock rows are always locked in the same order, so shops sharing a warehouse cannot block each other.
  for ln in select i.variant_id, sum(i.quantity) as quantity, bool_or(i.quantity is null or i.quantity <= 0) as bad,
      min(i.unit_price) as unit_price, count(distinct coalesce(i.unit_price, -1)) > 1 as mixed
    from jsonb_to_recordset(p_items) as i(variant_id uuid, quantity numeric, unit_price numeric) group by i.variant_id order by i.variant_id loop
    select p.code, p.name, pv.color_code, pv.color_name, pv.unit, pv.price_lyd into sale
      from public.product_variants pv join public.products p on p.id = pv.product_id
      where pv.id = ln.variant_id and p.company_id = target.company_id and pv.active and p.active;
    if not found then raise exception 'item is not active'; end if;
    if sale.price_lyd <= 0 then raise exception 'item has no price'; end if;
    if ln.bad or ln.quantity > 100000 or ln.quantity <> round(ln.quantity, case when sale.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    price := coalesce(ln.unit_price, sale.price_lyd);
    if price <> sale.price_lyd or ln.mixed then
      if ln.mixed or price <= 0 or price > 99999 or price <> round(price, 2) then raise exception 'invalid price'; end if;
      if not public.user_has_shop_permission(p_shop_id, 'sale.discount') then raise exception 'price change not allowed'; end if;
    end if;
    -- The goods in hand decide, not the recorded balance, so it may go below zero until the next count.
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (target.warehouse_id, ln.variant_id, -ln.quantity)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.invoice_lines(invoice_id, variant_id, product_code_snapshot, product_name_snapshot, color_code_snapshot, color_name_snapshot, unit, quantity, unit_price_lyd, line_total_lyd, list_price_lyd)
      values (new_id, ln.variant_id, sale.code, sale.name, sale.color_code, sale.color_name, sale.unit, ln.quantity, price, round(ln.quantity * price, 2), case when price <> sale.price_lyd then sale.price_lyd end);
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id)
      values (target.company_id, p_shop_id, target.warehouse_id, ln.variant_id, 'sale', -ln.quantity, 'invoice', new_id, auth.uid());
    subtotal := subtotal + round(ln.quantity * price, 2);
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

revoke all on function public.record_sale(uuid,uuid,jsonb,numeric,jsonb,numeric,uuid,text) from public, anon;
grant execute on function public.record_sale(uuid,uuid,jsonb,numeric,jsonb,numeric,uuid,text) to authenticated;

-- Corrects the note later; an empty one removes it. Nothing else on the invoice changes.
create function public.set_invoice_note(p_invoice_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare inv record; new_note text := nullif(trim(regexp_replace(p_note, '\s+', ' ', 'g')), '');
begin
  select i.shop_id, i.note, i.invoice_number, s.company_id into inv from public.invoices i join public.shops s on s.id = i.shop_id where i.id = p_invoice_id and i.kind = 'sale' and i.state = 'posted' for update of i;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if length(new_note) > 200 then raise exception 'invalid note'; end if;
  if new_note is not distinct from inv.note then return; end if;
  update public.invoices set note = new_note where id = p_invoice_id;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (inv.company_id, auth.uid(), 'invoices.update', 'invoices', p_invoice_id, jsonb_build_object('name', inv.invoice_number, 'note', inv.note), jsonb_build_object('name', inv.invoice_number, 'note', new_note));
end;
$$;
revoke all on function public.set_invoice_note(uuid,text) from public, anon;
grant execute on function public.set_invoice_note(uuid,text) to authenticated;

commit;
