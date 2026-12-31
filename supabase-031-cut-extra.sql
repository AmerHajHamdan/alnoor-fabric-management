-- 031: the extra length given at every cut (زيادة القص). It leaves the stock, is never priced, and shows only in the reports.
-- Run once, after supabase-030-item-shops.sql.
begin;

-- In metres; 0.1 is 10 cm, the finest step the stock keeps.
alter table public.shops add column cut_extra numeric(3,1) not null default 0.1 check (cut_extra between 0 and 1);
alter table public.invoice_lines add column cut_extra numeric(4,1) not null default 0 check (cut_extra between 0 and 20);

-- Same as 028, plus the extra: an item sent without it (an older page) takes the shop's usual one.
create or replace function public.record_sale(p_shop_id uuid, p_customer_id uuid, p_items jsonb, p_discount numeric, p_payments jsonb, p_expected_total numeric, p_request_id uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target record; sale record; ln record; pay record; session uuid; new_id uuid; new_number text;
  price numeric; extra numeric; subtotal numeric(12,2) := 0; total numeric(12,2); paid numeric := 0; sequence int;
  new_note text := nullif(trim(regexp_replace(p_note, '\s+', ' ', 'g')), '');
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid sale'; end if;
  if length(new_note) > 200 then raise exception 'invalid note'; end if;
  -- One sale at a time per shop keeps invoice numbers in order.
  select company_id, warehouse_id, invoice_prefix, cut_extra into target from public.shops where id = p_shop_id and active for no key update;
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
      min(i.unit_price) as unit_price, sum(coalesce(i.cut_extra, target.cut_extra)) as cut_extra, count(distinct coalesce(i.unit_price, -1)) > 1 as mixed
    from jsonb_to_recordset(p_items) as i(variant_id uuid, quantity numeric, unit_price numeric, cut_extra numeric) group by i.variant_id order by i.variant_id loop
    select p.code, p.name, pv.color_code, pv.color_name, pv.unit, pv.price_lyd into sale
      from public.product_variants pv join public.products p on p.id = pv.product_id
      where pv.id = ln.variant_id and p.company_id = target.company_id and pv.active and p.active;
    if not found then raise exception 'item is not active'; end if;
    if sale.price_lyd <= 0 then raise exception 'item has no price'; end if;
    if ln.bad or ln.quantity > 100000 or ln.quantity <> round(ln.quantity, case when sale.unit = 'piece' then 0 else 1 end) then raise exception 'invalid quantity'; end if;
    -- Given to the customer at the cut: it leaves the stock and is never priced. Pieces are not cut.
    extra := case when sale.unit = 'meter' then ln.cut_extra else 0 end;
    if extra < 0 or extra > 20 or extra <> round(extra, 1) then raise exception 'invalid cut extra'; end if;
    price := coalesce(ln.unit_price, sale.price_lyd);
    if price <> sale.price_lyd or ln.mixed then
      if ln.mixed or price <= 0 or price > 99999 or price <> round(price, 2) then raise exception 'invalid price'; end if;
      if not public.user_has_shop_permission(p_shop_id, 'sale.discount') then raise exception 'price change not allowed'; end if;
    end if;
    -- The goods in hand decide, not the recorded balance, so it may go below zero until the next count.
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (target.warehouse_id, ln.variant_id, -ln.quantity - extra)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.invoice_lines(invoice_id, variant_id, product_code_snapshot, product_name_snapshot, color_code_snapshot, color_name_snapshot, unit, quantity, unit_price_lyd, line_total_lyd, list_price_lyd, cut_extra)
      values (new_id, ln.variant_id, sale.code, sale.name, sale.color_code, sale.color_name, sale.unit, ln.quantity, price, round(ln.quantity * price, 2), case when price <> sale.price_lyd then sale.price_lyd end, extra);
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (target.company_id, p_shop_id, target.warehouse_id, ln.variant_id, 'sale', -ln.quantity - extra, 'invoice', new_id, auth.uid(), case when extra > 0 then 'منها زيادة القص ' || extra::numeric(4,1) || ' متر' end);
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

-- Same as 029, plus cut_extra inside p_supply. An older page does not send it: it stays as it is.
create or replace function public.save_shop(p_id uuid, p_name text, p_city text, p_warehouse_id uuid, p_prefix text, p_active boolean, p_supply jsonb default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; old public.shops%rowtype; saved uuid; prefix text := upper(trim(p_prefix)); supplier uuid; own_only boolean; extra numeric;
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
  if supplier is not null and (supplier = p_id or not exists (select 1 from public.shops where id = supplier and company_id = company and warehouse_id <> p_warehouse_id)) then raise exception 'invalid supplier shop'; end if;
  if exists (select 1 from public.shops where supplied_by_shop_id = p_id and warehouse_id = p_warehouse_id) then raise exception 'invalid supplier shop'; end if;
  if p_id is null then
    insert into public.shops(company_id, warehouse_id, name, city, invoice_prefix, active, supplied_by_shop_id, own_stock_only, cut_extra) values (company, p_warehouse_id, trim(p_name), trim(p_city), prefix, p_active, supplier, own_only, extra) returning id into saved;
    return saved;
  end if;
  if old.active and not p_active and exists (select 1 from public.cash_sessions where shop_id = p_id and state = 'open') then raise exception 'shop drawer open'; end if;
  if (old.warehouse_id <> p_warehouse_id or (old.active and not p_active))
    and exists (select 1 from public.stock_transfers where state = 'in_transit' and p_id in (source_shop_id, destination_shop_id)) then raise exception 'shop has transfers'; end if;
  update public.shops set name = trim(p_name), city = trim(p_city), warehouse_id = p_warehouse_id, invoice_prefix = prefix, active = p_active,
    supplied_by_shop_id = supplier, own_stock_only = own_only, cut_extra = extra where id = p_id;
  return p_id;
end;
$$;

-- What was given at the cuts in a period. A return brings back the metres sold, so the extra stays counted.
-- Costs are only for shops whose profit the user may see; cost null means not visible.
create function public.cut_extra_report(p_shop_ids uuid[], p_from date, p_to date, p_variant_ids uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid; picked uuid[] := nullif(p_variant_ids, '{}'); priced uuid[] := '{}';
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null
    or p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > date '2100-01-01' then raise exception 'invalid report'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'reports.view') then raise exception 'permission required' using errcode = '42501'; end if;
    if public.user_has_shop_permission(shop, 'profit.view') then priced := priced || shop; end if;
  end loop;
  return (with cuts as (
    select i.shop_id, i.created_by, l.variant_id, l.quantity, l.cut_extra as extra, case when i.shop_id = any(priced) then c.cost_lyd * l.cut_extra end as cost,
      i.shop_id = any(priced) and c.cost_lyd is null as unpriced
    from public.invoices i join public.invoice_lines l on l.invoice_id = i.id left join public.invoice_line_costs c on c.invoice_line_id = l.id
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and i.sale_date between p_from and p_to and l.cut_extra > 0 and (picked is null or l.variant_id = any(picked))
  )
  select jsonb_build_object('costs', cardinality(priced) = cardinality(p_shop_ids),
    'lines', count(*), 'sold', coalesce(sum(quantity), 0), 'extra', coalesce(sum(extra), 0), 'cost', round(coalesce(sum(cost), 0), 2), 'unpriced', coalesce(sum(extra) filter (where unpriced), 0),
    'shops', (select coalesce(jsonb_agg(to_jsonb(t) order by t.extra desc, t.shop_id), '[]') from (select shop_id, count(*) as lines, sum(quantity) as sold, sum(extra) as extra, round(sum(cost), 2) as cost from cuts group by shop_id) t),
    'products', (select coalesce(jsonb_agg(to_jsonb(t) order by t.extra desc, t.code), '[]') from (select p.id, p.code, p.name, count(*) as lines, sum(quantity) as sold, sum(extra) as extra, round(sum(cost), 2) as cost
      from cuts join public.product_variants v on v.id = cuts.variant_id join public.products p on p.id = v.product_id group by p.id, p.code, p.name) t),
    'sellers', (select coalesce(jsonb_agg(to_jsonb(t) order by t.extra desc, t.user_id), '[]') from (select created_by as user_id, count(*) as lines, sum(quantity) as sold, sum(extra) as extra, round(sum(cost), 2) as cost from cuts group by created_by) t)
  ) from cuts);
end;
$$;
revoke all on function public.cut_extra_report(uuid[],date,date,uuid[]) from public, anon;
grant execute on function public.cut_extra_report(uuid[],date,date,uuid[]) to authenticated;

commit;
