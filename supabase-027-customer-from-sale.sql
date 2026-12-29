-- 027: the customer from the selling screen: debts of a shop's customers, one payment over several invoices,
-- and a marketer for a customer added while selling. Run once, after supabase-026-employee-details.sql.
begin;

-- Customer id and what is owed, for customers who owe something.
create or replace function public.customer_debts(p_shop_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') and not public.user_has_shop_permission(p_shop_id, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(customer_id, due), '{}') from (
    select i.customer_id, sum(i.total_lyd - i.returned_lyd + i.refunded_lyd - coalesce(p.paid, 0)) as due
    from public.invoices i left join (select invoice_id, sum(amount_lyd) as paid from public.customer_payments where shop_id = p_shop_id group by invoice_id) p on p.invoice_id = i.id
    where i.shop_id = p_shop_id and i.state = 'posted' and i.customer_id is not null group by i.customer_id) t where due > 0);
end;
$$;
revoke all on function public.customer_debts(uuid) from public, anon;
grant execute on function public.customer_debts(uuid) to authenticated;

-- One amount paid against everything a customer owes, the oldest invoice first. Each part is an ordinary collection.
create or replace function public.collect_customer_debt(p_customer_id uuid, p_amount numeric, p_method text, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare shop uuid; first_payment public.customer_payments%rowtype; inv record; rest numeric := p_amount; part numeric; step integer := 0;
begin
  select shop_id into shop from public.customers where id = p_customer_id;
  if shop is null or not public.user_has_shop_permission(shop, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null or p_amount is null or p_amount <= 0 or p_amount > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer-debt:' || p_customer_id, 0));
  -- The first part carries the request's own id, so the same request sent again pays nothing more.
  if not exists (select 1 from public.customer_payments where request_id = p_request_id) then
    for inv in select i.id, i.total_lyd - i.returned_lyd + i.refunded_lyd as owed from public.invoices i
      where i.customer_id = p_customer_id and i.shop_id = shop and i.state = 'posted' order by (i.kind = 'opening') desc, i.sale_date, i.created_at, i.id for update loop
      exit when rest = 0;
      part := least(rest, inv.owed - (select coalesce(sum(amount_lyd), 0) from public.customer_payments where invoice_id = inv.id));
      continue when part <= 0;
      perform public.record_collection(inv.id, part, p_method, case when step = 0 then p_request_id else md5(p_request_id::text || step)::uuid end);
      step := step + 1;
      rest := rest - part;
    end loop;
    if rest > 0 then raise exception 'payment exceeds balance'; end if;
  end if;
  select p.* into first_payment from public.customer_payments p join public.invoices i on i.id = p.invoice_id where p.request_id = p_request_id and i.customer_id = p_customer_id;
  if not found then raise exception 'invalid payment'; end if;
  -- All parts were written in one transaction, so they share its time.
  return (select jsonb_agg(jsonb_build_object('payment_id', p.id, 'invoice_id', i.id, 'kind', i.kind, 'number', i.invoice_number, 'amount', p.amount_lyd) order by (i.kind = 'opening') desc, i.sale_date, i.created_at, i.id)
    from public.customer_payments p join public.invoices i on i.id = p.invoice_id where i.customer_id = p_customer_id and p.received_by = first_payment.received_by and p.created_at = first_payment.created_at);
end;
$$;
revoke all on function public.collect_customer_debt(uuid,numeric,text,uuid) from public, anon;
grant execute on function public.collect_customer_debt(uuid,numeric,text,uuid) to authenticated;

-- Same as 019, plus the marketer.
drop function public.create_sale_customer(uuid,uuid,text,text,text);
create function public.create_sale_customer(p_shop_id uuid, p_customer_id uuid, p_name text, p_phone text, p_area text, p_marketer_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), '');
  new_phone text := nullif(trim(p_phone), '');
  new_area text := nullif(trim(p_area), '');
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_customer_id is null or new_name is null or char_length(new_name) > 120 or char_length(new_phone) > 30 or char_length(new_area) > 120 then raise exception 'invalid customer'; end if;
  if p_marketer_id is not null and not exists (select 1 from public.marketers m join public.shops s on s.company_id = m.company_id where m.id = p_marketer_id and s.id = p_shop_id and m.active) then raise exception 'invalid marketer'; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || p_shop_id, 0));
  -- The page chooses the id, so a repeated request adds one customer.
  if exists (select 1 from public.customers where id = p_customer_id and shop_id = p_shop_id) then return p_customer_id; end if;
  if public.phone_digits(new_phone) <> '' and exists (select 1 from public.customers where shop_id = p_shop_id and archived_at is null and public.phone_digits(phone) = public.phone_digits(new_phone)) then
    raise exception 'phone already used';
  end if;
  insert into public.customers(id, shop_id, name, phone, area, marketer_id) values (p_customer_id, p_shop_id, new_name, new_phone, new_area, p_marketer_id);
  insert into public.audit_events(company_id, shop_id, actor_id, event_type, entity_type, entity_id, after_data)
    select company_id, id, auth.uid(), 'customers.insert', 'customers', p_customer_id, jsonb_build_object('name', new_name, 'phone', new_phone, 'area', new_area, 'marketer_id', p_marketer_id, 'shop_id', id) from public.shops where id = p_shop_id;
  return p_customer_id;
end;
$$;
revoke all on function public.create_sale_customer(uuid,uuid,text,text,text,uuid) from public, anon;
grant execute on function public.create_sale_customer(uuid,uuid,text,text,text,uuid) to authenticated;

commit;
