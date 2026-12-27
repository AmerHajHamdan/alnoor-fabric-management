-- 016: before opening day. Run once, after supabase-015-stock-import.sql.
begin;

-- The company exists; nobody else should be able to start one here.
revoke all on function public.create_company(text) from public, anon, authenticated;

create index customer_payments_invoice_idx on public.customer_payments(invoice_id);

-- The change log is read by management only and written only by the database itself.
drop policy audit_insert on public.audit_events;
revoke insert on public.audit_events from authenticated;
alter policy audit_read on public.audit_events using (public.user_is_company_executive(company_id));
create index audit_events_company_date_idx on public.audit_events(company_id, created_at desc, id);

-- More of what management edits keeps its before and after values. The argument names the key column.
create or replace function public.audit_record_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; row_new jsonb := to_jsonb(new); row_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  if auth.uid() is null or (tg_op = 'UPDATE' and row_new - 'updated_at' - 'updated_by' = row_old - 'updated_at' - 'updated_by') then return new; end if;
  if tg_table_name = 'customers' then select company_id into company from public.shops where id = (row_new ->> 'shop_id')::uuid;
  elsif tg_table_name = 'product_costs' then select company_id into company from public.products where id = (row_new ->> 'product_id')::uuid;
  else company := (row_new ->> 'company_id')::uuid; end if;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (company, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, (row_new ->> tg_argv[0])::uuid, row_old, row_new);
  return new;
end;
$$;
revoke all on function public.audit_record_change() from public, anon, authenticated;
create trigger shops_audit after insert or update on public.shops for each row execute function public.audit_record_change('id');
create trigger warehouses_audit after insert or update on public.warehouses for each row execute function public.audit_record_change('id');
create trigger customers_audit after update on public.customers for each row execute function public.audit_record_change('id');
create trigger marketers_audit after update on public.marketers for each row execute function public.audit_record_change('id');
create trigger product_costs_audit after update on public.product_costs for each row execute function public.audit_record_change('product_id');

-- Management downloads a copy of everything, so it may read salaries and the recorded purchase prices directly too.
grant select on public.employee_salaries, public.payroll_entries to authenticated;
create policy employee_salaries_read on public.employee_salaries for select to authenticated using (exists (
  select 1 from public.shops s where s.id = shop_id and public.user_is_company_executive(s.company_id)));
create policy payroll_entries_read on public.payroll_entries for select to authenticated using (exists (
  select 1 from public.shops s where s.id = shop_id and public.user_is_company_executive(s.company_id)));
grant select on public.invoice_line_costs to authenticated;
create policy invoice_line_costs_read on public.invoice_line_costs for select to authenticated using (exists (
  select 1 from public.invoice_lines l join public.invoices i on i.id = l.invoice_id join public.shops s on s.id = i.shop_id
  where l.id = invoice_line_id and public.user_is_company_executive(s.company_id)));

-- Remembers when a copy was last downloaded, on whichever device.
create or replace function public.record_backup()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid;
begin
  select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  if company is null then raise exception 'permission required' using errcode = '42501'; end if;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id) values (company, auth.uid(), 'backup.download', 'companies', company);
end;
$$;
revoke all on function public.record_backup() from public, anon;
grant execute on function public.record_backup() to authenticated;

commit;
