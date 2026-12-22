-- Alnoor first-party schema foundation for Supabase/PostgreSQL.
-- All store money amounts are recorded as entered; no FX or tax logic is added.

create extension if not exists pgcrypto;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.company_memberships (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('executive','accountant')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table public.warehouses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  city text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  warehouse_id uuid not null references public.warehouses(id),
  name text not null,
  city text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name),
  unique (id, company_id)
);

create table public.shop_memberships (
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('cashier','shop_manager','assistant_manager','accountant','executive')),
  permission_overrides jsonb not null default '{}'::jsonb check (jsonb_typeof(permission_overrides) = 'object'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index shop_memberships_user_idx on public.shop_memberships(user_id, shop_id) where active;

create table public.employee_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_code text not null,
  full_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, employee_code)
);

create table public.pos_devices (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  code text not null,
  name text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (shop_id, code)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  phone text,
  area text,
  payment_term_days integer not null default 0 check (payment_term_days >= 0),
  marketer_user_id uuid references public.employee_profiles(user_id),
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index customers_shop_name_idx on public.customers(shop_id, name);
create index customers_shop_marketer_idx on public.customers(shop_id, marketer_user_id);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  code text not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, code)
);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  color_code text not null,
  color_name text not null,
  unit text not null check (unit in ('meter','piece')),
  price_lyd numeric(12,2) not null default 0 check (price_lyd >= 0),
  active boolean not null default true,
  unique (product_id, color_code)
);

create table public.stock_levels (
  warehouse_id uuid not null references public.warehouses(id) on delete cascade,
  variant_id uuid not null references public.product_variants(id),
  quantity numeric(14,1) not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (warehouse_id, variant_id)
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  shop_id uuid not null references public.shops(id),
  warehouse_id uuid not null references public.warehouses(id),
  variant_id uuid not null references public.product_variants(id),
  movement_type text not null check (movement_type in ('sale','return','transfer_out','transfer_in','adjustment')),
  quantity_delta numeric(14,1) not null check (quantity_delta <> 0),
  reference_type text not null,
  reference_id uuid not null,
  actor_id uuid not null references auth.users(id),
  reason text,
  created_at timestamptz not null default now()
);
create index stock_movements_shop_date_idx on public.stock_movements(shop_id, created_at desc);

create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  opened_by uuid not null references auth.users(id),
  opened_at timestamptz not null default now(),
  opening_cash_lyd numeric(12,2) not null default 0 check (opening_cash_lyd >= 0),
  opening_card_lyd numeric(12,2) not null default 0 check (opening_card_lyd >= 0),
  opening_cash_usd numeric(12,2) not null default 0 check (opening_cash_usd >= 0),
  opening_card_usd numeric(12,2) not null default 0 check (opening_card_usd >= 0),
  state text not null default 'open' check (state in ('open','closed')),
  closed_by uuid references auth.users(id),
  closed_at timestamptz,
  counted_cash_lyd numeric(12,2) check (counted_cash_lyd >= 0),
  counted_card_lyd numeric(12,2) check (counted_card_lyd >= 0),
  counted_cash_usd numeric(12,2) check (counted_cash_usd >= 0),
  counted_card_usd numeric(12,2) check (counted_card_usd >= 0),
  difference_lyd numeric(12,2),
  card_difference_lyd numeric(12,2),
  cash_difference_usd numeric(12,2),
  card_difference_usd numeric(12,2),
  check ((state = 'open' and closed_at is null) or (state = 'closed' and closed_at is not null))
);
create unique index one_open_cash_session_per_shop on public.cash_sessions(shop_id) where state = 'open';

create table public.cash_session_members (
  session_id uuid not null references public.cash_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  authorized_by uuid not null references auth.users(id),
  authorized_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  invoice_number text not null,
  customer_id uuid references public.customers(id),
  pos_device_id uuid references public.pos_devices(id),
  cash_session_id uuid not null references public.cash_sessions(id),
  created_by uuid not null references auth.users(id),
  sale_date date not null default current_date,
  subtotal_lyd numeric(12,2) not null check (subtotal_lyd >= 0),
  discount_lyd numeric(12,2) not null default 0 check (discount_lyd >= 0),
  total_lyd numeric(12,2) not null check (total_lyd >= 0),
  state text not null default 'draft' check (state in ('draft','posted','void','returned')),
  created_at timestamptz not null default now(),
  unique (shop_id, invoice_number)
);
create index invoices_shop_date_idx on public.invoices(shop_id, sale_date desc);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  variant_id uuid not null references public.product_variants(id),
  product_code_snapshot text not null,
  product_name_snapshot text not null,
  color_code_snapshot text not null,
  color_name_snapshot text not null,
  unit text not null check (unit in ('meter','piece')),
  quantity numeric(14,1) not null check (quantity > 0),
  unit_price_lyd numeric(12,2) not null check (unit_price_lyd >= 0),
  line_total_lyd numeric(12,2) not null check (line_total_lyd >= 0)
);

create index invoice_lines_invoice_idx on public.invoice_lines(invoice_id);
create index invoice_lines_variant_idx on public.invoice_lines(variant_id);

create table public.customer_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  shop_id uuid not null references public.shops(id),
  cash_session_id uuid not null references public.cash_sessions(id),
  pos_device_id uuid references public.pos_devices(id),
  received_by uuid not null references auth.users(id),
  received_at date not null default current_date,
  amount_lyd numeric(12,2) not null check (amount_lyd > 0),
  method text not null check (method in ('cash','card','bank_transfer')),
  created_at timestamptz not null default now()
);
create index customer_payments_shop_date_idx on public.customer_payments(shop_id, received_at desc);

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  active boolean not null default true,
  unique (shop_id, name)
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  cash_session_id uuid not null references public.cash_sessions(id),
  category_id uuid references public.expense_categories(id),
  created_by uuid not null references auth.users(id),
  expense_date date not null default current_date,
  details text not null,
  amount_lyd numeric(12,2) not null check (amount_lyd > 0),
  method text not null check (method in ('cash','card','bank_transfer')),
  created_at timestamptz not null default now()
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  phone text,
  city text,
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.supplier_bills (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  supplier_id uuid not null references public.suppliers(id),
  bill_number text,
  bill_date date not null,
  total_lyd numeric(14,2) not null default 0 check (total_lyd >= 0),
  total_usd numeric(14,2) not null default 0 check (total_usd >= 0),
  notes text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (total_lyd > 0 or total_usd > 0)
);

create table public.supplier_bill_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  supplier_bill_id uuid not null references public.supplier_bills(id) on delete restrict,
  paid_by uuid not null references auth.users(id),
  cash_session_id uuid references public.cash_sessions(id),
  paid_at date not null default current_date,
  amount_lyd numeric(14,2) not null default 0 check (amount_lyd >= 0),
  amount_usd numeric(14,2) not null default 0 check (amount_usd >= 0),
  method text not null check (method in ('cash','card','bank_transfer')),
  created_at timestamptz not null default now(),
  check (amount_lyd > 0 or amount_usd > 0),
  check (method = 'bank_transfer' or cash_session_id is not null)
);

create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  source_shop_id uuid not null references public.shops(id),
  destination_shop_id uuid not null references public.shops(id),
  source_warehouse_id uuid not null references public.warehouses(id),
  destination_warehouse_id uuid not null references public.warehouses(id),
  state text not null default 'draft' check (state in ('draft','in_transit','received','cancelled')),
  created_by uuid not null references auth.users(id),
  sent_by uuid references auth.users(id),
  received_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  value_lyd numeric(14,2) not null default 0 check (value_lyd >= 0),
  check (source_warehouse_id <> destination_warehouse_id),
  check (source_shop_id <> destination_shop_id)
);

create index stock_transfers_source_date_idx on public.stock_transfers(source_shop_id, created_at desc);
create index stock_transfers_destination_date_idx on public.stock_transfers(destination_shop_id, created_at desc);

create table public.stock_transfer_lines (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete cascade,
  variant_id uuid not null references public.product_variants(id),
  quantity numeric(14,1) not null check (quantity > 0)
);

create table public.intershop_cash_settlements (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete restrict,
  source_shop_id uuid not null references public.shops(id),
  destination_shop_id uuid not null references public.shops(id),
  source_cash_session_id uuid not null references public.cash_sessions(id),
  destination_cash_session_id uuid not null references public.cash_sessions(id),
  paid_by uuid not null references auth.users(id),
  paid_at date not null default current_date,
  amount_lyd numeric(14,2) not null check (amount_lyd > 0),
  created_at timestamptz not null default now(),
  check (source_shop_id <> destination_shop_id)
);
create index intershop_settlements_source_session_idx on public.intershop_cash_settlements(source_cash_session_id);
create index intershop_settlements_destination_session_idx on public.intershop_cash_settlements(destination_cash_session_id);

create table public.return_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  invoice_id uuid not null references public.invoices(id),
  requested_by uuid not null references auth.users(id),
  approved_by uuid references auth.users(id),
  reason text not null,
  state text not null default 'pending' check (state in ('pending','approved','rejected','completed')),
  refund_method text check (refund_method in ('cash','card','bank_transfer')),
  created_at timestamptz not null default now(),
  approved_at timestamptz
);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  shop_id uuid references public.shops(id),
  actor_id uuid not null references auth.users(id),
  approver_id uuid references auth.users(id),
  event_type text not null,
  entity_type text not null,
  entity_id uuid,
  reason text,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

-- Security-definer helpers avoid policy recursion while always deriving identity from the JWT.
create or replace function public.user_has_company_access(target_company_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.company_memberships m
    where m.company_id = target_company_id and m.user_id = auth.uid() and m.active)
$$;

create or replace function public.user_is_company_executive(target_company_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.company_memberships m
    where m.company_id = target_company_id and m.user_id = auth.uid() and m.active and m.role = 'executive')
$$;

create or replace function public.user_has_shop_access(target_shop_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shop_memberships sm
    where sm.shop_id = target_shop_id and sm.user_id = auth.uid() and sm.active
  ) or exists (
    select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
    where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive'
  )
$$;

create or replace function public.user_has_shop_permission(target_shop_id uuid, permission_code text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shop_memberships sm
    where sm.shop_id = target_shop_id and sm.user_id = auth.uid() and sm.active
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
    permission_code in ('reports.view','supplier.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

create or replace function public.create_company(company_name text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare new_company_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if nullif(trim(company_name), '') is null then raise exception 'company name required'; end if;
  insert into public.companies(name) values (trim(company_name)) returning id into new_company_id;
  insert into public.company_memberships(company_id,user_id,role) values (new_company_id,auth.uid(),'executive');
  return new_company_id;
end;
$$;
revoke all on function public.create_company(text) from public;
grant execute on function public.create_company(text) to authenticated;

-- The employee who opens a shared shop session is automatically a session member.
create or replace function public.add_session_opener()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.cash_session_members(session_id,user_id,authorized_by)
  values (new.id,new.opened_by,new.opened_by);
  return new;
end;
$$;
create trigger cash_session_add_opener
after insert on public.cash_sessions
for each row execute function public.add_session_opener();

-- RLS is enabled before any browser client can use the Data API.
do $$
declare t text;
begin
  foreach t in array array['companies','company_memberships','warehouses','shops','shop_memberships','employee_profiles','pos_devices','customers','products','product_variants','stock_levels','stock_movements','cash_sessions','cash_session_members','invoices','invoice_lines','customer_payments','expense_categories','expenses','suppliers','supplier_bills','supplier_bill_payments','stock_transfers','stock_transfer_lines','intershop_cash_settlements','return_requests','audit_events'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy company_read on public.companies for select to authenticated using (public.user_has_company_access(id));
create policy company_update on public.companies for update to authenticated using (public.user_is_company_executive(id)) with check (public.user_is_company_executive(id));
create policy company_members_read on public.company_memberships for select to authenticated using (user_id = auth.uid() or public.user_is_company_executive(company_id));
create policy company_members_manage on public.company_memberships for all to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));

create policy warehouses_read on public.warehouses for select to authenticated using (public.user_has_company_access(company_id));
create policy warehouses_manage on public.warehouses for all to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));
create policy shops_read on public.shops for select to authenticated using (public.user_has_company_access(company_id));
create policy shops_manage on public.shops for all to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));

create policy shop_members_read on public.shop_memberships for select to authenticated using (user_id = auth.uid() or public.user_has_company_access((select s.company_id from public.shops s where s.id = shop_memberships.shop_id)));
create policy shop_members_manage on public.shop_memberships for all to authenticated using (public.user_has_shop_permission(shop_id,'users.manage')) with check (public.user_has_shop_permission(shop_id,'users.manage'));
create policy employee_profiles_read on public.employee_profiles for select to authenticated using (user_id = auth.uid() or public.user_has_company_access(company_id));
create policy employee_profiles_manage on public.employee_profiles for all to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));
create policy pos_devices_shop_read on public.pos_devices for select to authenticated using (public.user_has_shop_access(shop_id));
create policy pos_devices_manage on public.pos_devices for all to authenticated using (public.user_has_shop_permission(shop_id,'shop.settings')) with check (public.user_has_shop_permission(shop_id,'shop.settings'));

create policy customers_shop_read on public.customers for select to authenticated using (public.user_has_shop_access(shop_id));
create policy customers_shop_manage on public.customers for all to authenticated using (public.user_has_shop_permission(shop_id,'customer.manage')) with check (public.user_has_shop_permission(shop_id,'customer.manage') and (marketer_user_id is null or exists(select 1 from public.shop_memberships sm where sm.shop_id=customers.shop_id and sm.user_id=customers.marketer_user_id and sm.active)));
create policy products_company_read on public.products for select to authenticated using (public.user_has_company_access(company_id));
create policy products_company_manage on public.products for all to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));
create policy variants_company_read on public.product_variants for select to authenticated using (exists(select 1 from public.products p where p.id = product_id and public.user_has_company_access(p.company_id)));
create policy variants_company_manage on public.product_variants for all to authenticated using (exists(select 1 from public.products p where p.id = product_id and public.user_is_company_executive(p.company_id))) with check (exists(select 1 from public.products p where p.id = product_id and public.user_is_company_executive(p.company_id)));
create policy stock_company_read on public.stock_levels for select to authenticated using (exists(select 1 from public.warehouses w where w.id = warehouse_id and public.user_has_company_access(w.company_id)));
create policy stock_company_manage on public.stock_levels for all to authenticated using (exists(select 1 from public.warehouses w where w.id = warehouse_id and public.user_is_company_executive(w.company_id))) with check (exists(select 1 from public.warehouses w where w.id = warehouse_id and public.user_is_company_executive(w.company_id)));
create policy stock_movements_read on public.stock_movements for select to authenticated using (public.user_has_shop_access(shop_id));

create policy cash_sessions_shop_read on public.cash_sessions for select to authenticated using (public.user_has_shop_access(shop_id));
create policy cash_sessions_open on public.cash_sessions for insert to authenticated with check (public.user_has_shop_permission(shop_id,'cash.open') and opened_by = auth.uid());
create policy cash_sessions_close on public.cash_sessions for update to authenticated using (public.user_has_shop_permission(shop_id,'cash.close')) with check (public.user_has_shop_permission(shop_id,'cash.close'));
create policy session_members_read on public.cash_session_members for select to authenticated using (exists(select 1 from public.cash_sessions cs where cs.id = session_id and public.user_has_shop_access(cs.shop_id)));
create policy session_members_manage on public.cash_session_members for all to authenticated using (exists(select 1 from public.cash_sessions cs where cs.id = session_id and public.user_has_shop_permission(cs.shop_id,'cash.authorize'))) with check (exists(select 1 from public.cash_sessions cs where cs.id = session_id and public.user_has_shop_permission(cs.shop_id,'cash.authorize')));

create policy invoices_shop_read on public.invoices for select to authenticated using (public.user_has_shop_access(shop_id));
create policy invoices_create on public.invoices for insert to authenticated with check (public.user_has_shop_permission(shop_id,'pos.sell') and created_by = auth.uid() and state = 'draft');
create policy invoices_edit on public.invoices for update to authenticated using (public.user_has_shop_permission(shop_id,'invoice.edit')) with check (public.user_has_shop_permission(shop_id,'invoice.edit'));
create policy invoice_lines_read on public.invoice_lines for select to authenticated using (exists(select 1 from public.invoices i where i.id = invoice_id and public.user_has_shop_access(i.shop_id)));
create policy invoice_lines_create on public.invoice_lines for insert to authenticated with check (exists(select 1 from public.invoices i where i.id = invoice_id and i.state = 'draft' and public.user_has_shop_permission(i.shop_id,'pos.sell')));
create policy customer_payments_shop_read on public.customer_payments for select to authenticated using (public.user_has_shop_access(shop_id));
create policy customer_payments_create on public.customer_payments for insert to authenticated with check (public.user_has_shop_permission(shop_id,'invoice.collect') and received_by = auth.uid() and exists(select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id = cs.id where cs.id = customer_payments.cash_session_id and cs.shop_id = customer_payments.shop_id and cs.state = 'open' and cm.user_id = auth.uid()));

create policy expense_categories_read on public.expense_categories for select to authenticated using (public.user_has_shop_access(shop_id));
create policy expense_categories_manage on public.expense_categories for all to authenticated using (public.user_has_shop_permission(shop_id,'expense.manage')) with check (public.user_has_shop_permission(shop_id,'expense.manage'));
create policy expenses_read on public.expenses for select to authenticated using (public.user_has_shop_access(shop_id));
create policy expenses_create on public.expenses for insert to authenticated with check (public.user_has_shop_permission(shop_id,'expense.create') and created_by = auth.uid());
create policy expenses_manage on public.expenses for update to authenticated using (public.user_has_shop_permission(shop_id,'expense.manage')) with check (public.user_has_shop_permission(shop_id,'expense.manage'));

create policy suppliers_read on public.suppliers for select to authenticated using (public.user_has_shop_access(shop_id));
create policy suppliers_manage on public.suppliers for all to authenticated using (public.user_has_shop_permission(shop_id,'supplier.manage')) with check (public.user_has_shop_permission(shop_id,'supplier.manage'));
create policy supplier_bills_read on public.supplier_bills for select to authenticated using (public.user_has_shop_access(shop_id));
create policy supplier_bills_manage on public.supplier_bills for all to authenticated using (public.user_has_shop_permission(shop_id,'supplier.manage')) with check (public.user_has_shop_permission(shop_id,'supplier.manage') and exists(select 1 from public.suppliers sp where sp.id=supplier_id and sp.shop_id=supplier_bills.shop_id));
create policy supplier_payments_read on public.supplier_bill_payments for select to authenticated using (public.user_has_shop_access(shop_id));
create policy supplier_payments_create on public.supplier_bill_payments for insert to authenticated with check (false);

create policy transfers_shop_read on public.stock_transfers for select to authenticated using (public.user_has_shop_access(source_shop_id) and public.user_has_shop_access(destination_shop_id));
create policy intershop_cash_read on public.intershop_cash_settlements for select to authenticated using (public.user_has_shop_access(source_shop_id) and public.user_has_shop_access(destination_shop_id));
create policy transfers_create on public.stock_transfers for insert to authenticated with check (state='draft' and public.user_has_shop_permission(source_shop_id,'inventory.transfer') and public.user_has_shop_permission(destination_shop_id,'inventory.transfer') and created_by = auth.uid());
create policy transfers_update on public.stock_transfers for update to authenticated using (public.user_has_shop_permission(source_shop_id,'inventory.transfer') and public.user_has_shop_permission(destination_shop_id,'inventory.transfer')) with check (public.user_has_shop_permission(source_shop_id,'inventory.transfer') and public.user_has_shop_permission(destination_shop_id,'inventory.transfer'));
create policy transfer_lines_read on public.stock_transfer_lines for select to authenticated using (exists(select 1 from public.stock_transfers t where t.id = transfer_id and public.user_has_shop_access(t.source_shop_id) and public.user_has_shop_access(t.destination_shop_id)));
create policy transfer_lines_create on public.stock_transfer_lines for insert to authenticated with check (exists(select 1 from public.stock_transfers t where t.id = transfer_id and t.state='draft' and public.user_has_shop_permission(t.source_shop_id,'inventory.transfer') and public.user_has_shop_permission(t.destination_shop_id,'inventory.transfer')));

create policy returns_shop_read on public.return_requests for select to authenticated using (public.user_has_shop_access(shop_id));
create policy returns_create on public.return_requests for insert to authenticated with check (public.user_has_shop_permission(shop_id,'return.request') and requested_by = auth.uid());
create policy returns_approve on public.return_requests for update to authenticated using (public.user_has_shop_permission(shop_id,'return.approve')) with check (public.user_has_shop_permission(shop_id,'return.approve'));
create policy audit_read on public.audit_events for select to authenticated using (public.user_has_company_access(company_id));
create policy audit_insert on public.audit_events for insert to authenticated with check (actor_id = auth.uid() and public.user_has_company_access(company_id));

-- Post a complete POS sale atomically: verify the invoice, lock balances, deduct
-- stock, record movements, create any immediate receipts, then mark posted.
create or replace function public.post_sale_invoice(target_invoice_id uuid, initial_payments jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  inv public.invoices%rowtype;
  ln record;
  pay jsonb;
  pay_total numeric(12,2) := 0;
  expected_subtotal numeric(12,2);
  current_quantity numeric(14,1);
  payment_amount numeric(12,2);
  payment_method text;
  payment_date date;
  company_id_for_shop uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into inv from public.invoices where id = target_invoice_id for update;
  if not found or inv.created_by <> auth.uid() then raise exception 'invoice not found or not owned by current employee'; end if;
  if inv.state <> 'draft' then raise exception 'invoice is not a draft'; end if;
  if not public.user_has_shop_permission(inv.shop_id,'pos.sell') then raise exception 'sale permission required'; end if;
  if jsonb_typeof(initial_payments) <> 'array' then raise exception 'payments must be an array'; end if;
  if not exists (select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id=cs.id
      where cs.id=inv.cash_session_id and cs.shop_id=inv.shop_id and cs.state='open' and cm.user_id=auth.uid()) then
    raise exception 'employee must be authorized on the open shop cash session';
  end if;
  if inv.customer_id is not null and not exists(select 1 from public.customers c where c.id=inv.customer_id and c.shop_id=inv.shop_id) then
    raise exception 'customer must belong to invoice shop';
  end if;
  if inv.pos_device_id is not null and not exists(select 1 from public.pos_devices d where d.id=inv.pos_device_id and d.shop_id=inv.shop_id and d.active) then
    raise exception 'POS device must be active in invoice shop';
  end if;
  if not exists(select 1 from public.invoice_lines where invoice_id=inv.id) then raise exception 'invoice needs at least one line'; end if;
  select coalesce(sum(line_total_lyd),0) into expected_subtotal from public.invoice_lines where invoice_id=inv.id;
  if expected_subtotal <> inv.subtotal_lyd or inv.total_lyd <> inv.subtotal_lyd-inv.discount_lyd or inv.discount_lyd > inv.subtotal_lyd then
    raise exception 'invoice totals do not match line totals';
  end if;
  for ln in select il.*, pv.unit as variant_unit, p.company_id
    from public.invoice_lines il join public.product_variants pv on pv.id=il.variant_id
    join public.products p on p.id=pv.product_id where il.invoice_id=inv.id order by il.id loop
    if ln.line_total_lyd <> round(ln.quantity*ln.unit_price_lyd,2) or ln.unit <> ln.variant_unit then
      raise exception 'invalid invoice line';
    end if;
    if ln.company_id <> (select s.company_id from public.shops s where s.id=inv.shop_id) then raise exception 'variant belongs to another company'; end if;
    if ln.unit = 'piece' and ln.quantity <> trunc(ln.quantity) then raise exception 'piece quantity must be whole'; end if;
    select coalesce(sl.quantity,0) into current_quantity from public.shops s
      left join public.stock_levels sl on sl.warehouse_id=s.warehouse_id and sl.variant_id=ln.variant_id
      where s.id=inv.shop_id for update of s;
    if current_quantity < ln.quantity then raise exception 'insufficient stock for variant %', ln.variant_id; end if;
    update public.stock_levels sl set quantity=sl.quantity-ln.quantity, updated_at=now()
      from public.shops s where s.id=inv.shop_id and sl.warehouse_id=s.warehouse_id and sl.variant_id=ln.variant_id;
    select s.company_id into company_id_for_shop from public.shops s where s.id=inv.shop_id;
    insert into public.stock_movements(company_id,shop_id,warehouse_id,variant_id,movement_type,quantity_delta,reference_type,reference_id,actor_id)
      select company_id_for_shop, inv.shop_id, s.warehouse_id, ln.variant_id, 'sale', -ln.quantity, 'invoice', inv.id, auth.uid()
      from public.shops s where s.id=inv.shop_id;
  end loop;
  for pay in select value from jsonb_array_elements(initial_payments) loop
    payment_amount := (pay->>'amount_lyd')::numeric;
    payment_method := pay->>'method';
    payment_date := coalesce((pay->>'received_at')::date, current_date);
    if payment_amount <= 0 or payment_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
    pay_total := pay_total + payment_amount;
  end loop;
  if pay_total > inv.total_lyd then raise exception 'payments exceed invoice total'; end if;
  if inv.customer_id is null and pay_total <> inv.total_lyd then raise exception 'unpaid balance requires a customer account'; end if;
  for pay in select value from jsonb_array_elements(initial_payments) loop
    insert into public.customer_payments(invoice_id,shop_id,cash_session_id,pos_device_id,received_by,received_at,amount_lyd,method)
      values (inv.id,inv.shop_id,inv.cash_session_id,inv.pos_device_id,auth.uid(),coalesce((pay->>'received_at')::date,current_date),(pay->>'amount_lyd')::numeric,pay->>'method');
  end loop;
  update public.invoices set state='posted' where id=inv.id;
end;
$$;
revoke all on function public.post_sale_invoice(uuid,jsonb) from public, anon;
grant execute on function public.post_sale_invoice(uuid,jsonb) to authenticated;

-- Later collection against the original invoice, dated on the actual receipt day.
create or replace function public.record_customer_payment(target_invoice_id uuid, amount numeric, method text, received_at date, session_id uuid, device_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; payment_id uuid; paid_total numeric(12,2);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into inv from public.invoices where id=target_invoice_id for update;
  if not found or inv.state <> 'posted' then raise exception 'posted invoice not found'; end if;
  if not public.user_has_shop_permission(inv.shop_id,'invoice.collect') then raise exception 'collection permission required'; end if;
  if amount <= 0 or method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if not exists(select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id=cs.id
    where cs.id=session_id and cs.shop_id=inv.shop_id and cs.state='open' and cm.user_id=auth.uid()) then
    raise exception 'employee must be authorized on the open shop cash session';
  end if;
  select coalesce(sum(cp.amount_lyd),0) into paid_total from public.customer_payments cp where cp.invoice_id=inv.id;
  if paid_total + amount > inv.total_lyd then raise exception 'payment exceeds outstanding invoice balance'; end if;
  insert into public.customer_payments(invoice_id,shop_id,cash_session_id,pos_device_id,received_by,received_at,amount_lyd,method)
    values(inv.id,inv.shop_id,session_id,device_id,auth.uid(),coalesce(received_at,current_date),amount,method) returning id into payment_id;
  return payment_id;
end;
$$;
revoke all on function public.record_customer_payment(uuid,numeric,text,date,uuid,uuid) from public, anon;
grant execute on function public.record_customer_payment(uuid,numeric,text,date,uuid,uuid) to authenticated;

-- Explicit grants keep the browser surface limited to signed-in users; RLS decides every row.
revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to authenticated;
grant select, insert, update on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Until transactional payment and posting RPCs are added, browser clients cannot
-- directly create receipts or alter stock balances.
revoke insert, update, delete on public.customer_payments from authenticated;
revoke insert, update, delete on public.supplier_bill_payments from authenticated;
revoke insert, update, delete on public.stock_levels from authenticated;
revoke update, delete on public.stock_transfers from authenticated;
revoke insert, update, delete on public.intershop_cash_settlements from authenticated;
revoke update, delete on public.return_requests from authenticated;
revoke update on public.cash_sessions from authenticated;
revoke execute on function public.user_has_company_access(uuid) from public, anon;
revoke execute on function public.user_is_company_executive(uuid) from public, anon;
revoke execute on function public.user_has_shop_access(uuid) from public, anon;
revoke execute on function public.user_has_shop_permission(uuid,text) from public, anon;
revoke execute on function public.add_session_opener() from public, anon, authenticated;
grant execute on function public.user_has_company_access(uuid) to authenticated;
grant execute on function public.user_is_company_executive(uuid) to authenticated;
grant execute on function public.user_has_shop_access(uuid) to authenticated;
grant execute on function public.user_has_shop_permission(uuid,text) to authenticated;

-- Supplier payments preserve LYD and USD balances independently.
create or replace function public.record_supplier_bill_payment(target_bill_id uuid, amount_lyd numeric, amount_usd numeric, method text, paid_at date, session_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.supplier_bills%rowtype; paid_lyd numeric(14,2); paid_usd numeric(14,2); payment_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into b from public.supplier_bills where id=target_bill_id for update;
  if not found or not public.user_has_shop_permission(b.shop_id,'supplier.manage') then raise exception 'supplier bill not found or permission denied'; end if;
  if amount_lyd<0 or amount_usd<0 or (amount_lyd=0 and amount_usd=0) or method not in ('cash','card','bank_transfer') then raise exception 'invalid supplier payment'; end if;
  if method<>'bank_transfer' and not exists(select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id=cs.id
    where cs.id=session_id and cs.shop_id=b.shop_id and cs.state='open' and cm.user_id=auth.uid()) then
    raise exception 'cash or card supplier payment requires an authorized open shop session';
  end if;
  select coalesce(sum(sbp.amount_lyd),0),coalesce(sum(sbp.amount_usd),0) into paid_lyd,paid_usd
    from public.supplier_bill_payments sbp where sbp.supplier_bill_id=b.id;
  if paid_lyd+amount_lyd>b.total_lyd or paid_usd+amount_usd>b.total_usd then raise exception 'payment exceeds supplier bill balance'; end if;
  insert into public.supplier_bill_payments(shop_id,supplier_bill_id,paid_by,cash_session_id,paid_at,amount_lyd,amount_usd,method)
    values(b.shop_id,b.id,auth.uid(),session_id,coalesce(paid_at,current_date),amount_lyd,amount_usd,method) returning id into payment_id;
  return payment_id;
end;
$$;
revoke all on function public.record_supplier_bill_payment(uuid,numeric,numeric,text,date,uuid) from public, anon;
grant execute on function public.record_supplier_bill_payment(uuid,numeric,numeric,text,date,uuid) to authenticated;

-- Transfers remove stock at send time and add it at receipt time.
create or replace function public.send_stock_transfer(target_transfer_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; ln record; changed_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into t from public.stock_transfers where id=target_transfer_id for update;
  if not found or t.state<>'draft' then raise exception 'draft transfer not found'; end if;
  if not public.user_has_shop_permission(t.source_shop_id,'inventory.transfer') then raise exception 'source transfer permission required'; end if;
  if not exists(select 1 from public.shops s1 join public.shops s2 on s2.id=t.destination_shop_id
      where s1.id=t.source_shop_id and s1.company_id=t.company_id and s2.company_id=t.company_id
        and s1.warehouse_id=t.source_warehouse_id and s2.warehouse_id=t.destination_warehouse_id) then
    raise exception 'transfer shops and warehouses do not match';
  end if;
  if not exists(select 1 from public.stock_transfer_lines where transfer_id=t.id) then raise exception 'transfer needs at least one line'; end if;
  for ln in select stl.variant_id, stl.quantity, pv.unit, p.company_id from public.stock_transfer_lines stl join public.product_variants pv on pv.id=stl.variant_id join public.products p on p.id=pv.product_id where stl.transfer_id=t.id order by stl.id loop
    if ln.company_id<>t.company_id then raise exception 'transfer variant belongs to another company'; end if;
    if ln.unit='piece' and ln.quantity<>trunc(ln.quantity) then raise exception 'piece quantity must be whole'; end if;
    changed_id:=null;
    update public.stock_levels set quantity=quantity-ln.quantity, updated_at=now()
      where warehouse_id=t.source_warehouse_id and variant_id=ln.variant_id and quantity>=ln.quantity returning variant_id into changed_id;
    if changed_id is null then raise exception 'insufficient source stock for variant %',ln.variant_id; end if;
    insert into public.stock_movements(company_id,shop_id,warehouse_id,variant_id,movement_type,quantity_delta,reference_type,reference_id,actor_id)
      values(t.company_id,t.source_shop_id,t.source_warehouse_id,ln.variant_id,'transfer_out',-ln.quantity,'stock_transfer',t.id,auth.uid());
  end loop;
  update public.stock_transfers set state='in_transit',sent_by=auth.uid(),sent_at=now() where id=t.id;
end;
$$;
revoke all on function public.send_stock_transfer(uuid) from public, anon;
grant execute on function public.send_stock_transfer(uuid) to authenticated;

create or replace function public.receive_stock_transfer(target_transfer_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; ln record;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into t from public.stock_transfers where id=target_transfer_id for update;
  if not found or t.state<>'in_transit' then raise exception 'in-transit transfer not found'; end if;
  if not public.user_has_shop_permission(t.destination_shop_id,'inventory.transfer') then raise exception 'destination transfer permission required'; end if;
  for ln in select stl.variant_id, stl.quantity, pv.unit, p.company_id from public.stock_transfer_lines stl join public.product_variants pv on pv.id=stl.variant_id join public.products p on p.id=pv.product_id where stl.transfer_id=t.id order by stl.id loop
    if ln.company_id<>t.company_id then raise exception 'transfer variant belongs to another company'; end if;
    if ln.unit='piece' and ln.quantity<>trunc(ln.quantity) then raise exception 'piece quantity must be whole'; end if;
    insert into public.stock_levels(warehouse_id,variant_id,quantity) values(t.destination_warehouse_id,ln.variant_id,ln.quantity)
      on conflict (warehouse_id,variant_id) do update set quantity=public.stock_levels.quantity+excluded.quantity,updated_at=now();
    insert into public.stock_movements(company_id,shop_id,warehouse_id,variant_id,movement_type,quantity_delta,reference_type,reference_id,actor_id)
      values(t.company_id,t.destination_shop_id,t.destination_warehouse_id,ln.variant_id,'transfer_in',ln.quantity,'stock_transfer',t.id,auth.uid());
  end loop;
  update public.stock_transfers set state='received',received_by=auth.uid(),received_at=now() where id=t.id;
end;
$$;
revoke all on function public.receive_stock_transfer(uuid) from public, anon;
grant execute on function public.receive_stock_transfer(uuid) to authenticated;

-- Cash paid for an intershop stock transfer is booked in both shop sessions.
create or replace function public.record_transfer_cash_payment(target_transfer_id uuid, amount_lyd numeric, paid_at date, source_session_id uuid, destination_session_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.stock_transfers%rowtype; paid_total numeric(14,2); settlement_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into t from public.stock_transfers where id=target_transfer_id for update;
  if not found or t.state not in ('in_transit','received') then raise exception 'sent transfer not found'; end if;
  if not public.user_has_shop_permission(t.source_shop_id,'inventory.transfer') or not public.user_has_shop_permission(t.destination_shop_id,'inventory.transfer') then raise exception 'transfer settlement permission required in both shops'; end if;
  if amount_lyd<=0 then raise exception 'payment must be positive'; end if;
  if not exists(select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id=cs.id where cs.id=source_session_id and cs.shop_id=t.source_shop_id and cs.state='open' and cm.user_id=auth.uid()) then raise exception 'employee must be authorized on source shop cash session'; end if;
  if not exists(select 1 from public.cash_sessions cs join public.cash_session_members cm on cm.session_id=cs.id where cs.id=destination_session_id and cs.shop_id=t.destination_shop_id and cs.state='open' and cm.user_id=auth.uid()) then raise exception 'employee must be authorized on destination shop cash session'; end if;
  select coalesce(sum(ics.amount_lyd),0) into paid_total from public.intershop_cash_settlements ics where ics.transfer_id=t.id;
  if paid_total+amount_lyd>t.value_lyd then raise exception 'payment exceeds transfer value'; end if;
  insert into public.intershop_cash_settlements(transfer_id,source_shop_id,destination_shop_id,source_cash_session_id,destination_cash_session_id,paid_by,paid_at,amount_lyd)
    values(t.id,t.source_shop_id,t.destination_shop_id,source_session_id,destination_session_id,auth.uid(),coalesce(paid_at,current_date),amount_lyd) returning id into settlement_id;
  return settlement_id;
end;
$$;
revoke all on function public.record_transfer_cash_payment(uuid,numeric,date,uuid,uuid) from public, anon;
grant execute on function public.record_transfer_cash_payment(uuid,numeric,date,uuid,uuid) to authenticated;

-- Close and reconcile the session's cash and card totals from recorded operations.
create or replace function public.close_cash_session(target_session_id uuid, p_counted_cash_lyd numeric, p_counted_card_lyd numeric, p_counted_cash_usd numeric, p_counted_card_usd numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype; cash_in_lyd numeric(12,2); cash_out_lyd numeric(12,2); card_in_lyd numeric(12,2); card_out_lyd numeric(12,2); cash_in_usd numeric(12,2); card_in_usd numeric(12,2); cash_expected_lyd numeric(12,2); card_expected_lyd numeric(12,2); cash_expected_usd numeric(12,2); card_expected_usd numeric(12,2);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select * into cs from public.cash_sessions where id=target_session_id for update;
  if not found or cs.state<>'open' then raise exception 'open cash session not found'; end if;
  if not public.user_has_shop_permission(cs.shop_id,'cash.close') then raise exception 'cash close permission required'; end if;
  if p_counted_cash_lyd is null or p_counted_card_lyd is null or p_counted_cash_usd is null or p_counted_card_usd is null or least(p_counted_cash_lyd,p_counted_card_lyd,p_counted_cash_usd,p_counted_card_usd)<0 then
    raise exception 'enter non-negative counted totals for LYD and USD cash and card';
  end if;
  select coalesce(sum(amount_lyd) filter(where method='cash'),0), coalesce(sum(amount_lyd) filter(where method='card'),0)
    into cash_in_lyd,card_in_lyd from public.customer_payments where cash_session_id=cs.id;
  select cash_in_lyd+coalesce(sum(amount_lyd),0) into cash_in_lyd from public.intershop_cash_settlements where source_cash_session_id=cs.id;
  select coalesce(sum(amount_lyd) filter(where method='cash'),0), coalesce(sum(amount_lyd) filter(where method='card'),0)
    into cash_out_lyd,card_out_lyd from public.expenses where cash_session_id=cs.id;
  select cash_out_lyd+coalesce((select sum(amount_lyd) from public.intershop_cash_settlements where destination_cash_session_id=cs.id),0)+coalesce(sum(amount_lyd) filter(where method='cash'),0),card_out_lyd+coalesce(sum(amount_lyd) filter(where method='card'),0),
    coalesce(sum(amount_usd) filter(where method='cash'),0),coalesce(sum(amount_usd) filter(where method='card'),0)
    into cash_out_lyd,card_out_lyd,cash_in_usd,card_in_usd from public.supplier_bill_payments where cash_session_id=cs.id;
  cash_expected_lyd:=cs.opening_cash_lyd+cash_in_lyd-cash_out_lyd;
  card_expected_lyd:=cs.opening_card_lyd+card_in_lyd-card_out_lyd;
  cash_expected_usd:=cs.opening_cash_usd+cash_in_usd;
  card_expected_usd:=cs.opening_card_usd+card_in_usd;
  update public.cash_sessions set state='closed',closed_by=auth.uid(),closed_at=now(),counted_cash_lyd=p_counted_cash_lyd,
    counted_card_lyd=p_counted_card_lyd,counted_cash_usd=p_counted_cash_usd,counted_card_usd=p_counted_card_usd,
    difference_lyd=p_counted_cash_lyd-cash_expected_lyd,card_difference_lyd=p_counted_card_lyd-card_expected_lyd,
    cash_difference_usd=p_counted_cash_usd-cash_expected_usd,card_difference_usd=p_counted_card_usd-card_expected_usd where id=cs.id;
  return jsonb_build_object('expected_cash_lyd',cash_expected_lyd,'counted_cash_lyd',p_counted_cash_lyd,'cash_difference_lyd',p_counted_cash_lyd-cash_expected_lyd,
    'expected_card_lyd',card_expected_lyd,'counted_card_lyd',p_counted_card_lyd,'card_difference_lyd',p_counted_card_lyd-card_expected_lyd,
    'expected_cash_usd',cash_expected_usd,'counted_cash_usd',p_counted_cash_usd,'cash_difference_usd',p_counted_cash_usd-cash_expected_usd,
    'expected_card_usd',card_expected_usd,'counted_card_usd',p_counted_card_usd,'card_difference_usd',p_counted_card_usd-card_expected_usd);
end;
$$;
revoke all on function public.close_cash_session(uuid,numeric,numeric,numeric,numeric) from public, anon;
grant execute on function public.close_cash_session(uuid,numeric,numeric,numeric,numeric) to authenticated;

-- Keep audit entries append-only for browser roles.
revoke update, delete on public.audit_events from authenticated;
