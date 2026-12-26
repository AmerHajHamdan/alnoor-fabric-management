-- 013: customer tags and marketers. Run once, after supabase-012-setup-costs-opening.sql.
begin;

alter table public.customers add column tags text check (char_length(tags) <= 200);

-- A marketer drives samples and goods to showrooms. He is not an employee and never signs in.
create table public.marketers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (name = trim(name) and char_length(name) between 1 and 80),
  phone text check (char_length(phone) <= 60),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);
alter table public.marketers enable row level security;
revoke all on public.marketers from public, anon, authenticated;
grant select on public.marketers to authenticated;
create policy marketers_read on public.marketers for select to authenticated using (public.user_works_for_company(company_id));

-- Takes the place of marketer_user_id, which could only name an employee.
alter table public.customers add column marketer_id uuid references public.marketers(id);
create index customers_marketer_idx on public.customers(marketer_id);
create or replace function public.check_customer_marketer()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.marketer_id is not null and not exists (select 1 from public.marketers m join public.shops s on s.company_id = m.company_id where m.id = new.marketer_id and s.id = new.shop_id) then
    raise exception 'invalid marketer';
  end if;
  return new;
end;
$$;
create trigger customers_marketer_check before insert or update of marketer_id, shop_id on public.customers for each row execute function public.check_customer_marketer();
revoke all on function public.check_customer_marketer() from public, anon, authenticated;

-- For whoever manages customers in one of the company's shops.
create or replace function public.save_marketer(p_id uuid, p_name text, p_phone text, p_active boolean)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; saved uuid;
begin
  select s.company_id into company from public.shops s where public.user_has_shop_permission(s.id, 'customer.manage')
    and (p_id is null or s.company_id = (select m.company_id from public.marketers m where m.id = p_id)) limit 1;
  if company is null then raise exception 'permission required' using errcode = '42501'; end if;
  if nullif(trim(p_name), '') is null or char_length(trim(p_name)) > 80 or char_length(p_phone) > 60 or p_active is null then raise exception 'invalid marketer'; end if;
  if p_id is null then
    insert into public.marketers(company_id, name, phone, active) values (company, trim(p_name), nullif(trim(p_phone), ''), p_active) returning id into saved;
    return saved;
  end if;
  update public.marketers set name = trim(p_name), phone = nullif(trim(p_phone), ''), active = p_active where id = p_id;
  return p_id;
end;
$$;
revoke all on function public.save_marketer(uuid,text,text,boolean) from public, anon;
grant execute on function public.save_marketer(uuid,text,text,boolean) to authenticated;

-- Same as 012, plus the tag and the marketer. A marketer's name that is new to the company is added to the list.
create or replace function public.import_customers(p_shop_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; r record; new_id uuid; added int := 0; skipped int := 0; owing int := 0; owed numeric := 0; who text; tel text; tag text; seller uuid;
begin
  select company_id into company from public.shops where id = p_shop_id and active for no key update;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'invalid import'; end if;
  for r in select * from jsonb_to_recordset(p_rows) as x(ref text, name text, phone text, area text, notes text, tags text, marketer text, purchases numeric, due numeric) loop
    who := nullif(trim(r.name), ''); tel := nullif(trim(r.phone), ''); tag := nullif(trim(r.tags), '');
    if who is null or char_length(who) > 200 or char_length(tel) > 60 or char_length(r.area) > 200 or char_length(r.notes) > 1000 or char_length(r.ref) > 200 or char_length(tag) > 200 or char_length(trim(r.marketer)) > 80
      or r.purchases < 0 or r.purchases > 999999999 or r.purchases = 'NaN' then raise exception 'invalid import' using detail = coalesce(r.name, ''); end if;
    seller := null;
    if nullif(trim(r.marketer), '') is not null then
      insert into public.marketers(company_id, name) values (company, trim(r.marketer)) on conflict (company_id, name) do nothing;
      select id into seller from public.marketers where marketers.company_id = company and name = trim(r.marketer);
    end if;
    select c.id into new_id from public.customers c where c.shop_id = p_shop_id and (c.import_ref = nullif(trim(r.ref), '')
      or (c.name = who and c.phone is not distinct from tel and (c.import_ref is null or nullif(trim(r.ref), '') is null))) limit 1;
    if found then
      -- All that a second file may add: a tag or a marketer, where there is none yet.
      update public.customers set tags = coalesce(tags, tag), marketer_id = coalesce(marketer_id, seller)
        where id = new_id and ((tags is null and tag is not null) or (marketer_id is null and seller is not null));
      skipped := skipped + 1; continue;
    end if;
    insert into public.customers(shop_id, name, phone, area, notes, import_ref, previous_purchases_lyd, tags, marketer_id)
      values (p_shop_id, who, tel, nullif(trim(r.area), ''), nullif(trim(r.notes), ''), nullif(trim(r.ref), ''), r.purchases, tag, seller) returning id into new_id;
    added := added + 1;
    if coalesce(r.due, 0) <> 0 then perform public.put_opening_balance(p_shop_id, new_id, r.due); owing := owing + 1; owed := owed + r.due; end if;
  end loop;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, after_data)
    values (company, auth.uid(), 'customers.import', 'shops', p_shop_id, jsonb_build_object('added', added, 'skipped', skipped, 'owed', owed));
  return jsonb_build_object('added', added, 'skipped', skipped, 'owing', owing, 'owed', owed);
end;
$$;

commit;
