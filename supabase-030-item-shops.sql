-- 030: the shops that sell each item. Run once, after supabase-029-supplied-shop.sql.
-- products.shop_ids: null means every shop, also those added later; otherwise the listed shops only.
-- Goods that reach another shop by transfer, receipt or count add that shop to the list.
begin;

alter table public.products add column shop_ids uuid[];
grant insert (shop_ids), update (shop_ids) on public.products to authenticated;

create or replace function public.check_product_shops()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.shop_ids is null then return new; end if;
  select array_agg(distinct id order by id) into new.shop_ids from unnest(new.shop_ids) id;
  if new.shop_ids is null or exists (select 1 from unnest(new.shop_ids) x(id) left join public.shops s on s.id = x.id and s.company_id = new.company_id where s.id is null) then
    raise exception 'invalid item shops';
  end if;
  -- Goods still in a warehouse must stay on sale in one of its shops.
  if tg_op = 'UPDATE' and new.shop_ids is distinct from old.shop_ids and exists (
    select 1 from public.stock_levels l join public.product_variants v on v.id = l.variant_id
    where v.product_id = new.id and l.quantity > 0
      and exists (select 1 from public.shops s where s.warehouse_id = l.warehouse_id and s.active)
      and not exists (select 1 from public.shops s where s.warehouse_id = l.warehouse_id and s.active and s.id = any(new.shop_ids))) then
    raise exception 'shop still has item';
  end if;
  return new;
end;
$$;
revoke all on function public.check_product_shops() from public, anon, authenticated;
create trigger products_check_shops before insert or update of shop_ids on public.products
  for each row execute function public.check_product_shops();

create or replace function public.add_shop_to_product()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.products p set shop_ids = p.shop_ids || new.shop_id
    from public.product_variants v where v.id = new.variant_id and p.id = v.product_id
      and p.shop_ids is not null and not (new.shop_id = any(p.shop_ids));
  return null;
end;
$$;
revoke all on function public.add_shop_to_product() from public, anon, authenticated;
create trigger stock_movements_add_shop after insert on public.stock_movements
  for each row when (new.quantity_delta > 0 and new.movement_type in ('transfer_in', 'receipt', 'adjustment'))
  execute function public.add_shop_to_product();

commit;
notify pgrst, 'reload schema';
