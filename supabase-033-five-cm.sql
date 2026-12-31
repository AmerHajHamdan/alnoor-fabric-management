-- 033: goods are kept to the centimetre (two decimals of a metre), so that the extra at the cut can move by 5 cm.
-- Run once, after supabase-032-card-fee.sql, and before its page files. An older page may show a rounded balance.
begin;

alter table public.stock_levels alter column quantity type numeric(14,2);
-- The trigger names this column, so it is made again around the change.
drop trigger stock_movements_add_shop on public.stock_movements;
alter table public.stock_movements alter column quantity_delta type numeric(14,2);
create trigger stock_movements_add_shop after insert on public.stock_movements
  for each row when (new.quantity_delta > 0 and new.movement_type in ('transfer_in', 'receipt', 'adjustment'))
  execute function public.add_shop_to_product();
alter table public.invoice_lines alter column quantity type numeric(14,2), alter column cut_extra type numeric(4,2);
alter table public.return_lines alter column quantity type numeric(14,2);
alter table public.stock_transfer_lines alter column quantity type numeric(14,2), alter column received_quantity type numeric(14,2);
alter table public.shops alter column cut_extra type numeric(3,2);

-- The functions stay as they are, except for how exact a quantity may be. Any other text than expected stops the file.
do $$
declare change record; body text; pieces text := 'then 0 else 1 end)';
begin
  for change in select * from (values
    ('record_stock_entry', 'balance numeric(14,1); change numeric(14,1);', 'balance numeric(14,2); change numeric(14,2);'),
    ('record_stock_entry', pieces, 'then 0 else 2 end)'),
    ('request_return', pieces, 'then 0 else 2 end)'),
    ('receive_transfer', pieces, 'then 0 else 2 end)'),
    ('send_transfer', pieces, 'then 0 else 2 end)'),
    ('record_sale', pieces, 'then 0 else 2 end)'),
    ('record_sale', 'extra <> round(extra, 1)', 'extra <> round(extra, 2)'),
    ('record_sale', '|| extra::numeric(4,1) || '' متر''', '|| round(extra * 100) || '' سم'''),
    ('save_shop', 'extra <> round(extra, 1)', 'extra <> round(extra, 2)')) as c(name, old_text, new_text) loop
    select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace = 'public'::regnamespace and proname = change.name;
    if (length(body) - length(replace(body, change.old_text, ''))) <> length(change.old_text) then raise exception 'unexpected text in %', change.name; end if;
    execute replace(body, change.old_text, change.new_text);
  end loop;
end;
$$;

commit;
