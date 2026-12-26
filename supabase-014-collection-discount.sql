-- 014: a discount given while collecting, such as what the marketer keeps. Run once, after supabase-013-customer-tags.sql.
-- It is a discount on the invoice itself: the debt falls by the money received and the discount together, while only
-- the money enters the drawer. The sale's own day therefore shows the lower total from then on.
begin;

alter table public.customer_payments add column discount_lyd numeric(12,2) not null default 0 check (discount_lyd >= 0);

-- Same as 005, plus the discount. Pages opened before this change leave it out and go on working.
drop function public.record_collection(uuid,numeric,text,uuid);
create or replace function public.record_collection(p_invoice_id uuid, p_amount numeric, p_method text, p_request_id uuid, p_discount numeric default 0)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; session uuid; paid numeric; new_id uuid;
begin
  select * into inv from public.invoices where id = p_invoice_id and state = 'posted' for update;
  if not found or not public.user_has_shop_permission(inv.shop_id, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid payment'; end if;
  select id into new_id from public.customer_payments where request_id = p_request_id and invoice_id = inv.id;
  if found then return new_id; end if;
  session := public.require_open_session(inv.shop_id);
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_method is null or p_method not in ('cash','card','bank_transfer') then raise exception 'invalid payment'; end if;
  if p_discount is null or not p_discount >= 0 or p_discount > 99999999 or p_discount <> round(p_discount, 2) then raise exception 'invalid amount'; end if;
  if p_discount > 0 then
    if not public.user_has_shop_permission(inv.shop_id, 'sale.discount') then raise exception 'discount not allowed'; end if;
    -- Goods already returned were valued at the old total, and a lower one would no longer add up.
    if exists (select 1 from public.return_requests where invoice_id = inv.id and state in ('pending', 'completed')) then raise exception 'discount after return'; end if;
  end if;
  select coalesce(sum(amount_lyd), 0) into paid from public.customer_payments where invoice_id = inv.id;
  if paid - inv.refunded_lyd + p_amount + p_discount > inv.total_lyd - inv.returned_lyd then raise exception 'payment exceeds balance'; end if;
  insert into public.customer_payments(invoice_id, shop_id, cash_session_id, received_by, amount_lyd, method, request_id, discount_lyd)
    values (inv.id, inv.shop_id, session, auth.uid(), p_amount, p_method, p_request_id, p_discount) returning id into new_id;
  if p_discount > 0 then update public.invoices set discount_lyd = discount_lyd + p_discount, total_lyd = total_lyd - p_discount where id = inv.id; end if;
  return new_id;
end;
$$;
revoke all on function public.record_collection(uuid,numeric,text,uuid,numeric) from public, anon;
grant execute on function public.record_collection(uuid,numeric,text,uuid,numeric) to authenticated;

-- Same as 012, except: the amount owed at the start is kept apart from discounts given since.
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
  if p_amount < paid + inv.discount_lyd then raise exception 'opening balance already collected'; end if;
  if p_amount = 0 then delete from public.invoices where id = inv.id;
  else update public.invoices set subtotal_lyd = p_amount, total_lyd = p_amount - discount_lyd where id = inv.id; end if;
end;
$$;
create or replace function public.set_opening_balance(p_customer_id uuid, p_amount numeric)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare shop record; old numeric;
begin
  select s.id, s.company_id into shop from public.customers c join public.shops s on s.id = c.shop_id where c.id = p_customer_id for update of c;
  if not found or not public.user_is_company_executive(shop.company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  select subtotal_lyd into old from public.invoices where customer_id = p_customer_id and kind = 'opening';
  perform public.put_opening_balance(shop.id, p_customer_id, p_amount);
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (shop.company_id, auth.uid(), 'customers.opening_balance', 'customers', p_customer_id, jsonb_build_object('amount', coalesce(old, 0)), jsonb_build_object('amount', p_amount));
end;
$$;

commit;
