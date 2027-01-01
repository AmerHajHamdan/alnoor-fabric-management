-- 036: people who are paid but never sign in: workers and helpers. Run once, after supabase-035-merge-customers.sql.
-- They stand in the same list as the employees, so salaries and advances work for them unchanged. Giving one access
-- later makes an ordinary account and moves the salary record to it.
begin;

alter table public.employee_profiles drop constraint employee_profiles_user_id_fkey;
alter table public.employee_profiles
  alter column employee_code drop not null,
  add column signs_in boolean not null default true,
  add column job text check (char_length(job) between 1 and 60),
  -- Where a worker works. Employees who sign in have shop_memberships instead.
  add column shop_id uuid references public.shops(id),
  add constraint employee_profiles_kind check (case when signs_in then employee_code is not null and shop_id is null else employee_code is null and shop_id is not null end);

-- In place of the foreign key: whoever signs in has an account, and removing the account removes the profile as before.
create function public.employee_account_exists()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.signs_in and not exists (select 1 from auth.users where id = new.user_id) then raise exception 'employee account missing' using errcode = '23503'; end if;
  return new;
end;
$$;
create trigger employee_account_exists before insert or update of user_id, signs_in on public.employee_profiles for each row execute function public.employee_account_exists();
create function public.remove_employee_profile()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.employee_profiles where user_id = old.id;
  return old;
end;
$$;
create trigger remove_employee_profile after delete on auth.users for each row execute function public.remove_employee_profile();
revoke all on function public.employee_account_exists() from public, anon, authenticated;
revoke all on function public.remove_employee_profile() from public, anon, authenticated;

-- Whoever sees the salaries of a shop sees its workers too; other employees do not.
alter policy employee_profiles_read on public.employee_profiles
  using (user_id = auth.uid() or public.user_has_company_access(company_id) or public.user_shares_shop_with(user_id)
    or (shop_id is not null and public.user_has_shop_permission(shop_id, 'payroll.view')));

-- The page chooses the id, so a repeated request adds one worker.
create function public.save_worker(p_id uuid, p_shop_id uuid, p_name text, p_job text, p_phone text, p_notes text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), ''); new_job text := nullif(regexp_replace(trim(p_job), '\s+', ' ', 'g'), '');
begin
  select company_id into company from public.shops where id = p_shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_id is null or new_name is null or char_length(new_name) > 120 or char_length(new_job) > 60 then raise exception 'invalid employee'; end if;
  insert into public.employee_profiles(user_id, company_id, full_name, signs_in, job, shop_id) values (p_id, company, new_name, false, new_job, p_shop_id)
    on conflict (user_id) do update set full_name = excluded.full_name, job = excluded.job, shop_id = excluded.shop_id
    where not employee_profiles.signs_in and employee_profiles.company_id = company;
  if not found then raise exception 'invalid employee'; end if;
  perform public.save_employee_details(p_id, new_name, p_phone, p_notes);
  return p_id;
end;
$$;

-- p_user_id is the account just made for the same person. Its salary record, phone and notes come from the worker, who leaves the list.
create function public.give_worker_access(p_worker_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare w public.employee_profiles%rowtype; u public.employee_profiles%rowtype;
begin
  select * into w from public.employee_profiles where user_id = p_worker_id for update;
  select * into u from public.employee_profiles where user_id = p_user_id for update;
  if w.company_id is null or u.company_id is distinct from w.company_id or not public.user_is_company_executive(w.company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if w.signs_in or not u.signs_in or exists (select 1 from public.employee_salaries where user_id = p_user_id) or exists (select 1 from public.payroll_entries where user_id = p_user_id) then raise exception 'invalid employee'; end if;
  update public.employee_salaries set user_id = p_user_id where user_id = p_worker_id;
  update public.payroll_entries set user_id = p_user_id where user_id = p_worker_id;
  insert into public.employee_details(user_id, company_id, phone, notes) select p_user_id, company_id, phone, notes from public.employee_details where user_id = p_worker_id
    on conflict (user_id) do update set phone = excluded.phone, notes = excluded.notes;
  update public.employee_profiles set job = w.job where user_id = p_user_id;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (w.company_id, auth.uid(), 'employee.access_given', 'employee_profiles', p_user_id, to_jsonb(w), to_jsonb(u));
  delete from public.employee_profiles where user_id = p_worker_id;
end;
$$;

revoke all on function public.save_worker(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.save_worker(uuid,uuid,text,text,text,text) to authenticated;
revoke all on function public.give_worker_access(uuid,uuid) from public, anon;
grant execute on function public.give_worker_access(uuid,uuid) to authenticated;

-- As in 025, and a manager may also set the salary of a worker of their own shop.
create or replace function public.set_employee_salary(p_user_id uuid, p_shop_id uuid, p_from_month date, p_monthly numeric, p_request_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare this_month date := date_trunc('month', public.business_today())::date;
begin
  if p_user_id is null or not public.user_has_shop_permission(p_shop_id, 'payroll.edit') then raise exception 'permission required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payroll:' || p_user_id, 0));
  if exists (select 1 from public.employee_salaries where user_id = p_user_id and not public.user_has_shop_permission(shop_id, 'payroll.edit'))
    or not exists (select 1 from public.employee_profiles e join public.shops s on s.company_id = e.company_id where e.user_id = p_user_id and s.id = p_shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if not public.user_is_shop_executive(p_shop_id) and not exists (select 1 from public.shop_memberships m where m.user_id = p_user_id and public.user_has_shop_permission(m.shop_id, 'payroll.edit'))
    and not exists (select 1 from public.employee_profiles e where e.user_id = p_user_id and e.shop_id is not null and public.user_has_shop_permission(e.shop_id, 'payroll.edit')) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_user_id = auth.uid() and not public.user_is_shop_executive(p_shop_id) then raise exception 'own salary' using errcode = 'P0001'; end if;
  if p_request_id is null then raise exception 'invalid salary'; end if;
  if exists (select 1 from public.employee_salaries where request_id = p_request_id and user_id = p_user_id) then return; end if;
  if p_monthly is null or p_monthly < 0 or p_monthly > 999999 or p_monthly <> round(p_monthly, 2) then raise exception 'invalid salary'; end if;
  if p_from_month is null or extract(day from p_from_month) <> 1 or p_from_month < this_month - interval '1 month' or p_from_month > this_month + interval '1 month' then raise exception 'invalid payroll month'; end if;
  insert into public.employee_salaries(user_id, shop_id, from_month, monthly_lyd, created_by, request_id) values (p_user_id, p_shop_id, p_from_month, p_monthly, auth.uid(), p_request_id);
end;
$$;

commit;
