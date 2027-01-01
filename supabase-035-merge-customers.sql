-- One customer written twice in the same shop: everything of the second moves to the first. Run after 034.
begin;

-- The second one stays as an archived row that points to the first, so an old import never adds it again.
alter table public.customers add column merged_into uuid references public.customers(id);
alter table public.customers add constraint customers_merged_check check (merged_into is null or (archived_at is not null and merged_into <> id));

-- A sale or deposit saved on another device at the same moment follows the customer to the name that stays.
create or replace function public.follow_merged_customer()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare target uuid;
begin
  if new.customer_id is not null then
    select merged_into into target from public.customers where id = new.customer_id for key share;
    if target is not null then new.customer_id := target; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.follow_merged_customer() from public, anon, authenticated;
create trigger invoices_follow_merged before insert on public.invoices for each row execute function public.follow_merged_customer();
create trigger customer_deposits_follow_merged before insert on public.customer_deposits for each row execute function public.follow_merged_customer();

create function public.merge_customers(p_keep_id uuid, p_remove_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare keep public.customers%rowtype; gone public.customers%rowtype; company uuid; old_keep public.invoices%rowtype; old_gone public.invoices%rowtype; moved uuid[]; deposits uuid[]; paid uuid[];
begin
  perform 1 from public.customers where id in (p_keep_id, p_remove_id) order by id for update;
  select * into keep from public.customers where id = p_keep_id;
  select * into gone from public.customers where id = p_remove_id;
  select company_id into company from public.shops where id = keep.shop_id;
  if company is null or not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  -- Asked again after a lost answer: it is done.
  if gone.merged_into = keep.id then return; end if;
  if gone.id is null or gone.id = keep.id or gone.shop_id <> keep.shop_id or keep.archived_at is not null or gone.merged_into is not null then raise exception 'customers cannot be merged'; end if;

  -- A customer has one old debt, so the two become one.
  select * into old_keep from public.invoices where customer_id = keep.id and kind = 'opening' for update;
  select * into old_gone from public.invoices where customer_id = gone.id and kind = 'opening' for update;
  if old_keep.id is not null and old_gone.id is not null then
    with p as (update public.customer_payments set invoice_id = old_keep.id where invoice_id = old_gone.id returning id) select array_agg(id) into paid from p;
    update public.invoices set subtotal_lyd = old_keep.subtotal_lyd + old_gone.subtotal_lyd, discount_lyd = old_keep.discount_lyd + old_gone.discount_lyd,
      total_lyd = old_keep.total_lyd + old_gone.total_lyd where id = old_keep.id;
    delete from public.invoices where id = old_gone.id;
  end if;
  with i as (update public.invoices set customer_id = keep.id where customer_id = gone.id returning id) select array_agg(id) into moved from i;
  with d as (update public.customer_deposits set customer_id = keep.id where customer_id = gone.id returning id) select array_agg(id) into deposits from d;

  update public.customers set archived_at = coalesce(archived_at, now()), merged_into = keep.id where id = gone.id;
  update public.customers set merged_into = keep.id where merged_into = gone.id;
  update public.customers set phone = coalesce(keep.phone, gone.phone), area = coalesce(keep.area, gone.area), tags = coalesce(keep.tags, gone.tags),
    marketer_id = coalesce(keep.marketer_id, gone.marketer_id), notes = nullif(concat_ws(E'\n', keep.notes, gone.notes), ''),
    previous_purchases_lyd = case when keep.previous_purchases_lyd is null and gone.previous_purchases_lyd is null then null else coalesce(keep.previous_purchases_lyd, 0) + coalesce(gone.previous_purchases_lyd, 0) end
    where id = keep.id;

  -- Enough to see, and by hand to undo, what moved.
  insert into public.audit_events(company_id, actor_id, event_type, entity_type, entity_id, before_data, after_data)
    values (company, auth.uid(), 'customers.merge', 'customers', keep.id, jsonb_build_object('keep', to_jsonb(keep), 'gone', to_jsonb(gone), 'keep_opening', case when old_keep.id is not null then to_jsonb(old_keep) end, 'gone_opening', case when old_gone.id is not null then to_jsonb(old_gone) end),
      jsonb_build_object('name', keep.name, 'merged_name', gone.name, 'invoices', to_jsonb(moved), 'deposits', to_jsonb(deposits), 'payments', to_jsonb(paid)));
end;
$$;
revoke all on function public.merge_customers(uuid, uuid) from public, anon;
grant execute on function public.merge_customers(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
