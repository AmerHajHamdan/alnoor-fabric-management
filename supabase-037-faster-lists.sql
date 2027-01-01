-- 037: the invoices and customers screens stay fast as sales grow. Run once, after supabase-036-workers.sql.
-- Who may see what does not change. Before this the database asked about the shop again for every row, and each
-- screen read every invoice and payment ever made; now it asks once, adds up by itself and sends one page.
begin;

-- The same shops as user_has_shop_access and user_has_shop_permission, as a list.
create function public.user_shop_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from public.shops s where public.user_has_shop_access(s.id)
$$;
create function public.user_shop_ids_with(p_code text)
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from public.shops s where public.user_has_shop_permission(s.id, p_code)
$$;
revoke all on function public.user_shop_ids() from public, anon;
grant execute on function public.user_shop_ids() to authenticated;
revoke all on function public.user_shop_ids_with(text) from public, anon;
grant execute on function public.user_shop_ids_with(text) to authenticated;

alter policy invoices_shop_read on public.invoices using (shop_id in (select public.user_shop_ids()));
alter policy customer_payments_shop_read on public.customer_payments using (shop_id in (select public.user_shop_ids()));
alter policy customer_deposits_read on public.customer_deposits using (shop_id in (select public.user_shop_ids()));
alter policy returns_shop_read on public.return_requests using (shop_id in (select public.user_shop_ids()));
alter policy customers_shop_read on public.customers using (shop_id in (select public.user_shop_ids()));
alter policy cash_sessions_shop_read on public.cash_sessions using (shop_id in (select public.user_shop_ids()));
alter policy expenses_read on public.expenses using (shop_id in (select public.user_shop_ids()));
alter policy treasury_entries_read on public.treasury_entries using (shop_id in (select public.user_shop_ids_with('treasury.view')));
-- The invoice and the return are themselves read through the policies above.
alter policy invoice_lines_read on public.invoice_lines using (exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id));
alter policy return_lines_read on public.return_lines using (exists (select 1 from public.return_requests r where r.id = return_lines.return_id));

-- One policy "for all" was also tried on every row read. Whoever manages a shop's customers reads them already.
alter policy customers_shop_manage on public.customers using (shop_id in (select public.user_shop_ids_with('customer.manage')));

create index invoices_customer_idx on public.invoices(customer_id);
create index invoices_newest_idx on public.invoices(created_at desc, id);

-- One page of invoices, newest first, with what is left on each. They run with the caller's own rights, so the policies decide.
create function public.invoice_page(p_shop_ids uuid[], p_filter text, p_search text, p_limit integer, p_invoice_id uuid default null)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with paid as materialized (
    select invoice_id, sum(amount_lyd) as amount from public.customer_payments where shop_id = any(p_shop_ids) and (p_invoice_id is null or invoice_id = p_invoice_id) group by invoice_id
  ), waiting as materialized (
    select distinct invoice_id from public.return_requests where shop_id = any(p_shop_ids) and state = 'pending'
  ), rows as materialized (
    select i.id, i.shop_id, i.kind, i.invoice_number, i.customer_id, c.name as customer, i.created_by, i.sale_date, i.created_at, i.subtotal_lyd, i.discount_lyd, i.total_lyd, i.returned_lyd, i.refunded_lyd, i.note,
      coalesce(p.amount, 0) - i.refunded_lyd as paid_lyd, i.total_lyd - i.returned_lyd + i.refunded_lyd - coalesce(p.amount, 0) as due_lyd
    from public.invoices i left join paid p on p.invoice_id = i.id left join public.customers c on c.id = i.customer_id
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and (p_invoice_id is null or i.id = p_invoice_id)
  ), found as materialized (
    select r.* from rows r join public.shops s on s.id = r.shop_id
    where case p_filter when 'all' then true when 'returns' then r.id in (select invoice_id from waiting) else r.due_lyd > 0 end
      and (coalesce(trim(p_search), '') = '' or position(lower(trim(p_search)) in lower(concat_ws(' ', case when r.kind = 'opening' then 'رصيد سابق' else r.invoice_number end,
        case when r.customer_id is null then 'بيع مباشر' else r.customer end, r.sale_date, to_char(r.sale_date, 'DD/MM/YYYY'), s.name))) > 0)
  )
  select jsonb_build_object('count', (select count(*) from found), 'due', (select coalesce(sum(due_lyd), 0) from found), 'waiting', (select count(*) from waiting),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]') from (select * from found order by created_at desc, id limit least(greatest(p_limit, 1), 1000)) x))
$$;

-- Each customer's invoices added up, and the money left with the shop. Only customers who have any.
create function public.customer_totals(p_shop_ids uuid[])
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with sums as (
    select i.customer_id, count(*) as invoices, count(*) filter (where i.kind <> 'opening') as sales, sum(i.total_lyd - i.returned_lyd) as total, sum(coalesce(p.amount, 0) - i.refunded_lyd) as paid
    from public.invoices i left join (select invoice_id, sum(amount_lyd) as amount from public.customer_payments where shop_id = any(p_shop_ids) group by invoice_id) p on p.invoice_id = i.id
    where i.shop_id = any(p_shop_ids) and i.state = 'posted' and i.customer_id is not null group by i.customer_id
  )
  select coalesce(jsonb_object_agg(customer_id, jsonb_build_object('invoices', invoices, 'sales', sales, 'total', total, 'paid', paid)), '{}') from sums
$$;

revoke all on function public.invoice_page(uuid[],text,text,integer,uuid) from public, anon;
grant execute on function public.invoice_page(uuid[],text,text,integer,uuid) to authenticated;
revoke all on function public.customer_totals(uuid[]) from public, anon;
grant execute on function public.customer_totals(uuid[]) to authenticated;

commit;
