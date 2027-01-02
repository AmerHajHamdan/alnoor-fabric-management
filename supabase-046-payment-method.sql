-- 046: a payment recorded with the wrong way of paying can be corrected. Run once, after supabase-045-shop-settings.sql.
begin;

alter table public.treasury_entries drop constraint treasury_entries_kind_check,
  add constraint treasury_entries_kind_check check (kind in ('session_close','deposit','withdrawal','move','supplier_payment','supplier_payment_cancelled','payroll_payment','payroll_payment_cancelled','shop_expense','shop_expense_cancelled','card_fee','payment_method'));

-- While the drawer is open its sums follow by themselves, and whoever collects may correct. After closing only who manages
-- the treasury may, and says where the money was counted then:
--   p_miscounted false: it was counted where it belongs, so the count stands and only the difference is corrected;
--   p_miscounted true: it was counted under the wrong way, so the count and the treasury move and the difference stands.
-- Bank transfers are never counted at closing: what is recorded is what went to the treasury's bank.
create function public.change_payment_method(p_payment_id uuid, p_method text, p_miscounted boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  pay public.customer_payments%rowtype; cs public.cash_sessions%rowtype; customer uuid; number text; ids uuid[]; total numeric; old text;
  to_cash numeric := 0; to_card numeric := 0; treasury_cash numeric := 0; treasury_bank numeric := 0; new_fee numeric; fee_change numeric := 0;
begin
  select * into pay from public.customer_payments where id = p_payment_id for update;
  if not found or not public.user_has_shop_permission(pay.shop_id, 'invoice.collect') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_method is null or p_method not in ('cash','card','bank_transfer') or pay.method not in ('cash','card','bank_transfer') or p_miscounted is null then raise exception 'invalid payment'; end if;
  select * into cs from public.cash_sessions where id = pay.cash_session_id for update;
  if cs.state = 'closed' and not public.user_has_shop_permission(pay.shop_id, 'treasury.manage') then raise exception 'method after closing'; end if;
  old := pay.method;
  -- The same request sent again finds it done.
  if old = p_method then return jsonb_build_object('amount', pay.amount_lyd, 'parts', 1, 'closed', cs.state = 'closed', 'cash', 0, 'bank', 0); end if;
  select customer_id, invoice_number into customer, number from public.invoices where id = pay.invoice_id;
  -- One amount paid against several invoices was written as several payments at the same moment; they change together.
  select array_agg(p.id), sum(p.amount_lyd) into ids, total from public.customer_payments p join public.invoices i on i.id = p.invoice_id
    where p.cash_session_id = cs.id and p.created_at = pay.created_at and p.received_by = pay.received_by and p.method = old and i.customer_id is not distinct from customer;
  update public.customer_payments set method = p_method where id = any(ids);

  if cs.state = 'closed' then
    to_cash := case when p_method = 'cash' then total when old = 'cash' then -total else 0 end;
    to_card := case when p_method = 'card' then total when old = 'card' then -total else 0 end;
    if p_miscounted then
      if cs.counted_cash_lyd + to_cash < 0 or cs.counted_card_lyd + to_card < 0 then raise exception 'count too low'; end if;
      new_fee := round((cs.counted_card_lyd + to_card) * coalesce(cs.card_fee_rate, 0) / 100, 2);
      fee_change := new_fee - cs.card_fee_lyd;
      update public.cash_sessions set counted_cash_lyd = counted_cash_lyd + to_cash, counted_card_lyd = counted_card_lyd + to_card, card_fee_lyd = new_fee where id = cs.id;
      treasury_cash := to_cash;
      treasury_bank := -to_cash;
    else
      update public.cash_sessions set difference_lyd = difference_lyd - to_cash, card_difference_lyd = card_difference_lyd - to_card where id = cs.id;
      treasury_bank := case when p_method = 'bank_transfer' then total when old = 'bank_transfer' then -total else 0 end;
    end if;
    insert into public.treasury_entries(shop_id, account, amount_lyd, kind, reference_id, details, created_by)
      select cs.shop_id, x.account, x.amount, x.kind, pay.id, number, auth.uid()
      from (values ('cash', treasury_cash, 'payment_method'), ('bank', treasury_bank, 'payment_method'), ('bank', -fee_change, 'card_fee')) as x(account, amount, kind) where x.amount <> 0;
  end if;
  insert into public.audit_events(company_id, shop_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    select company_id, id, auth.uid(), 'customer_payments.method', 'customer_payments', pay.id, jsonb_build_object('method', old),
      jsonb_build_object('method', p_method, 'amount', total, 'number', number, 'shop_id', id, 'closed', cs.state = 'closed') from public.shops where id = pay.shop_id;
  return jsonb_build_object('amount', total, 'parts', cardinality(ids), 'closed', cs.state = 'closed', 'cash', treasury_cash, 'bank', treasury_bank - fee_change);
end;
$$;
revoke all on function public.change_payment_method(uuid,text,boolean) from public, anon;
grant execute on function public.change_payment_method(uuid,text,boolean) to authenticated;

commit;
