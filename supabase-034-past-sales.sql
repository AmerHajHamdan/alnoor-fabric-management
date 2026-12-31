-- 034: past sales from Square and Odoo (المبيعات السابقة), to look at only. For the company's management alone.
-- They stand apart: no stock, cash, debt, invoice or profit reads them. No customer data.
-- The figures are never kept in the repository: management loads them from a file, on the page itself.
-- Run once, after supabase-032-card-fee.sql (it does not need 033).
begin;

create table public.past_sales (
  company_id uuid not null references public.companies(id),
  shop_id uuid not null references public.shops(id),
  day date not null,
  source text not null check (source in ('square','odoo')),
  item text not null check (length(item) between 1 and 120),
  color text not null default '' check (length(color) <= 60),
  unit text not null check (unit in ('m','piece','amount_only','discount')),
  quantity numeric(12,2) not null,
  amount numeric(14,2) not null,
  primary key (shop_id, day, source, item, color, unit)
);
create index past_sales_company_day on public.past_sales(company_id, day);
-- Read and written only by the two functions below.
alter table public.past_sales enable row level security;
revoke all on public.past_sales from public, anon, authenticated;

-- The file takes the place of what was loaded before, whole or not at all.
-- Each row: [shop name, day, source, item, colour, unit, quantity, amount].
create or replace function public.load_past_sales(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid; missing text; result jsonb;
begin
  select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  if company is null then raise exception 'permission required' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 200000 then raise exception 'invalid past sales'; end if;
  select string_agg(distinct r->>0, '، ') into missing from jsonb_array_elements(p_rows) r
    where not exists (select 1 from public.shops s where s.company_id = company and s.name = r->>0);
  if missing is not null then raise exception 'past sales shop unknown' using detail = missing; end if;
  perform pg_advisory_xact_lock(hashtext('past_sales' || company::text));
  delete from public.past_sales where company_id = company;
  insert into public.past_sales(company_id, shop_id, day, source, item, color, unit, quantity, amount)
    select company, s.id, (r->>1)::date, r->>2, r->>3, coalesce(r->>4, ''), r->>5, (r->>6)::numeric, (r->>7)::numeric
    from jsonb_array_elements(p_rows) r join public.shops s on s.company_id = company and s.name = r->>0;
  select jsonb_build_object('rows', count(*), 'amount', sum(amount), 'metres', coalesce(sum(quantity) filter (where unit = 'm'), 0), 'from', min(day), 'to', max(day))
    into result from public.past_sales where company_id = company;
  if (result->>'rows')::int <> jsonb_array_length(p_rows) then raise exception 'invalid past sales'; end if;
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, after_data) values (company, auth.uid(), 'past_sales.load', 'companies', company, result);
  return result;
end;
$$;

-- What the page shows: totals by item and colour, and by day. No shop: all of them. No item: every item.
create or replace function public.past_sales_report(p_shop_id uuid, p_from date, p_to date, p_item text default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare company uuid; result jsonb;
begin
  select company_id into company from public.company_memberships where user_id = auth.uid() and active and role = 'executive' limit 1;
  if company is null then raise exception 'permission required' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then raise exception 'invalid report'; end if;
  with picked as materialized (
    select * from public.past_sales where company_id = company and day between p_from and p_to
      and (p_shop_id is null or shop_id = p_shop_id) and (p_item is null or item = p_item))
  select jsonb_build_object(
    'colors', coalesce((select jsonb_agg(t) from (select item, color, unit, sum(quantity) as quantity, sum(amount) as amount from picked group by item, color, unit) t), '[]'),
    'days', coalesce((select jsonb_agg(t order by t.day) from (select day, coalesce(sum(quantity) filter (where unit = 'm'), 0) as metres,
        coalesce(sum(quantity) filter (where unit = 'piece'), 0) as pieces, sum(amount) as amount from picked group by day) t), '[]'),
    'sources', (select jsonb_build_object('square', coalesce(sum(amount) filter (where source = 'square'), 0), 'odoo', coalesce(sum(amount) filter (where source = 'odoo'), 0)) from picked),
    'known', (select jsonb_build_object('from', min(day), 'to', max(day), 'shops', coalesce(jsonb_agg(distinct shop_id), '[]'), 'items', coalesce(jsonb_agg(distinct item) filter (where unit <> 'discount'), '[]'))
        from public.past_sales where company_id = company)
  ) into result;
  return result;
end;
$$;

revoke all on function public.load_past_sales(jsonb), public.past_sales_report(uuid,date,date,text) from public, anon;
grant execute on function public.load_past_sales(jsonb), public.past_sales_report(uuid,date,date,text) to authenticated;

commit;
