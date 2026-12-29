-- 026: an employee's phone, notes and picture, and changing the name. Management only.
-- Run once, after supabase-025-shop-expenses.sql.
begin;

-- Apart from employee_profiles, which colleagues in the same shop may read.
create table public.employee_details (
  user_id uuid primary key references public.employee_profiles(user_id) on delete cascade,
  company_id uuid not null references public.companies(id),
  phone text check (char_length(phone) between 1 and 60),
  notes text check (char_length(notes) between 1 and 1000),
  image_path text check (image_path ~ ('^' || user_id::text || '/[0-9a-f-]{36}\.jpg$'))
);
alter table public.employee_details enable row level security;
create policy employee_details_read on public.employee_details for select to authenticated using (public.user_is_company_executive(company_id));
revoke all on public.employee_details from public, anon, authenticated;
grant select on public.employee_details to authenticated;
create trigger employee_details_audit after insert or update on public.employee_details for each row execute function public.audit_employee_change();

create or replace function public.save_employee_details(p_user_id uuid, p_name text, p_phone text, p_notes text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), ''); new_phone text := nullif(trim(p_phone), ''); new_notes text := nullif(trim(p_notes), '');
begin
  select company_id into company from public.employee_profiles where user_id = p_user_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if new_name is null or char_length(new_name) > 120 or char_length(new_phone) > 60 or char_length(new_notes) > 1000 then raise exception 'invalid employee'; end if;
  update public.employee_profiles set full_name = new_name where user_id = p_user_id and full_name <> new_name;
  insert into public.employee_details(user_id, company_id, phone, notes) values (p_user_id, company, new_phone, new_notes)
    on conflict (user_id) do update set phone = excluded.phone, notes = excluded.notes;
end;
$$;

create or replace function public.set_employee_image(p_user_id uuid, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid;
begin
  select company_id into company from public.employee_profiles where user_id = p_user_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  insert into public.employee_details(user_id, company_id, image_path) values (p_user_id, company, p_path)
    on conflict (user_id) do update set image_path = excluded.image_path;
end;
$$;

revoke all on function public.save_employee_details(uuid,text,text,text) from public, anon;
grant execute on function public.save_employee_details(uuid,text,text,text) to authenticated;
revoke all on function public.set_employee_image(uuid,text) from public, anon;
grant execute on function public.set_employee_image(uuid,text) to authenticated;

-- Unlike pictures of goods, this bucket is private: a file opens only through a short-lived link made for management.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('employee-images', 'employee-images', false, 400000, array['image/jpeg']);

-- The first folder of a file's name is its employee.
create or replace function public.manages_employee_image(object_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employee_profiles e where e.user_id::text = split_part(object_name, '/', 1) and public.user_is_company_executive(e.company_id))
$$;
revoke all on function public.manages_employee_image(text) from public, anon;
grant execute on function public.manages_employee_image(text) to authenticated;
create policy employee_images_add on storage.objects for insert to authenticated with check (bucket_id = 'employee-images' and public.manages_employee_image(name));
create policy employee_images_see on storage.objects for select to authenticated using (bucket_id = 'employee-images' and public.manages_employee_image(name));
create policy employee_images_delete on storage.objects for delete to authenticated using (bucket_id = 'employee-images' and public.manages_employee_image(name));

commit;
