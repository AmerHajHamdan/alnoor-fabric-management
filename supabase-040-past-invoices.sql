-- 040: a customer's invoices from the system before this one, as they were: number, date, items and what was paid.
-- Run once, after supabase-039-settings.sql. They touch no stock, no drawer and no sales report, because the stock
-- and the past sales brought over already include them. What is left on them is collected like any other invoice.
begin;

alter table public.invoices drop constraint invoices_kind_check, add constraint invoices_kind_check check (kind in ('sale','opening','past'));
alter table public.invoices drop constraint invoices_opening_check, add constraint invoices_opening_check
  check (case when kind in ('opening','past') then customer_id is not null and cash_session_id is null else cash_session_id is not null end);

-- Money received before this system was in no drawer here.
alter table public.customer_payments alter column cash_session_id drop not null;
alter table public.customer_payments drop constraint customer_payments_method_check,
  add constraint customer_payments_method_check check (method in ('cash','card','bank_transfer','deposit','past')),
  add constraint customer_payments_past_check check ((method = 'past') = (cash_session_id is null));

-- What it was: cash, card, goods brought back.
alter table public.customer_payments add column note text check (char_length(note) between 1 and 200);

-- Some things sold then are not in this system's list of items. They are kept by name, and cannot come back to the stock.
alter table public.invoice_lines alter column variant_id drop not null;
create function public.returned_item_is_listed()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.invoice_lines where id = new.invoice_line_id and variant_id is null) then raise exception 'item not listed'; end if;
  return new;
end;
$$;
create trigger return_lines_listed before insert on public.return_lines for each row execute function public.returned_item_is_listed();
revoke all on function public.returned_item_is_listed() from public, anon, authenticated;

-- p_rows: [{number, sold_at, note, discount, lines: [{code, color, name, unit, quantity, price, total}], payments: [{paid_at, amount, discount, note}]}].
-- A line has the code and colour of an item here, or only the name and unit of one that is not here.
-- All or nothing. An invoice that is already there is left as it is.
create function public.load_past_invoices(p_customer_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare who public.customers%rowtype; company uuid; r record; ln record; item record; new_id uuid; subtotal numeric; less numeric; paid numeric; name text;
  added integer := 0; skipped integer := 0; billed numeric := 0; owed numeric := 0;
begin
  select * into who from public.customers where id = p_customer_id for update;
  select company_id into company from public.shops where id = who.shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if who.archived_at is not null then raise exception 'customer not in shop'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'invalid import'; end if;
  -- One old debt and the invoices it is made of would count the same money twice.
  if exists (select 1 from public.invoices where customer_id = who.id and kind = 'opening') then raise exception 'customer has opening balance'; end if;
  for r in select * from jsonb_to_recordset(p_rows) as x(number text, sold_at timestamptz, note text, discount numeric, lines jsonb, payments jsonb) loop
    -- The shop's own numbering reads the digits at the end of every number, so this one ends with letters.
    name := trim(r.number) || '-ODOO';
    if nullif(trim(r.number), '') is null or char_length(name) > 40 or r.sold_at is null or r.sold_at > now() or jsonb_typeof(r.lines) is distinct from 'array' or jsonb_array_length(r.lines) = 0
      or coalesce(r.discount, 0) < 0 then raise exception 'invalid import' using detail = coalesce(r.number, ''); end if;
    if exists (select 1 from public.invoices where shop_id = who.shop_id and invoice_number = name) then skipped := skipped + 1; continue; end if;
    select sum(x.total) into subtotal from jsonb_to_recordset(r.lines) as x(total numeric);
    -- What was let off while paying is part of the invoice's discount, as in collections.
    select coalesce(r.discount, 0) + coalesce(sum(x.discount), 0) into less from jsonb_to_recordset(coalesce(r.payments, '[]')) as x(discount numeric);
    insert into public.invoices(shop_id, invoice_number, customer_id, created_by, sale_date, created_at, subtotal_lyd, discount_lyd, total_lyd, state, kind, note)
      values (who.shop_id, name, who.id, auth.uid(), (r.sold_at at time zone 'Africa/Tripoli')::date, r.sold_at, subtotal, less, subtotal - less, 'posted', 'past', nullif(trim(r.note), ''))
      returning id into new_id;
    for ln in select * from jsonb_to_recordset(r.lines) as x(code text, color text, name text, unit text, quantity numeric, price numeric, total numeric) loop
      if ln.code is null then select null::uuid as id, nullif(trim(ln.name), '') as code, nullif(trim(ln.name), '') as name, '' as color_code, '' as color_name, ln.unit as unit into item;
      else select v.id, p.code, p.name, v.color_code, v.color_name, v.unit into item from public.product_variants v join public.products p on p.id = v.product_id
        where p.company_id = company and p.code = ln.code and v.color_code = ln.color; end if;
      if not found or item.name is null then raise exception 'unknown item' using detail = concat_ws(' / ', r.number, ln.code, ln.color, ln.name); end if;
      if ln.quantity <> round(ln.quantity, 2) or abs(ln.quantity * ln.price - ln.total) > 0.05 then raise exception 'invalid import' using detail = concat_ws(' / ', r.number, ln.code, ln.color); end if;
      insert into public.invoice_lines(invoice_id, variant_id, product_code_snapshot, product_name_snapshot, color_code_snapshot, color_name_snapshot, unit, quantity, unit_price_lyd, line_total_lyd)
        values (new_id, item.id, item.code, item.name, item.color_code, item.color_name, item.unit, ln.quantity, ln.price, ln.total);
    end loop;
    insert into public.customer_payments(invoice_id, shop_id, received_by, received_at, amount_lyd, discount_lyd, method, note, created_at)
      select new_id, who.shop_id, auth.uid(), (x.paid_at at time zone 'Africa/Tripoli')::date, x.amount, coalesce(x.discount, 0), 'past', nullif(trim(x.note), ''), x.paid_at
      from jsonb_to_recordset(coalesce(r.payments, '[]')) as x(paid_at timestamptz, amount numeric, discount numeric, note text);
    select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = new_id;
    if paid > subtotal - less then raise exception 'payment exceeds balance' using detail = r.number; end if;
    added := added + 1; billed := billed + subtotal - less; owed := owed + subtotal - less - paid;
  end loop;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, after_data)
    values (company, auth.uid(), 'customers.past_invoices', 'customers', who.id, jsonb_build_object('name', who.name, 'added', added, 'skipped', skipped, 'total', billed, 'owed', owed));
  return jsonb_build_object('added', added, 'skipped', skipped, 'total', billed, 'owed', owed);
end;
$$;
revoke all on function public.load_past_invoices(uuid,jsonb) from public, anon;
grant execute on function public.load_past_invoices(uuid,jsonb) to authenticated;

-- Management may take one out again, with the payments that came with it. What was left on it leaves the debt.
-- Not after money was collected here or goods came back: those are this system's own records.
create function public.delete_past_invoice(p_invoice_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; company uuid; was jsonb;
begin
  select * into inv from public.invoices where id = p_invoice_id for update;
  select company_id into company from public.shops where id = inv.shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if inv.kind <> 'past' then raise exception 'only past invoices can be deleted'; end if;
  if exists (select 1 from public.customer_payments where invoice_id = inv.id and method <> 'past') or exists (select 1 from public.return_requests where invoice_id = inv.id) then raise exception 'past invoice in use'; end if;
  -- All of it stays in the change log.
  was := to_jsonb(inv) || jsonb_build_object('name', (select c.name from public.customers c where c.id = inv.customer_id),
    'lines', (select jsonb_agg(to_jsonb(l)) from public.invoice_lines l where l.invoice_id = inv.id), 'payments', (select jsonb_agg(to_jsonb(p)) from public.customer_payments p where p.invoice_id = inv.id));
  delete from public.customer_payments where invoice_id = inv.id;
  delete from public.invoice_lines where invoice_id = inv.id;
  delete from public.invoices where id = inv.id;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (company, auth.uid(), 'customers.past_invoice_deleted', 'invoices', inv.id, was, jsonb_build_object('name', was ->> 'name', 'number', inv.invoice_number, 'total', inv.total_lyd));
end;
$$;
revoke all on function public.delete_past_invoice(uuid) from public, anon;
grant execute on function public.delete_past_invoice(uuid) to authenticated;

-- An old debt beside those invoices would count twice too.
create function public.no_debt_beside_past_invoices()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.invoices where customer_id = new.customer_id and kind = 'past') then raise exception 'customer has past invoices'; end if;
  return new;
end;
$$;
create trigger invoices_one_old_debt before insert on public.invoices for each row when (new.kind = 'opening') execute function public.no_debt_beside_past_invoices();
revoke all on function public.no_debt_beside_past_invoices() from public, anon, authenticated;

-- Same as 017, except: invoices and payments from before this system are not its sales or its money.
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
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and i.kind <> 'past' and i.sale_date between p_from and p_to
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
    'received', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to and method not in ('deposit','past') group by method) t),
    'deposited', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_deposits where shop_id = any(p_shop_ids) and entry_date between p_from and p_to and kind = 'deposit' group by method) t),
    'deposits_returned', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_deposits where shop_id = any(p_shop_ids) and entry_date between p_from and p_to and kind = 'withdrawal' group by method) t),
    'refunded', (select coalesce(jsonb_object_agg(refund_method, total), '{}') from (select refund_method, sum(refund_lyd) as total from public.return_requests
      where shop_id = any(p_shop_ids) and state = 'completed' and completed_on between p_from and p_to and refund_lyd > 0 and refund_method <> 'deposit' group by refund_method) t),
    'spent', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.expenses where shop_id = any(p_shop_ids) and expense_date between p_from and p_to group by method) t),
    'expenses', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.category), '[]') from (select c.name as category, count(*) as entries, sum(e.amount_lyd) as total
      from public.expenses e left join public.expense_categories c on c.id = e.category_id where e.shop_id = any(p_shop_ids) and e.expense_date between p_from and p_to group by c.name) t),
    'collectors', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.user_id), '[]') from (select user_id, sum(amount) as total from (
        select received_by as user_id, amount_lyd as amount from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to and method not in ('deposit','past')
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


commit;
