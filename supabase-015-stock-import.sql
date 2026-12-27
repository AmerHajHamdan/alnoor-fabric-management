-- 015: items and quantities from an Excel file. Run once, after supabase-014-collection-discount.sql.
begin;

-- Adds items and colours, or changes the ones already there. Whatever the file leaves empty stays as it is, so sending
-- the same rows again changes nothing. p_rows: [{"code","name","unit","price","cost","colors":[{"code","name","price"}]}];
-- the outer price is for every colour the item already has.
create or replace function public.import_products(p_company_id uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare it record; col record; item public.products%rowtype; old public.product_variants%rowtype; colour_unit text; hits integer;
  items_added integer := 0; items_changed integer := 0; colors_added integer := 0; colors_changed integer := 0; costs_changed integer := 0;
begin
  if not public.user_is_company_executive(p_company_id) then raise exception 'permission required' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'invalid item import'; end if;
  for it in select trim(r.code) as code, nullif(trim(r.name), '') as name, r.unit, r.price, r.cost, coalesce(r.colors, '[]'::jsonb) as colors
    from jsonb_to_recordset(p_rows) as r(code text, name text, unit text, price numeric, cost numeric, colors jsonb) loop
    if coalesce(it.code, '') = '' or length(it.code) > 50 or length(it.name) > 200 or it.unit not in ('meter','piece')
      or not (it.price between 0 and 9999999) or it.price <> round(it.price, 2)
      or jsonb_typeof(it.colors) <> 'array' or jsonb_array_length(it.colors) > 300 then raise exception 'invalid item import'; end if;

    select * into item from public.products where company_id = p_company_id and code = it.code for update;
    if not found then
      if it.name is null or jsonb_array_length(it.colors) = 0 then raise exception 'invalid item import'; end if;
      insert into public.products(company_id, code, name) values (p_company_id, it.code, it.name) returning * into item;
      items_added := items_added + 1;
    elsif it.name <> item.name then
      update public.products set name = it.name where id = item.id;
      items_changed := items_changed + 1;
    end if;

    -- Recorded quantities depend on the unit, so it never changes.
    if exists (select 1 from public.product_variants where product_id = item.id and unit <> it.unit) then raise exception 'unit cannot change'; end if;
    select unit into colour_unit from public.product_variants where product_id = item.id limit 1;
    colour_unit := coalesce(it.unit, colour_unit, 'meter');
    if it.price is not null then
      update public.product_variants set price_lyd = it.price where product_id = item.id and price_lyd <> it.price;
      get diagnostics hits = row_count;
      colors_changed := colors_changed + hits;
    end if;

    for col in select trim(c.code) as code, nullif(trim(c.name), '') as name, c.price from jsonb_to_recordset(it.colors) as c(code text, name text, price numeric) loop
      if coalesce(col.code, '') = '' or length(col.code) > 50 or length(col.name) > 200 or not (col.price between 0 and 9999999) or col.price <> round(col.price, 2) then raise exception 'invalid item import'; end if;
      select * into old from public.product_variants where product_id = item.id and color_code = col.code for update;
      if not found then
        if coalesce(col.price, it.price) is null then raise exception 'invalid item import'; end if;
        insert into public.product_variants(product_id, color_code, color_name, unit, price_lyd)
          values (item.id, col.code, coalesce(col.name, 'اللون ' || col.code), colour_unit, coalesce(col.price, it.price));
        colors_added := colors_added + 1;
      elsif col.name <> old.color_name or col.price <> old.price_lyd then
        update public.product_variants set color_name = coalesce(col.name, color_name), price_lyd = coalesce(col.price, price_lyd) where id = old.id;
        colors_changed := colors_changed + 1;
      end if;
    end loop;

    if it.cost is not null and not exists (select 1 from public.product_costs where product_id = item.id and cost_lyd = it.cost) then
      perform public.set_product_cost(item.id, it.cost);
      costs_changed := costs_changed + 1;
    end if;
  end loop;
  return jsonb_build_object('items_added', items_added, 'items_changed', items_changed, 'colors_added', colors_added, 'colors_changed', colors_changed, 'costs_changed', costs_changed);
end;
$$;

-- Many quantities in one step: either all of them are recorded or none. Each one follows the rules of record_stock_entry.
-- p_rows: [{"variant_id","quantity","expected"}]. The same p_request_id is never recorded twice.
create or replace function public.import_stock(p_shop_id uuid, p_kind text, p_rows jsonb, p_reason text, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare it record; ids uuid[]; changed integer; done boolean;
begin
  if not public.user_has_shop_permission(p_shop_id, 'inventory.adjust') then raise exception 'stock entry permission required' using errcode = '42501'; end if;
  if p_request_id is null or length(p_reason) > 500 or p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then raise exception 'invalid stock entry'; end if;
  select array_agg(md5(p_request_id::text || r.variant_id::text)::uuid) into ids from jsonb_to_recordset(p_rows) as r(variant_id uuid);
  if array_position(ids, null) is not null or (select count(distinct id) from unnest(ids) id) <> cardinality(ids) then raise exception 'invalid stock entry'; end if;
  done := exists (select 1 from public.stock_movements where reference_id = any(ids) and reference_type in ('stock_receipt','stock_count'));
  -- The same order as sales and returns, so two of them cannot wait for each other.
  for it in select r.* from jsonb_to_recordset(p_rows) as r(variant_id uuid, quantity numeric, expected numeric) where not done order by r.variant_id loop
    perform public.record_stock_entry(p_shop_id, it.variant_id, p_kind, it.quantity, it.expected, p_reason, md5(p_request_id::text || it.variant_id::text)::uuid);
  end loop;
  select count(*) into changed from public.stock_movements where reference_id = any(ids) and reference_type in ('stock_receipt','stock_count');
  return jsonb_build_object('already', done, 'changed', changed);
end;
$$;

revoke all on function public.import_products(uuid,jsonb) from public, anon;
revoke all on function public.import_stock(uuid,text,jsonb,text,uuid) from public, anon;
grant execute on function public.import_products(uuid,jsonb) to authenticated;
grant execute on function public.import_stock(uuid,text,jsonb,text,uuid) to authenticated;

commit;
