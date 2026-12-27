-- 019: whoever may sell can add a new customer while selling. Run once, after supabase-018-open-session-for-all.sql.
-- Only a name, a phone and an area; changing or archiving customers still needs customer.manage.
begin;

-- Digits only, without the country code or a leading zero, so one number written two ways is the same number.
create or replace function public.phone_digits(p_phone text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select regexp_replace(regexp_replace(translate(coalesce(p_phone, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g'), '^((00)?218)?0*', '')
$$;
revoke all on function public.phone_digits(text) from public, anon, authenticated;

create or replace function public.create_sale_customer(p_shop_id uuid, p_customer_id uuid, p_name text, p_phone text, p_area text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), '');
  new_phone text := nullif(trim(p_phone), '');
  new_area text := nullif(trim(p_area), '');
begin
  if not public.user_has_shop_permission(p_shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if p_customer_id is null or new_name is null or char_length(new_name) > 120 or char_length(new_phone) > 30 or char_length(new_area) > 120 then raise exception 'invalid customer'; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || p_shop_id, 0));
  -- The page chooses the id, so a repeated request adds one customer.
  if exists (select 1 from public.customers where id = p_customer_id and shop_id = p_shop_id) then return p_customer_id; end if;
  if public.phone_digits(new_phone) <> '' and exists (select 1 from public.customers where shop_id = p_shop_id and archived_at is null and public.phone_digits(phone) = public.phone_digits(new_phone)) then
    raise exception 'phone already used';
  end if;
  insert into public.customers(id, shop_id, name, phone, area) values (p_customer_id, p_shop_id, new_name, new_phone, new_area);
  insert into public.audit_events(company_id, shop_id, actor_id, event_type, entity_type, entity_id, after_data)
    select company_id, id, auth.uid(), 'customers.insert', 'customers', p_customer_id, jsonb_build_object('name', new_name, 'phone', new_phone, 'area', new_area, 'shop_id', id) from public.shops where id = p_shop_id;
  return p_customer_id;
end;
$$;
revoke all on function public.create_sale_customer(uuid,uuid,text,text,text) from public, anon;
grant execute on function public.create_sale_customer(uuid,uuid,text,text,text) to authenticated;

commit;
