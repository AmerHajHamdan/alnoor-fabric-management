-- 020: a return is done at once by whoever may make one; nobody approves it. Run once, after supabase-019-customer-at-sale.sql.
-- return.approve now only decides who may hand a customer's deposit back (see 017).
begin;

-- Same as 017, except: return.request is enough. Requests left waiting from before are finished or refused with it.
create or replace function public.decide_return(p_return_id uuid, p_approve boolean, p_refund_method text, p_expected_refund numeric, p_note text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare ret public.return_requests%rowtype; inv public.invoices%rowtype; ln record; target record; session uuid; paid numeric; refund numeric;
begin
  -- The invoice is locked first, as in collections, so a payment and a refund cannot cross.
  select i.* into inv from public.invoices i join public.return_requests r on r.invoice_id = i.id where r.id = p_return_id for update of i;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'return.request') then raise exception 'permission required' using errcode = '42501'; end if;
  select * into ret from public.return_requests where id = p_return_id for update;
  if p_approve is null then raise exception 'invalid return'; end if;
  if ret.state <> 'pending' then
    -- A repeated send of the same decision gets the same answer.
    if ret.approved_by = auth.uid() and (ret.state = 'completed') = p_approve then
      return jsonb_build_object('state', ret.state, 'value', ret.value_lyd, 'refund', ret.refund_lyd);
    end if;
    raise exception 'return already decided';
  end if;
  if not p_approve then
    update public.return_requests set state = 'rejected', approved_by = auth.uid(), approved_at = now(), decision_note = nullif(left(trim(p_note), 500), '') where id = ret.id;
    return jsonb_build_object('state', 'rejected', 'value', ret.value_lyd, 'refund', 0);
  end if;

  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  refund := greatest(0, ret.value_lyd - ((inv.total_lyd - inv.returned_lyd) - (paid - inv.refunded_lyd)));
  if p_expected_refund is distinct from refund then raise exception 'refund changed'; end if;
  if refund > 0 then
    if p_refund_method is null or p_refund_method not in ('cash','card','bank_transfer','deposit') or (p_refund_method = 'deposit' and inv.customer_id is null) then raise exception 'invalid payment'; end if;
    -- Money kept as the customer's deposit does not leave the drawer.
    if p_refund_method <> 'deposit' then
      select id into session from public.cash_sessions where shop_id = inv.shop_id and state = 'open' for share;
      if not found then raise exception 'no open session'; end if;
    end if;
  end if;

  select company_id, warehouse_id into target from public.shops where id = inv.shop_id;
  for ln in select l.variant_id, sum(rl.quantity) as quantity from public.return_lines rl join public.invoice_lines l on l.id = rl.invoice_line_id
    where rl.return_id = ret.id group by l.variant_id order by l.variant_id loop
    insert into public.stock_levels(warehouse_id, variant_id, quantity) values (target.warehouse_id, ln.variant_id, ln.quantity)
      on conflict (warehouse_id, variant_id) do update set quantity = public.stock_levels.quantity + excluded.quantity, updated_at = now();
    insert into public.stock_movements(company_id, shop_id, warehouse_id, variant_id, movement_type, quantity_delta, reference_type, reference_id, actor_id, reason)
      values (target.company_id, inv.shop_id, target.warehouse_id, ln.variant_id, 'return', ln.quantity, 'return', ret.id, auth.uid(), ret.reason);
  end loop;
  update public.invoices set returned_lyd = returned_lyd + ret.value_lyd, refunded_lyd = refunded_lyd + refund where id = inv.id;
  update public.return_requests set state = 'completed', approved_by = auth.uid(), approved_at = now(), completed_on = public.business_today(),
    refund_lyd = refund, refund_method = case when refund > 0 then p_refund_method end, cash_session_id = session, decision_note = nullif(left(trim(p_note), 500), '') where id = ret.id;
  return jsonb_build_object('state', 'completed', 'value', ret.value_lyd, 'refund', refund);
end;
$$;

-- The request and its completion in one step: both happen or neither. A repeated send gets the same answer.
create or replace function public.record_return(p_invoice_id uuid, p_items jsonb, p_reason text, p_refund_method text, p_expected_refund numeric, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return public.decide_return(public.request_return(p_invoice_id, p_items, p_reason, p_refund_method, p_request_id), true, p_refund_method, p_expected_refund, null);
end;
$$;
revoke all on function public.record_return(uuid,jsonb,text,text,numeric,uuid) from public, anon;
grant execute on function public.record_return(uuid,jsonb,text,text,numeric,uuid) to authenticated;

commit;
