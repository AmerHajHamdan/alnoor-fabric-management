-- 002: employee sign-in and access. Run once, after supabase-initial-schema.sql.
-- Management (company executives) only: add employees, set roles, permissions, status.
begin;

-- A deactivated employee loses every shop at once, whatever their memberships say.
create or replace function public.user_is_deactivated_employee()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employee_profiles ep where ep.user_id = auth.uid() and not ep.active)
$$;

create or replace function public.user_has_shop_access(target_shop_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shop_memberships sm
    where sm.shop_id = target_shop_id and sm.user_id = auth.uid() and sm.active
      and not public.user_is_deactivated_employee()
  ) or exists (
    select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
    where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive'
  )
$$;

-- Same as before, except: deactivated employees are refused, and nobody gets
-- users.manage from a shop role or an override.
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
        when sm.role = 'executive' then true
        when sm.role = 'shop_manager' then permission_code not in ('payroll.view','payroll.edit')
        when sm.role = 'assistant_manager' then permission_code not in ('payroll.view','payroll.edit')
        when sm.role = 'accountant' then permission_code in ('supplier.manage','expense.manage','reports.view')
        when sm.role = 'cashier' then permission_code in ('pos.sell','invoice.collect','cash.open','cash.close','expense.create')
        else false
      end
  ) or (
    permission_code in ('reports.view','supplier.manage','expense.manage','users.manage','payroll.view','payroll.edit','pos.sell','invoice.collect','cash.open','cash.close','cash.authorize','inventory.transfer','return.request','return.approve','invoice.edit','customer.manage','shop.settings','expense.create')
    and exists (select 1 from public.shops s join public.company_memberships cm on cm.company_id = s.company_id
      where s.id = target_shop_id and cm.user_id = auth.uid() and cm.active and cm.role = 'executive')
  )
$$;

-- Helpers for policies; security definer so they do not recurse into those policies.
create or replace function public.user_uses_warehouse(target_warehouse_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.shops s where s.warehouse_id = target_warehouse_id and public.user_has_shop_access(s.id))
$$;

create or replace function public.user_shares_shop_with(target_user_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.shop_memberships sm where sm.user_id = target_user_id and public.user_has_shop_access(sm.shop_id))
$$;

-- Shop employees read only their own shops, those shops' warehouses, and colleagues there.
alter policy shops_read on public.shops
  using (public.user_has_company_access(company_id) or public.user_has_shop_access(id));
alter policy warehouses_read on public.warehouses
  using (public.user_has_company_access(company_id) or public.user_uses_warehouse(id));
alter policy employee_profiles_read on public.employee_profiles
  using (user_id = auth.uid() or public.user_has_company_access(company_id) or public.user_shares_shop_with(user_id));
alter policy shop_members_read on public.shop_memberships
  using (user_id = auth.uid() or public.user_has_shop_access(shop_id)
    or public.user_has_company_access((select s.company_id from public.shops s where s.id = shop_memberships.shop_id)));

-- Before this, a shop manager or assistant could grant any role, including to themselves.
drop policy shop_members_manage on public.shop_memberships;
create policy shop_members_insert on public.shop_memberships for insert to authenticated
  with check (public.user_is_company_executive((select s.company_id from public.shops s where s.id = shop_memberships.shop_id))
    and exists (select 1 from public.employee_profiles ep join public.shops s on s.company_id = ep.company_id
      where ep.user_id = shop_memberships.user_id and s.id = shop_memberships.shop_id));
create policy shop_members_update on public.shop_memberships for update to authenticated
  using (public.user_is_company_executive((select s.company_id from public.shops s where s.id = shop_memberships.shop_id)))
  with check (public.user_is_company_executive((select s.company_id from public.shops s where s.id = shop_memberships.shop_id)));

-- The employee number is part of the sign-in name, so the browser may not change it.
revoke insert, update on public.employee_profiles from authenticated;
grant update (full_name, active) on public.employee_profiles to authenticated;

-- Called by the manage-employee function with the executive's own session.
create or replace function public.register_employee(p_user_id uuid, p_shop_id uuid, p_code text, p_full_name text, p_role text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare shop_company uuid;
begin
  select company_id into shop_company from public.shops where id = p_shop_id and active;
  if shop_company is null or not public.user_is_company_executive(shop_company) then raise exception 'management permission required' using errcode = '42501'; end if;
  if p_code !~ '^[0-9]{2,8}$' then raise exception 'invalid employee number'; end if;
  if nullif(trim(p_full_name), '') is null then raise exception 'employee name required'; end if;
  if p_role not in ('cashier','shop_manager','assistant_manager','accountant') then raise exception 'invalid employee role'; end if;
  insert into public.employee_profiles(user_id, company_id, employee_code, full_name) values (p_user_id, shop_company, p_code, trim(p_full_name));
  insert into public.shop_memberships(shop_id, user_id, role) values (p_shop_id, p_user_id, p_role);
end;
$$;

-- Executives' own accounts are never reset through this path.
create or replace function public.can_reset_employee_code(p_user_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employee_profiles ep
    where ep.user_id = p_user_id and public.user_is_company_executive(ep.company_id)
      and not exists (select 1 from public.company_memberships cm where cm.user_id = p_user_id))
$$;

create or replace function public.record_employee_code_reset(p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.can_reset_employee_code(p_user_id) then raise exception 'management permission required' using errcode = '42501'; end if;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id)
    select ep.company_id, auth.uid(), 'employee.code_reset', 'employee_profiles', ep.user_id
    from public.employee_profiles ep where ep.user_id = p_user_id;
end;
$$;

-- Every employee, role and permission change keeps its before and after values.
create or replace function public.audit_employee_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare event_company uuid; event_shop uuid;
begin
  if auth.uid() is null or (tg_op = 'UPDATE' and to_jsonb(new) = to_jsonb(old)) then return new; end if;
  if tg_table_name = 'shop_memberships' then
    event_shop := new.shop_id;
    select s.company_id into event_company from public.shops s where s.id = new.shop_id;
  else
    event_company := new.company_id;
  end if;
  insert into public.audit_events(company_id, shop_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (event_company, event_shop, auth.uid(), tg_table_name || '.' || lower(tg_op), tg_table_name, new.user_id,
      case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end;
$$;
create trigger employee_profiles_audit after insert or update on public.employee_profiles
  for each row execute function public.audit_employee_change();
create trigger shop_memberships_audit after insert or update on public.shop_memberships
  for each row execute function public.audit_employee_change();

revoke all on function public.user_is_deactivated_employee() from public, anon;
revoke all on function public.user_uses_warehouse(uuid) from public, anon;
revoke all on function public.user_shares_shop_with(uuid) from public, anon;
revoke all on function public.register_employee(uuid,uuid,text,text,text) from public, anon;
revoke all on function public.can_reset_employee_code(uuid) from public, anon;
revoke all on function public.record_employee_code_reset(uuid) from public, anon;
revoke all on function public.audit_employee_change() from public, anon, authenticated;
grant execute on function public.user_is_deactivated_employee() to authenticated;
grant execute on function public.user_uses_warehouse(uuid) to authenticated;
grant execute on function public.user_shares_shop_with(uuid) to authenticated;
grant execute on function public.register_employee(uuid,uuid,text,text,text) to authenticated;
grant execute on function public.can_reset_employee_code(uuid) to authenticated;
grant execute on function public.record_employee_code_reset(uuid) to authenticated;

commit;
