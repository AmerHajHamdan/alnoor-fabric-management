-- 008: one report for a period. Run once, after supabase-007-treasury-suppliers.sql. Reads only; changes no data.
begin;

-- Sales count on the day of sale and returns on the day they were completed, as on the home page. An item's value is
-- its share of what the invoice came to after the discount, so the items add up to the sales. Choosing items narrows
-- the sales part only; money received, expenses and drawers belong to the whole shop and are then left out.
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
    'received', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to group by method) t),
    'refunded', (select coalesce(jsonb_object_agg(refund_method, total), '{}') from (select refund_method, sum(refund_lyd) as total from public.return_requests
      where shop_id = any(p_shop_ids) and state = 'completed' and completed_on between p_from and p_to and refund_lyd > 0 group by refund_method) t),
    'spent', (select coalesce(jsonb_object_agg(method, total), '{}') from (select method, sum(amount_lyd) as total from public.expenses where shop_id = any(p_shop_ids) and expense_date between p_from and p_to group by method) t),
    'expenses', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.category), '[]') from (select c.name as category, count(*) as entries, sum(e.amount_lyd) as total
      from public.expenses e left join public.expense_categories c on c.id = e.category_id where e.shop_id = any(p_shop_ids) and e.expense_date between p_from and p_to group by c.name) t),
    'collectors', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.user_id), '[]') from (select received_by as user_id, sum(amount_lyd) as total
      from public.customer_payments where shop_id = any(p_shop_ids) and received_at between p_from and p_to group by received_by) t),
    'transfers_in', (select coalesce(sum(amount_lyd), 0) from public.intershop_cash_settlements where source_shop_id = any(p_shop_ids) and paid_at between p_from and p_to),
    'transfers_out', (select coalesce(sum(amount_lyd), 0) from public.intershop_cash_settlements where destination_shop_id = any(p_shop_ids) and paid_at between p_from and p_to),
    -- Shortages and surpluses are kept apart so that one cannot hide the other.
    'drawers', (select jsonb_build_object('closed', count(*),
        'short', coalesce(sum(least(difference_lyd, 0) + least(card_difference_lyd, 0)), 0), 'over', coalesce(sum(greatest(difference_lyd, 0) + greatest(card_difference_lyd, 0)), 0))
      from public.cash_sessions where shop_id = any(p_shop_ids) and state = 'closed' and (closed_at at time zone 'Africa/Tripoli')::date between p_from and p_to),
    -- Owed today, whatever the period.
    'owed', (select coalesce(sum(greatest(i.total_lyd - i.returned_lyd - coalesce(p.paid, 0) + i.refunded_lyd, 0)), 0) from public.invoices i
      left join (select invoice_id, sum(amount_lyd) as paid from public.customer_payments where shop_id = any(p_shop_ids) group by invoice_id) p on p.invoice_id = i.id
      where i.shop_id = any(p_shop_ids) and i.state = 'posted')
  ) into money;
  return result || money;
end;
$$;
revoke all on function public.sales_report(uuid[],date,date,uuid[]) from public, anon;
grant execute on function public.sales_report(uuid[],date,date,uuid[]) to authenticated;

commit;
