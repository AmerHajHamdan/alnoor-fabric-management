-- 011: one picture for each product. Run once, after supabase-010-receipts.sql.
-- Files live in a public bucket: anyone holding a picture's exact link can open it, and nobody can list them without permission.
-- Only small JPEG files are accepted; the browser shrinks a photo before sending it.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-images', 'product-images', true, 400000, array['image/jpeg']);

-- A new picture gets a new name, so browsers may keep the old one for as long as they like.
alter table public.products add column image_path text;
alter table public.products add constraint products_image_path_check
  check (image_path ~ ('^' || id::text || '/[0-9a-f-]{36}\.jpg$'));
grant update (image_path) on public.products to authenticated;

-- The first folder of a file's name is its product. Whoever may change the product may change its picture.
create or replace function public.manages_product_image(object_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.products p where p.id::text = split_part(object_name, '/', 1) and public.user_is_company_executive(p.company_id))
$$;
revoke all on function public.manages_product_image(text) from public, anon;
grant execute on function public.manages_product_image(text) to authenticated;

create policy product_images_add on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and public.manages_product_image(name));
-- Deleting a file needs permission to see it as well.
create policy product_images_see on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and public.manages_product_image(name));
create policy product_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.manages_product_image(name));

commit;
