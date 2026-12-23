-- 003: items, colours and stock. Run once, after supabase-002-employee-access.sql.
-- Management defines items and prices. Management and shop managers enter quantities.
begin;

-- Every active employee may look up items and quantities in all company warehouses.
create or replace function public.user_works_for_company(target_company_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public.user_has_company_access(target_company_id) or (
    not public.user_is_deactivated_employee() and exists (
      select 1 from public.shop_memberships sm join public.shops s on s.id = sm.shop_id
      where sm.user_id = auth.uid() and sm.active and s.company_id = target_company_id))
$$;

alter policy warehouses_read on public.warehouses using (public.user_works_for_company(company_id));
alter policy products_company_read on public.products using (public.user_works_for_company(company_id));
alter policy variants_company_read on public.product_variants
  using (exists (select 1 from public.products p where p.id = product_id and public.user_works_for_company(p.company_id)));
alter policy stock_company_read on public.stock_levels
  using (exists (select 1 from public.warehouses w where w.id = warehouse_id and public.user_works_for_company(w.company_id)));
-- Shops sharing a warehouse see all of its movements, otherwise its balance cannot be explained.
alter policy stock_movements_read on public.stock_movements
  using (public.user_has_shop_access(shop_id) or public.user_uses_warehouse(warehouse_id));

-- An item's company and a colour's item and unit are fixed: recorded quantities depend on them.
revoke update on public.products, public.product_variants from authenticated;
grant update (code, name, active) on public.products to authenticated;
grant update (color_code, color_name, price_lyd, active) on public.product_variants to authenticated;

-- Same as 002, plus inventory.adjust for management. Shop managers and assistants
-- already receive it from their role; an override can grant or refuse it.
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
        when sm.role = 'cashier' then permission_code in ('pos.sell','invoice.collect','cash.open','cash.close','expense.create')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

alter table public.stock_movements drop constraint stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check
  check (movement_type in ('sale','return','transfer_out','transfer_in','adjustment','receipt'));
create unique index stock_movements_entry_once_idx on public.stock_movements(reference_id)
  where reference_type in ('stock_receipt','stock_count');
create index stock_movements_variant_date_idx on public.stock_movements(variant_id, created_at desc);

-- The only way to enter quantities. 'receipt' adds goods; 'count' sets the counted balance.
-- p_expected is the balance the user saw: a count is refused if stock moved meanwhile.
-- p_request_id makes a repeated send of the same entry harmless.
create or replace function public.record_stock_entry(p_shop_id uuid, p_variant_id uuid, p_kind text, p_quantity numeric, p_expected numeric, p_reason text, p_request_id uuid)
returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare target record; item record; balance numeric(14,1); change numeric(14,1);
begin
  if not public.user_has_shop_permission(p_shop_id, 'inventory.adjust') then raise exception 'stock entry permission required' using errcode = '42501'; end if;
  select s.company_id, s.warehouse_id into target from public.shops s where s.id = p_shop_id and s.active;
  if not found then raise exception 'shop is not active'; end if;
  select pv.unit, pv.active and p.active as active into item from public.product_variants pv join public.products p on p.id = pv.product_id
    where pv.id = p_variant_id and p.company_id = target.company_id;
  if not found then raise exception 'unknown item colour'; end if;
  if p_request_id is null or p_kind is null or p_kind not in ('receipt','count') then raise exception 'invalid stock entry'; end if;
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

-- Item, colour and price changes keep their before and after values.
create or replace function public.audit_catalog_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare event_company uuid;
begin
  if auth.uid() is null or (tg_op = 'UPDATE' and to_jsonb(new) = to_jsonb(old)) then return new; end if;
  if tg_table_name = 'products' then event_company := new.company_id;
  else select p.company_id into event_company from public.products p where p.id = new.product_id;
  end if;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (event_company, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, new.id,
      case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end;
$$;
create trigger products_audit after insert or update on public.products
  for each row execute function public.audit_catalog_change();
create trigger product_variants_audit after insert or update on public.product_variants
  for each row execute function public.audit_catalog_change();

revoke all on function public.user_works_for_company(uuid) from public, anon;
revoke all on function public.record_stock_entry(uuid,uuid,text,numeric,numeric,text,uuid) from public, anon;
revoke all on function public.audit_catalog_change() from public, anon, authenticated;
grant execute on function public.user_works_for_company(uuid) to authenticated;
grant execute on function public.record_stock_entry(uuid,uuid,text,numeric,numeric,text,uuid) to authenticated;

commit;
