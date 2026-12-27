-- 018: everyone who works in the shop uses its open cash session, without being added to it. Run once, after supabase-017-customer-deposits.sql.
-- Each operation still checks its own permission for that shop before it comes here, and records who did it.
begin;

create or replace function public.require_open_session(p_shop_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare found_id uuid;
begin
  select cs.id into found_id from public.cash_sessions cs where cs.shop_id = p_shop_id and cs.state = 'open' for share;
  if not found then raise exception 'no open session'; end if;
  return found_id;
end;
$$;
revoke all on function public.require_open_session(uuid) from public, anon, authenticated;

commit;
