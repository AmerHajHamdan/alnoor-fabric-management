-- 029: a shop with its own stock that comes only from another shop (Hidaya from Hamda). Run once, after supabase-028.
-- supplied_by_shop_id: goods enter only by transfers from that shop, at once and without a price.
-- own_stock_only: employees who work only in such shops see no other warehouse, neither its name nor its stock.
begin;

alter table public.shops
  add column supplied_by_shop_id uuid references public.shops(id),
  add column own_stock_only boolean not null default false,
  add constraint shops_supplier_other check (supplied_by_shop_id <> id);
alter table public.stock_transfers add column at_once boolean not null default false;

-- The warehouses whose stock the signed-in employee may see. Management sees them all.
create or replace function public.visible_warehouses()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select w.id from public.warehouses w where public.user_has_company_access(w.company_id)
    or (public.user_works_for_company(w.company_id) and (public.user_uses_warehouse(w.id) or exists (
      select 1 from public.shop_memberships sm join public.shops s on s.id = sm.shop_id
      where sm.user_id = auth.uid() and sm.active and s.company_id = w.company_id and not s.own_stock_only)))
$$;
revoke all on function public.visible_warehouses() from public, anon;
grant execute on function public.visible_warehouses() to authenticated;
alter policy warehouses_read on public.warehouses using (id in (select public.visible_warehouses()));
alter policy stock_company_read on public.stock_levels using (warehouse_id in (select public.visible_warehouses()));

-- As before, plus the shop each one is supplied by.
create or replace function public.transfer_shops()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'active', s.active, 'warehouse_id', s.warehouse_id, 'warehouse_name', w.name, 'supplied_by', s.supplied_by_shop_id) order by s.name, s.id), '[]')
  from public.shops s join public.warehouses w on w.id = s.warehouse_id
  where public.user_works_for_company(s.company_id)
$$;

-- As in 006, except: goods for a supplied shop come from its own supplier only, free, and arrive at once.
create or replace function public.send_transfer(p_source_shop_id uuid, p_destination_shop_id uuid, p_items jsonb, p_value numeric, p_note text, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare src public.shops%rowtype; dst public.shops%rowtype; it record; new_id uuid; new_number bigint; own boolean;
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
  if dst.supplied_by_shop_id <> src.id then raise exception 'other supplier'; end if;
  own := dst.supplied_by_shop_id is not null;
  if p_value is null or p_value < 0 or p_value > 9999999 or p_value <> round(p_value, 2)
    or (p_value > 0 and (own or src.supplied_by_shop_id = dst.id)) then raise exception 'invalid amount'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then raise exception 'invalid transfer'; end if;

  insert into public.stock_transfers(company_id, source_shop_id, destination_shop_id, source_warehouse_id, destination_warehouse_id, state, created_by, sent_by, sent_at, value_lyd, note, request_id, at_once)
    values (src.company_id, src.id, dst.id, src.warehouse_id, dst.warehouse_id, 'in_transit', auth.uid(), auth.uid(), now(), p_value, nullif(left(trim(p_note), 500), ''), p_request_id, own)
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
  if own then
    for it in select variant_id, quantity from public.stock_transfer_lines where transfer_id = new_id order by variant_id loop
      insert into public.stock_levels(warehouse_id, variant_id, quantity) values (dst.warehouse_id, it.variant_id, it.quantity)
        on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
      insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
        values (dst.company_id, dst.id, dst.warehouse_id, it.variant_id, 'transfer_in', it.quantity, 'stock_transfer', new_id, auth.uid(), 'تحويل رقم ' || new_number || ' من ' || src.name);
    end loop;
    update public.stock_transfer_lines set received_quantity = quantity where transfer_id = new_id;
    update public.stock_transfers set state = 'received', received_by = auth.uid(), received_at = now() where id = new_id;
  end if;
  return jsonb_build_object('id', new_id, 'number', new_number);
end;
$$;

-- As in 006, except: a transfer that arrived at once can be taken back for 24 hours, while the goods are still there.
create or replace function public.cancel_transfer(p_transfer_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; ln record;
begin
  select * into t from public.stock_transfers where id = p_transfer_id for update;
  if not found or not public.user_has_shop_permission(t.source_shop_id, 'inventory.transfer') then raise exception 'permission required' using errcode = '42501'; end if;
  if t.state = 'cancelled' and t.cancelled_by = auth.uid() then return; end if;
  if t.state <> 'in_transit' and not (t.state = 'received' and t.at_once and t.sent_at > now() - interval '24 hours') then raise exception 'transfer already closed'; end if;
  if exists (select 1 from public.intershop_cash_settlements where transfer_id = t.id) then raise exception 'transfer already paid'; end if;
  for ln in select variant_id, quantity from public.stock_transfer_lines where transfer_id = t.id order by variant_id loop
    if t.state = 'received' then
      update public.stock_levels set quantity = quantity - ln.quantity, updated_at = now()
        where warehouse_id = t.destination_warehouse_id and variant_id = ln.variant_id and quantity >= ln.quantity;
      if not found then raise exception 'destination stock changed'; end if;
      insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
        values (t.company_id, t.destination_shop_id, t.destination_warehouse_id, ln.variant_id, 'transfer_out', -ln.quantity, 'stock_transfer', t.id, auth.uid(), 'إلغاء التحويل رقم ' || t.number);
    end if;
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (t.source_warehouse_id, ln.variant_id, ln.quantity)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (t.company_id, t.source_shop_id, t.source_warehouse_id, ln.variant_id, 'transfer_in', ln.quantity, 'stock_transfer', t.id, auth.uid(), 'إلغاء التحويل رقم ' || t.number);
  end loop;
  update public.stock_transfers set state = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now() where id = t.id;
end;
$$;

-- As in 003, except: new goods reach a supplied shop by transfer only. Counts are still allowed.
create or replace function public.record_stock_entry(p_shop_id uuid, p_variant_id uuid, p_kind text, p_quantity numeric, p_expected numeric, p_reason text, p_request_id uuid)
returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare target record; item record; balance numeric(14,1); change numeric(14,1);
begin
  if not public.user_has_shop_permission(p_shop_id, 'inventory.adjust') then raise exception 'stock entry permission required' using errcode = '42501'; end if;
  select s.company_id, s.warehouse_id, s.supplied_by_shop_id into target from public.shops s where s.id = p_shop_id and s.active;
  if not found then raise exception 'shop is not active'; end if;
  select pv.unit, pv.active and p.active as active into item from public.product_variants pv join public.products p on p.id = pv.product_id
    where pv.id = p_variant_id and p.company_id = target.company_id;
  if not found then raise exception 'unknown item colour'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('receipt','count') then raise exception 'invalid stock entry'; end if;
  -- The repeat of an entry saved before the setting changed still gets its answer below.
  if p_kind = 'receipt' and target.supplied_by_shop_id is not null and not exists (select 1 from public.stock_movements where reference_id = p_request_id) then raise exception 'supplied by transfer'; end if;
  if p_quantity is null or p_quantity < 0 or p_quantity > 1000000 or p_quantity <> round(p_quantity, case when item.unit = 'piece' then 0 else 1 end)
    or (p_kind = 'receipt' and p_quantity = 0) then raise exception 'invalid quantity'; end if;
  if p_kind = 'receipt' and not item.active then raise exception 'item is not active'; end if;
  if p_kind = 'count' and nullif(trim(p_reason), '') is null then raise exception 'count reason required'; end if;

  insert into public.stock_levels(warehouse_id, variant_id) values (target.warehouse_id, p_variant_id) on conflict do nothing;
  select quantity into balance from public.stock_levels where warehouse_id = target.warehouse_id and variant_id = p_variant_id for update;
  if exists (select 1 from public.stock_movements where reference_id = p_request_id and reference_type in ('stock_receipt','stock_count')) then return balance; end if;
  if p_kind = 'count' and p_expected is distinct from balance then raise exception 'stock changed since it was read'; end if;

  change := case when p_kind = 'receipt' then p_quantity else p_quantity - balance end;
  if change = 0 then return balance; end if;
  update public.stock_levels set quantity = quantity + change, updated_at = now()
    where warehouse_id = target.warehouse_id and variant_id = p_variant_id returning quantity into balance;
  insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
    values (target.company_id, p_shop_id, target.warehouse_id, p_variant_id, case when p_kind = 'receipt' then 'receipt' else 'adjustment' end,
      change, 'stock_' || p_kind, p_request_id, auth.uid(), nullif(trim(p_reason), ''));
  return balance;
end;
$$;

-- As in 012, plus the two settings.
drop function public.save_shop(uuid,text,text,uuid,text,boolean);
create or replace function public.save_shop(p_id uuid, p_name text, p_city text, p_warehouse_id uuid, p_prefix text, p_active boolean, p_supply jsonb default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; old public.shops%rowtype; saved uuid; prefix text := upper(trim(p_prefix)); supplier uuid; own_only boolean;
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
  if supplier is not null and (supplier = p_id or not exists (select 1 from public.shops where id = supplier and company_id = company and warehouse_id <> p_warehouse_id)) then raise exception 'invalid supplier shop'; end if;
  if exists (select 1 from public.shops where supplied_by_shop_id = p_id and warehouse_id = p_warehouse_id) then raise exception 'invalid supplier shop'; end if;
  if p_id is null then
    insert into public.shops(company_id, warehouse_id, name, city, invoice_prefix, active, supplied_by_shop_id, own_stock_only) values (company, p_warehouse_id, trim(p_name), trim(p_city), prefix, p_active, supplier, own_only) returning id into saved;
    return saved;
  end if;
  if old.active and not p_active and exists (select 1 from public.cash_sessions where shop_id = p_id and state = 'open') then raise exception 'shop drawer open'; end if;
  if (old.warehouse_id <> p_warehouse_id or (old.active and not p_active))
    and exists (select 1 from public.stock_transfers where state = 'in_transit' and p_id in (source_shop_id, destination_shop_id)) then raise exception 'shop has transfers'; end if;
  update public.shops set name = trim(p_name), city = trim(p_city), warehouse_id = p_warehouse_id, invoice_prefix = prefix, active = p_active,
    supplied_by_shop_id = supplier, own_stock_only = own_only where id = p_id;
  return p_id;
end;
$$;
revoke all on function public.save_shop(uuid,text,text,uuid,text,boolean,jsonb) from public, anon;
grant execute on function public.save_shop(uuid,text,text,uuid,text,boolean,jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
