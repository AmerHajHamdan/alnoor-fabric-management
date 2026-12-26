-- 010: what each shop prints on its receipts, and the address of its receipt printer. Run once, after supabase-009-payroll.sql.
begin;

create table public.shop_receipts (
  shop_id uuid primary key references public.shops(id),
  phone text check (char_length(phone) <= 60),
  address text check (char_length(address) <= 160),
  closing_line text check (char_length(closing_line) <= 160),
  -- Only an address inside the shop's own network: receipts must never be sent out to the internet.
  printer_ip text check (printer_ip ~ '^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$' and host(printer_ip::inet) = printer_ip),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.shop_receipts enable row level security;
create policy shop_receipts_read on public.shop_receipts for select to authenticated using (public.user_has_shop_access(shop_id));
revoke all on public.shop_receipts from public, anon, authenticated;
grant select on public.shop_receipts to authenticated;

create or replace function public.save_shop_receipt(p_shop_id uuid, p_phone text, p_address text, p_closing_line text, p_printer_ip text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.user_has_shop_permission(p_shop_id, 'shop.settings') then raise exception 'permission required' using errcode = '42501'; end if;
  begin
    insert into public.shop_receipts as r (shop_id, phone, address, closing_line, printer_ip, updated_by)
      values (p_shop_id, nullif(trim(p_phone), ''), nullif(trim(p_address), ''), nullif(trim(p_closing_line), ''), nullif(trim(p_printer_ip), ''), auth.uid())
    on conflict (shop_id) do update set phone = excluded.phone, address = excluded.address, closing_line = excluded.closing_line,
      printer_ip = excluded.printer_ip, updated_by = excluded.updated_by, updated_at = now();
  exception when check_violation or invalid_text_representation then raise exception 'invalid receipt settings';
  end;
end;
$$;
revoke all on function public.save_shop_receipt(uuid,text,text,text,text) from public, anon;
grant execute on function public.save_shop_receipt(uuid,text,text,text,text) to authenticated;

commit;
