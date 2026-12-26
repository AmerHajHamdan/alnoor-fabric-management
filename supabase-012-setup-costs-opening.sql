-- 012: shops and warehouses, purchase prices with profit, and customers brought from another system with what they owe.
-- Run once, after supabase-011-product-images.sql.
begin;

-- Same as 007, plus profit.view: management only, unless granted by name.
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
        when sm.role = 'shop_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.manage','profit.view')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.manage','profit.view')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create','return.request')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','treasury.manage','profit.view','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- ---- Shops and warehouses ----
-- Written only through these two functions, which refuse a change that would strand goods or cash.
revoke insert, update, delete on public.shops, public.warehouses from authenticated;

create or replace function public.save_warehouse(p_id uuid, p_name text, p_city text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; saved uuid;
begin
  if p_id is null then select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  else select company_id into company from public.warehouses where id = p_id for update; end if;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if nullif(trim(p_name), '') is null or char_length(p_name) > 80 or char_length(p_city) > 80 or p_active is null then raise exception 'invalid shop'; end if;
  if p_id is null then
    insert into public.warehouses(company_id, name, city, active) values (company, trim(p_name), nullif(trim(p_city), ''), p_active) returning id into saved;
    return saved;
  end if;
  if not p_active and exists (select 1 from public.shops where warehouse_id = p_id and active) then raise exception 'warehouse in use'; end if;
  if not p_active and exists (select 1 from public.stock_levels where warehouse_id = p_id and quantity > 0) then raise exception 'warehouse has stock'; end if;
  update public.warehouses set name = trim(p_name), city = nullif(trim(p_city), ''), active = p_active where id = p_id;
  return p_id;
end;
$$;

create or replace function public.save_shop(p_id uuid, p_name text, p_city text, p_warehouse_id uuid, p_prefix text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; old public.shops%rowtype; saved uuid; prefix text := upper(trim(p_prefix));
begin
  if p_id is null then select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  else select * into old from public.shops where id = p_id for update; company := old.company_id; end if;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if nullif(trim(p_name), '') is null or char_length(p_name) > 80 or nullif(trim(p_city), '') is null or char_length(p_city) > 80 or p_active is null
    or prefix is null or prefix !~ '^[A-Z][A-Z0-9]{1,5}$' then raise exception 'invalid shop'; end if;
  if exists (select 1 from public.shops where company_id = company and invoice_prefix = prefix and id is distinct from p_id) then raise exception 'prefix in use'; end if;
  if not exists (select 1 from public.warehouses where id = p_warehouse_id and company_id = company and (active or id = old.warehouse_id)) then raise exception 'invalid shop'; end if;
  if p_id is null then
    insert into public.shops(company_id, warehouse_id, name, city, invoice_prefix, active) values (company, p_warehouse_id, trim(p_name), trim(p_city), prefix, p_active) returning id into saved;
    return saved;
  end if;
  if old.active and not p_active and exists (select 1 from public.cash_sessions where shop_id = p_id and state = 'open') then raise exception 'shop drawer open'; end if;
  if (old.warehouse_id <> p_warehouse_id or (old.active and not p_active))
    and exists (select 1 from public.stock_transfers where state = 'in_transit' and p_id in (source_shop_id, destination_shop_id)) then raise exception 'shop has transfers'; end if;
  update public.shops set name = trim(p_name), city = trim(p_city), warehouse_id = p_warehouse_id, invoice_prefix = prefix, active = p_active where id = p_id;
  return p_id;
end;
$$;

-- ---- Purchase prices and profit ----
-- Kept out of the tables that employees read. One price for the product, for each metre or piece.
create table public.product_costs (
  product_id uuid primary key references public.products(id) on delete cascade,
  cost_lyd numeric(12,2) not null check (cost_lyd > 0),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
-- The price on the day of sale, so a later price does not rewrite old profit.
create table public.invoice_line_costs (
  invoice_line_id uuid primary key references public.invoice_lines(id) on delete cascade,
  cost_lyd numeric(12,2) not null
);
alter table public.product_costs enable row level security;
alter table public.invoice_line_costs enable row level security;
revoke all on public.product_costs, public.invoice_line_costs from public, anon, authenticated;
grant select on public.product_costs to authenticated;
create policy product_costs_read on public.product_costs for select to authenticated using (exists (
  select 1 from public.products p where p.id = product_id and (public.user_is_company_executive(p.company_id)
    or exists (select 1 from public.shops s where s.company_id = p.company_id and public.user_has_shop_permission(s.id, 'profit.view')))));

create or replace function public.remember_line_cost()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.invoice_line_costs(invoice_line_id, cost_lyd)
    select new.id, c.cost_lyd from public.product_variants v join public.product_costs c on c.product_id = v.product_id where v.id = new.variant_id;
  return new;
end;
$$;
create trigger invoice_lines_cost after insert on public.invoice_lines for each row execute function public.remember_line_cost();

-- Sales made before the product had any price take this one; sales that already have a price keep it.
create or replace function public.set_product_cost(p_product_id uuid, p_cost numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.products p where p.id = p_product_id and public.user_is_company_executive(p.company_id)) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_cost is null or not p_cost > 0 or p_cost > 999999 or p_cost <> round(p_cost, 2) then raise exception 'invalid cost'; end if;
  insert into public.product_costs(product_id, cost_lyd, updated_by) values (p_product_id, p_cost, auth.uid())
    on conflict (product_id) do update set cost_lyd = excluded.cost_lyd, updated_by = excluded.updated_by, updated_at = now();
  insert into public.invoice_line_costs(invoice_line_id, cost_lyd)
    select l.id, p_cost from public.invoice_lines l join public.product_variants v on v.id = l.variant_id where v.product_id = p_product_id
    on conflict (invoice_line_id) do nothing;
end;
$$;

-- Days and values follow sales_report. Goods sold without a purchase price are reported apart, never as pure profit.
create or replace function public.profit_report(p_shop_ids uuid[], p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare shop uuid;
begin
  if coalesce(cardinality(p_shop_ids), 0) not between 1 and 100 or array_position(p_shop_ids, null) is not null
    or p_from is null or p_to is null or p_from > p_to or p_from < date '2000-01-01' or p_to > date '2100-01-01' then raise exception 'invalid report'; end if;
  foreach shop in array p_shop_ids loop
    if not public.user_has_shop_permission(shop, 'profit.view') then raise exception 'permission required' using errcode = '42501'; end if;
  end loop;
  return (with moves as (
    select i.shop_id, l.variant_id, l.quantity as quantity, coalesce(l.line_total_lyd * i.total_lyd / nullif(i.subtotal_lyd, 0), 0) as value, c.cost_lyd * l.quantity as cost
    from public.invoices i join public.invoice_lines l on l.invoice_id = i.id left join public.invoice_line_costs c on c.invoice_line_id = l.id
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and i.sale_date between p_from and p_to
    union all
    select r.shop_id, l.variant_id, -x.quantity,
      -coalesce(r.value_lyd * round(l.line_total_lyd * x.quantity / l.quantity, 2) / nullif(sum(round(l.line_total_lyd * x.quantity / l.quantity, 2)) over (partition by r.id), 0), 0), -c.cost_lyd * x.quantity
    from public.return_requests r join public.return_lines x on x.return_id = r.id join public.invoice_lines l on l.id = x.invoice_line_id left join public.invoice_line_costs c on c.invoice_line_id = l.id
    where r.shop_id = any(p_shop_ids) and r.state = 'completed' and r.completed_on between p_from and p_to
  )
  select jsonb_build_object(
    'value', round(coalesce(sum(value) filter (where cost is not null), 0), 2), 'cost', round(coalesce(sum(cost), 0), 2), 'unpriced', round(coalesce(sum(value) filter (where cost is null), 0), 2),
    'expenses', (select coalesce(sum(amount_lyd), 0) from public.expenses where shop_id = any(p_shop_ids) and expense_date between p_from and p_to),
    'shops', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from (select s.id as shop_id,
        round(coalesce((select sum(value) from moves m where m.shop_id = s.id and m.cost is not null), 0), 2) as value, round(coalesce((select sum(cost) from moves m where m.shop_id = s.id), 0), 2) as cost,
        coalesce((select sum(amount_lyd) from public.expenses e where e.shop_id = s.id and e.expense_date between p_from and p_to), 0) as expenses
      from public.shops s where s.id = any(p_shop_ids)) t),
    'products', (select coalesce(jsonb_agg(to_jsonb(t) order by t.value - t.cost desc nulls last, t.code), '[]') from (select p.id, p.code, p.name, v.unit, sum(m.quantity) as quantity, round(sum(m.value), 2) as value, round(sum(m.cost), 2) as cost
      from moves m join public.product_variants v on v.id = m.variant_id join public.products p on p.id = v.product_id group by p.id, p.code, p.name, v.unit, m.cost is null) t)
  ) from moves);
end;
$$;

-- ---- What customers owed before this system ----
-- An invoice of its own kind: no goods, no drawer and no day's sales. Collecting it works like any other invoice.
alter table public.invoices add column kind text not null default 'sale' check (kind in ('sale','opening'));
alter table public.invoices alter column cash_session_id drop not null;
alter table public.invoices add constraint invoices_opening_check check (case when kind = 'opening' then customer_id is not null and cash_session_id is null else cash_session_id is not null end);
create unique index invoices_one_opening_idx on public.invoices(customer_id) where kind = 'opening';

alter table public.customers add column import_ref text;
alter table public.customers add column previous_purchases_lyd numeric(14,2) check (previous_purchases_lyd >= 0);
create unique index customers_import_ref_idx on public.customers(shop_id, import_ref);

-- Internal: sets or corrects the amount. It cannot go below what has been collected; zero removes an amount nobody paid on.
create or replace function public.put_opening_balance(p_shop_id uuid, p_customer_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; paid numeric;
begin
  if p_amount is null or not p_amount >= 0 or p_amount > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid opening balance'; end if;
  select * into inv from public.invoices where customer_id = p_customer_id and kind = 'opening' for update;
  if not found then
    if p_amount > 0 then
      -- No digit at the end: the shop's own numbering reads the last digits of every number.
      insert into public.invoices(shop_id, invoice_number, customer_id, created_by, subtotal_lyd, total_lyd, state, kind)
        values (p_shop_id, 'OLD-' || translate(p_customer_id::text, '0123456789-', 'ghijklmnop'), p_customer_id, auth.uid(), p_amount, p_amount, 'posted', 'opening');
    end if;
    return;
  end if;
  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  if p_amount < paid then raise exception 'opening balance already collected'; end if;
  if p_amount = 0 then delete from public.invoices where id = inv.id;
  else update public.invoices set subtotal_lyd = p_amount, total_lyd = p_amount where id = inv.id; end if;
end;
$$;

create or replace function public.set_opening_balance(p_customer_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare shop record; old numeric;
begin
  select s.id, s.company_id into shop from public.customers c join public.shops s on s.id = c.shop_id where c.id = p_customer_id for update of c;
  if not found or not public.user_is_company_executive(shop.company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  select total_lyd into old from public.invoices where customer_id = p_customer_id and kind = 'opening';
  perform public.put_opening_balance(shop.id, p_customer_id, p_amount);
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (shop.company_id, auth.uid(), 'customers.opening_balance', 'customers', p_customer_id, jsonb_build_object('amount', coalesce(old, 0)), jsonb_build_object('amount', p_amount));
end;
$$;

-- A customer already brought in, or already there under the same name and phone, is left exactly as it is.
-- So sending the same file again adds only what is missing. Two people who share a name are told apart by their reference.
create or replace function public.import_customers(p_shop_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; r record; new_id uuid; added int := 0; skipped int := 0; owing int := 0; owed numeric := 0; who text; tel text;
begin
  select company_id into company from public.shops where id = p_shop_id and active for no key update;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'invalid import'; end if;
  for r in select * from jsonb_to_recordset(p_rows) as x(ref text, name text, phone text, area text, notes text, purchases numeric, due numeric) loop
    who := nullif(trim(r.name), ''); tel := nullif(trim(r.phone), '');
    if who is null or char_length(who) > 200 or char_length(tel) > 60 or char_length(r.area) > 200 or char_length(r.notes) > 1000 or char_length(r.ref) > 200
      or r.purchases < 0 or r.purchases > 999999999 or r.purchases = 'NaN' then raise exception 'invalid import' using detail = coalesce(r.name, ''); end if;
    if exists (select 1 from public.customers c where c.shop_id = p_shop_id and (c.import_ref = nullif(trim(r.ref), '')
      or (c.name = who and c.phone is not distinct from tel and (c.import_ref is null or nullif(trim(r.ref), '') is null)))) then skipped := skipped + 1; continue; end if;
    insert into public.customers(shop_id, name, phone, area, notes, import_ref, previous_purchases_lyd)
      values (p_shop_id, who, tel, nullif(trim(r.area), ''), nullif(trim(r.notes), ''), nullif(trim(r.ref), ''), r.purchases) returning id into new_id;
    added := added + 1;
    if coalesce(r.due, 0) <> 0 then perform public.put_opening_balance(p_shop_id, new_id, r.due); owing := owing + 1; owed := owed + r.due; end if;
  end loop;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, after_data)
    values (company, auth.uid(), 'customers.import', 'shops', p_shop_id, jsonb_build_object('added', added, 'skipped', skipped, 'owed', owed));
  return jsonb_build_object('added', added, 'skipped', skipped, 'owing', owing, 'owed', owed);
end;
$$;

revoke all on function public.put_opening_balance(uuid,uuid,numeric) from public, anon, authenticated;
revoke all on function public.remember_line_cost() from public, anon, authenticated;
revoke all on function public.save_warehouse(uuid,text,text,boolean) from public, anon;
grant execute on function public.save_warehouse(uuid,text,text,boolean) to authenticated;
revoke all on function public.save_shop(uuid,text,text,uuid,text,boolean) from public, anon;
grant execute on function public.save_shop(uuid,text,text,uuid,text,boolean) to authenticated;
revoke all on function public.set_product_cost(uuid,numeric) from public, anon;
grant execute on function public.set_product_cost(uuid,numeric) to authenticated;
revoke all on function public.profit_report(uuid[],date,date) from public, anon;
grant execute on function public.profit_report(uuid[],date,date) to authenticated;
revoke all on function public.set_opening_balance(uuid,numeric) from public, anon;
grant execute on function public.set_opening_balance(uuid,numeric) to authenticated;
revoke all on function public.import_customers(uuid,jsonb) from public, anon;
grant execute on function public.import_customers(uuid,jsonb) to authenticated;

commit;
