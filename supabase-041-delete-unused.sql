-- 041: management may delete a customer or a supplier that nothing was ever recorded on. Run once, after
-- supabase-040-past-invoices.sql. Anyone with a movement is archived instead: gone from the lists, with the records kept.
begin;

create function public.delete_customer(p_customer_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare who public.customers%rowtype; company uuid;
begin
  select * into who from public.customers where id = p_customer_id for update;
  select company_id into company from public.shops where id = who.shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if exists (select 1 from public.invoices where customer_id = who.id) or exists (select 1 from public.customer_deposits where customer_id = who.id)
    or who.merged_into is not null or exists (select 1 from public.customers where merged_into = who.id) then raise exception 'customer has records'; end if;
  delete from public.customers where id = who.id;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (company, auth.uid(), 'customers.delete', 'customers', who.id, to_jsonb(who), jsonb_build_object('name', who.name));
end;
$$;

-- A cancelled entry is a record too.
create function public.delete_supplier(p_supplier_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare sp public.suppliers%rowtype;
begin
  select * into sp from public.suppliers where id = p_supplier_id for update;
  if sp.id is null or not public.user_is_company_executive(sp.company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if exists (select 1 from public.supplier_entries where supplier_id = sp.id) then raise exception 'supplier has records'; end if;
  delete from public.suppliers where id = sp.id;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (sp.company_id, auth.uid(), 'suppliers.delete', 'suppliers', sp.id, to_jsonb(sp), jsonb_build_object('name', sp.name));
end;
$$;

revoke all on function public.delete_customer(uuid), public.delete_supplier(uuid) from public, anon;
grant execute on function public.delete_customer(uuid), public.delete_supplier(uuid) to authenticated;

commit;
