-- 024: item categories, and changing a customer's contact details by whoever sells.
-- Run once, after supabase-023-sell-below-zero.sql.
begin;

create table public.product_categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (name = trim(name) and char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (company_id, name),
  unique (id, company_id)
);
alter table public.product_categories enable row level security;
revoke all on public.product_categories from public, anon, authenticated;
grant select, insert (company_id, name), update (name), delete on public.product_categories to authenticated;
create policy product_categories_read on public.product_categories for select to authenticated using (public.user_works_for_company(company_id));
create policy product_categories_add on public.product_categories for insert to authenticated with check (public.user_is_company_executive(company_id));
create policy product_categories_rename on public.product_categories for update to authenticated using (public.user_is_company_executive(company_id)) with check (public.user_is_company_executive(company_id));
create policy product_categories_delete on public.product_categories for delete to authenticated using (public.user_is_company_executive(company_id));
create trigger product_categories_audit after insert or update on public.product_categories for each row execute function public.audit_record_change('id');

-- Deleting a category leaves its items without one.
alter table public.products add column category_id uuid;
alter table public.products add constraint products_category_fkey foreign key (category_id, company_id)
  references public.product_categories(id, company_id) on delete set null (category_id);
create index products_category_idx on public.products(category_id);
grant update (category_id) on public.products to authenticated;

-- Name, phone and area only. Payment days, marketer, notes and archiving still need customer.manage.
create or replace function public.update_sale_customer(p_customer_id uuid, p_name text, p_phone text, p_area text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  old public.customers%rowtype;
  new_name text := nullif(regexp_replace(trim(p_name), '\s+', ' ', 'g'), '');
  new_phone text := nullif(trim(p_phone), '');
  new_area text := nullif(trim(p_area), '');
begin
  select * into old from public.customers where id = p_customer_id;
  if not found or not public.user_has_shop_permission(old.shop_id, 'pos.sell') then raise exception 'permission required' using errcode = '42501'; end if;
  if old.archived_at is not null or new_name is null or char_length(new_name) > 120 or char_length(new_phone) > 60 or char_length(new_area) > 200 then raise exception 'invalid customer'; end if;
  perform pg_advisory_xact_lock(hashtextextended('customer:' || old.shop_id, 0));
  -- Customers brought from the old system may already share a phone, so only a new number is checked.
  if public.phone_digits(new_phone) not in ('', public.phone_digits(old.phone)) and exists (select 1 from public.customers
    where shop_id = old.shop_id and id <> old.id and archived_at is null and public.phone_digits(phone) = public.phone_digits(new_phone)) then
    raise exception 'phone already used';
  end if;
  update public.customers set name = new_name, phone = new_phone, area = new_area where id = old.id;
end;
$$;
revoke all on function public.update_sale_customer(uuid,text,text,text) from public, anon;
grant execute on function public.update_sale_customer(uuid,text,text,text) to authenticated;

commit;
