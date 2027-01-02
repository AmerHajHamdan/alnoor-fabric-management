-- 045: the rules of work are set for each shop alone, not once for the company. Run once, after supabase-044-debt-discount.sql.
-- Every shop starts with what the company has now, so nothing changes until management edits a shop.
begin;

create table public.shop_settings (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  -- In percent of the goods at their list price. Empty: no limit. Management has none.
  cashier_max_discount numeric(5,2) check (cashier_max_discount between 0 and 100),
  manager_max_discount numeric(5,2) check (manager_max_discount between 0 and 100),
  -- 0: nobody is signed out by the clock.
  auto_sign_out_minutes integer not null default 0 check (auto_sign_out_minutes between 0 and 240),
  auto_sign_out_management boolean not null default false,
  hide_expected_cash boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.shop_settings enable row level security;
revoke all on public.shop_settings from public, anon, authenticated;
grant select on public.shop_settings to authenticated;
create policy shop_settings_read on public.shop_settings for select to authenticated using (shop_id in (select public.user_shop_ids()));
insert into public.shop_settings(shop_id, company_id, cashier_max_discount, manager_max_discount, auto_sign_out_minutes, auto_sign_out_management, hide_expected_cash)
  select s.id, s.company_id, c.cashier_max_discount, c.manager_max_discount, coalesce(c.auto_sign_out_minutes, 0), coalesce(c.auto_sign_out_management, false), coalesce(c.hide_expected_cash, false)
  from public.shops s left join public.company_settings c on c.company_id = s.company_id;
create trigger shop_settings_audit after insert or update on public.shop_settings for each row execute function public.audit_record_change('shop_id');

-- company_settings stays as it was, only so that pages opened before this change can still read it.
drop function public.save_company_settings(uuid,numeric,numeric,integer,boolean,boolean);
create function public.save_shop_settings(p_shop_id uuid, p_cashier_max_discount numeric, p_manager_max_discount numeric, p_auto_sign_out_minutes integer, p_auto_sign_out_management boolean, p_hide_expected_cash boolean, p_all boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid;
begin
  select company_id into company from public.shops where id = p_shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_cashier_max_discount not between 0 and 100 or p_manager_max_discount not between 0 and 100
    or p_cashier_max_discount <> round(p_cashier_max_discount, 2) or p_manager_max_discount <> round(p_manager_max_discount, 2)
    or p_auto_sign_out_minutes is null or p_auto_sign_out_minutes not between 0 and 240
    or p_auto_sign_out_management is null or p_hide_expected_cash is null or p_all is null then raise exception 'invalid settings'; end if;
  insert into public.shop_settings as s (shop_id, company_id, cashier_max_discount, manager_max_discount, auto_sign_out_minutes, auto_sign_out_management, hide_expected_cash, updated_by)
    select id, company_id, p_cashier_max_discount, p_manager_max_discount, p_auto_sign_out_minutes, p_auto_sign_out_management, p_hide_expected_cash, auth.uid()
    from public.shops where id = p_shop_id or (p_all and company_id = company)
  on conflict (shop_id) do update set cashier_max_discount = excluded.cashier_max_discount, manager_max_discount = excluded.manager_max_discount,
    auto_sign_out_minutes = excluded.auto_sign_out_minutes, auto_sign_out_management = excluded.auto_sign_out_management,
    hide_expected_cash = excluded.hide_expected_cash, updated_by = excluded.updated_by, updated_at = now();
end;
$$;
revoke all on function public.save_shop_settings(uuid,numeric,numeric,integer,boolean,boolean,boolean) from public, anon;
grant execute on function public.save_shop_settings(uuid,numeric,numeric,integer,boolean,boolean,boolean) to authenticated;

-- Same as 039, reading the shop's own rule.
create or replace function public.user_discount_limit(p_shop_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when public.user_is_company_executive(s.company_id) or sm.role = 'executive' then null
    when sm.role = 'cashier' then st.cashier_max_discount else st.manager_max_discount end
  from public.shops s
  left join public.shop_settings st on st.shop_id = s.id
  left join public.shop_memberships sm on sm.shop_id = s.id and sm.user_id = auth.uid() and sm.active
  where s.id = p_shop_id
$$;
create or replace function public.cash_session_totals(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cs public.cash_sessions%rowtype;
begin
  select * into cs from public.cash_sessions where id = p_session_id;
  if not found or not public.user_has_shop_access(cs.shop_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if cs.state = 'open' and exists (
    select 1 from public.shops s join public.shop_settings st on st.shop_id = s.id and st.hide_expected_cash
      join public.shop_memberships sm on sm.shop_id = s.id and sm.user_id = auth.uid() and sm.active and sm.role = 'cashier'
    where s.id = cs.shop_id and not public.user_is_company_executive(s.company_id)) then return '{"hidden": true}'::jsonb; end if;
  return public.cash_session_sums(cs.id);
end;
$$;

commit;
