-- 042: deleting an invoice brought over from the old system is a permission that management may give to one employee or manager,
-- shop by shop, and take back. Nobody has it by role. Run once, after supabase-041-delete-unused.sql.
begin;

-- Same as 025, plus invoice.delete.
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
        when permission_code = 'treasury.view' and sm.permission_overrides ->> 'treasury.manage' = 'true' then true
        when sm.role = 'executive' then true
        when sm.role = 'shop_manager' then permission_code not in ('treasury.manage','profit.view','invoice.delete')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit','treasury.view','treasury.manage','profit.view','invoice.delete')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','sale.discount','invoice.collect','cash.open','cash.close','expense.create','return.request')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','treasury.view','treasury.manage','profit.view','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','sale.discount','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','inventory.adjust','return.request','return.approve','invoice.edit','invoice.delete','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- Same as 040, but for whoever has invoice.delete in the invoice's shop. The change log says who did it.
create or replace function public.delete_past_invoice(p_invoice_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare inv public.invoices%rowtype; company uuid; was jsonb;
begin
  select * into inv from public.invoices where id = p_invoice_id for update;
  select company_id into company from public.shops where id = inv.shop_id;
  if company is null or not public.user_has_shop_permission(inv.shop_id, 'invoice.delete') then raise exception 'permission required' using errcode = '42501'; end if;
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

commit;
