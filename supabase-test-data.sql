-- Made-up data for the test copy. Run once in the TEST project, after every numbered file and after its management
-- account has been added under Authentication. It refuses to run where a company exists, so it cannot touch the real one.
do $$
declare boss uuid; company uuid; w_tripoli uuid; w_sabratha uuid; w_jmail uuid; tripoli uuid; sabratha uuid; jmail1 uuid; jmail2 uuid; shop uuid;
begin
  if exists (select 1 from public.companies) then raise exception 'a company exists here: this file is for an empty test project only'; end if;
  if (select count(*) from auth.users) <> 1 then raise exception 'add exactly one user (the management account) under Authentication first'; end if;
  select id into boss from auth.users;
  -- The rest runs as that account, through the same functions and checks as the app.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', boss, 'role', 'authenticated')::text, true);

  insert into public.companies(name) values ('النور للأقمشة (تجريبي)') returning id into company;
  insert into public.company_memberships(company_id, user_id, role) values (company, boss, 'executive');
  w_tripoli := public.save_warehouse(null, 'مخزن طرابلس التجريبي', 'طرابلس', true);
  w_sabratha := public.save_warehouse(null, 'مخزن صبراتة التجريبي', 'صبراتة', true);
  w_jmail := public.save_warehouse(null, 'مخزن الجميل التجريبي', 'الجميل', true);
  tripoli := public.save_shop(null, 'طرابلس (تجريبي)', 'طرابلس', w_tripoli, 'TT', true);
  sabratha := public.save_shop(null, 'صبراتة (تجريبي)', 'صبراتة', w_sabratha, 'TS', true);
  jmail1 := public.save_shop(null, 'الجميل 1 (تجريبي)', 'الجميل', w_jmail, 'TJ', true);
  jmail2 := public.save_shop(null, 'الجميل 2 (تجريبي)', 'الجميل', w_jmail, 'TK', true);

  perform public.import_products(company, (select jsonb_agg(jsonb_build_object('code', code, 'name', name, 'unit', unit, 'price', price, 'cost', cost,
    'colors', (select jsonb_agg(jsonb_build_object('code', lpad(n::text, 2, '0'))) from generate_series(1, colours) n)))
    from (values ('9001', 'قماش تجريبي أ', 'meter', 8, 5, 6), ('9002', 'قماش تجريبي ب', 'meter', 9.5, 6, 4),
      ('9003', 'قماش تجريبي ج', 'meter', 7, 4.25, 3), ('9004', 'شال تجريبي', 'piece', 15, 9, 2)) as item(code, name, unit, price, cost, colours)));
  foreach shop in array array[tripoli, sabratha, jmail1] loop
    perform public.import_stock(shop, 'receipt', (select jsonb_agg(jsonb_build_object('variant_id', id, 'quantity', 100)) from public.product_variants), 'رصيد تجريبي', gen_random_uuid());
  end loop;

  foreach shop in array array[tripoli, sabratha, jmail1, jmail2] loop
    perform public.import_customers(shop, '[{"name":"معرض تجريبي 1","phone":"0910000001","area":"منطقة تجريبية","marketer":"مسوق تجريبي","due":450},{"name":"معرض تجريبي 2","phone":"0910000002","due":0}]');
    perform public.save_shop_receipt(shop, '0910000000', 'عنوان تجريبي', 'إيصال تجريبي وليس فاتورة حقيقية', null);
    perform public.record_treasury_move(shop, null, 'cash', 1000, 'رصيد تجريبي', gen_random_uuid());
  end loop;
end;
$$;
