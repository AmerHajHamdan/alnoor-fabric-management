-- 043: each shop's receipt can have a logo and its own layout. Run once, after supabase-042-invoice-delete-permission.sql.
begin;

alter table public.shop_receipts
  add column design jsonb not null default '{}' check (jsonb_typeof(design) = 'object' and char_length(design::text) <= 2000),
  -- A small picture kept as text, short enough for one Excel cell of the data copy.
  add column logo text check (logo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$' and char_length(logo) <= 32000);

drop function public.save_shop_receipt(uuid,text,text,text,text);
-- p_design and p_logo: null keeps what is there; an empty logo removes it.
-- p_all (management): the layout and the logo go to every shop. Phone, address, closing line and printer stay each shop's own.
create function public.save_shop_receipt(p_shop_id uuid, p_phone text, p_address text, p_closing_line text, p_printer_ip text, p_design jsonb default null, p_logo text default null, p_all boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare company uuid;
begin
  if not public.user_has_shop_permission(p_shop_id, 'shop.settings') then raise exception 'permission required' using errcode = '42501'; end if;
  select company_id into company from public.shops where id = p_shop_id;
  if p_all and not public.user_is_company_executive(company) then raise exception 'permission required' using errcode = '42501'; end if;
  begin
    insert into public.shop_receipts as r (shop_id, phone, address, closing_line, printer_ip, design, logo, updated_by)
      values (p_shop_id, nullif(trim(p_phone), ''), nullif(trim(p_address), ''), nullif(trim(p_closing_line), ''), nullif(trim(p_printer_ip), ''), coalesce(p_design, '{}'), nullif(p_logo, ''), auth.uid())
    on conflict (shop_id) do update set phone = excluded.phone, address = excluded.address, closing_line = excluded.closing_line, printer_ip = excluded.printer_ip,
      design = coalesce(p_design, r.design), logo = case when p_logo is null then r.logo else excluded.logo end, updated_by = excluded.updated_by, updated_at = now();
    if p_all then
      insert into public.shop_receipts as r (shop_id, design, logo, updated_by)
        select s.id, mine.design, mine.logo, auth.uid() from public.shops s, public.shop_receipts mine
        where s.company_id = company and s.id <> p_shop_id and mine.shop_id = p_shop_id
      on conflict (shop_id) do update set design = excluded.design, logo = excluded.logo, updated_by = excluded.updated_by, updated_at = now();
    end if;
  exception when check_violation or invalid_text_representation then raise exception 'invalid receipt settings';
  end;
end;
$$;
revoke all on function public.save_shop_receipt(uuid,text,text,text,text,jsonb,text,boolean) from public, anon;
grant execute on function public.save_shop_receipt(uuid,text,text,text,text,jsonb,text,boolean) to authenticated;

commit;
