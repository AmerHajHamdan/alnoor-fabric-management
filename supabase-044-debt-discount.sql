-- 044: a small discount that settles a debt, given while paying from the selling screen. Run once, after supabase-043-receipt-design.sql.
begin;

drop function public.collect_customer_debt(uuid,numeric,text,uuid);
-- Same as 027, plus the discount. The money and the discount together cover the oldest invoices first. The discount goes
-- on the largest part among them, and to the next only for what does not fit. Pages opened before this change go on working.
create function public.collect_customer_debt(p_customer_id uuid, p_amount numeric, p_method text, p_request_id uuid, p_discount numeric default 0)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  shop uuid; first_payment public.customer_payments%rowtype; inv record; spot record; rest numeric; part numeric; less numeric := p_discount;
  ids uuid[] := '{}'; parts numeric[] := '{}'; cuts numeric[] := '{}'; whole boolean[] := '{}';
begin
  select shop_id into shop from public.customers where id = p_customer_id;
  if shop is null or not public.user_has_shop_permission(shop, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null or p_amount is null or not p_amount > 0 or p_amount > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'invalid payment'; end if;
  if p_discount is null or not p_discount >= 0 or p_discount > 99999999 or p_discount <> round(p_discount, 2) then raise exception 'invalid amount'; end if;
  if p_discount > 0 and not public.user_has_shop_permission(shop, 'sale.discount') then raise exception 'discount not allowed'; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer-debt:' || p_customer_id, 0));
  -- The first part carries the request's own id, so the same request sent again pays nothing more.
  if not exists (select 1 from public.customer_payments where request_id = p_request_id) then
    rest := p_amount + p_discount;
    for inv in select i.id, i.total_lyd - i.returned_lyd + i.refunded_lyd as owed from public.invoices i
      where i.customer_id = p_customer_id and i.shop_id = shop and i.state = 'posted' order by (i.kind = 'opening') desc, i.sale_date, i.created_at, i.id for update loop
      exit when rest = 0;
      part := least(rest, inv.owed - (select coalesce(sum(amount_lyd), 0) from public.customer_payments where invoice_id = inv.id));
      continue when part <= 0;
      ids := ids || inv.id; parts := parts || part; cuts := cuts || 0::numeric;
      -- An invoice with a return takes no discount (see 014).
      whole := whole || not exists (select 1 from public.return_requests where invoice_id = inv.id and state in ('pending', 'completed'));
      rest := rest - part;
    end loop;
    if rest > 0 then raise exception 'payment exceeds balance'; end if;
    -- Every part keeps some money in it, because a payment of nothing is not a payment.
    for spot in select t.part, t.n from unnest(parts, whole) with ordinality as t(part, free, n) where t.free and t.part > 0.01 order by t.part desc, t.n loop
      exit when less = 0;
      cuts[spot.n] := least(less, spot.part - 0.01);
      less := less - cuts[spot.n];
    end loop;
    if less > 0 then
      if false = any(whole) then raise exception 'discount after return'; end if;
      raise exception 'invalid payment';
    end if;
    for step in 1 .. cardinality(ids) loop
      perform public.record_collection(ids[step], parts[step] - cuts[step], p_method, case when step = 1 then p_request_id else md5(p_request_id::text || (step - 1))::uuid end, cuts[step]);
    end loop;
  end if;
  select p.* into first_payment from public.customer_payments p join public.invoices i on i.id = p.invoice_id where p.request_id = p_request_id and i.customer_id = p_customer_id;
  if not found then raise exception 'invalid payment'; end if;
  -- All parts were written in one transaction, so they share its time.
  return (select jsonb_agg(jsonb_build_object('payment_id', p.id, 'invoice_id', i.id, 'kind', i.kind, 'number', i.invoice_number, 'amount', p.amount_lyd, 'discount', p.discount_lyd) order by (i.kind = 'opening') desc, i.sale_date, i.created_at, i.id)
    from public.customer_payments p join public.invoices i on i.id = p.invoice_id where i.customer_id = p_customer_id and p.received_by = first_payment.received_by and p.created_at = first_payment.created_at);
end;
$$;
revoke all on function public.collect_customer_debt(uuid,numeric,text,uuid,numeric) from public, anon;
grant execute on function public.collect_customer_debt(uuid,numeric,text,uuid,numeric) to authenticated;

commit;
