-- APEX METAL INDUSTRIES: order, delivery and stock system
create extension if not exists pg_cron;

create table public.apex_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.apex_access_codes (
  code_hash text primary key,
  expires_at timestamptz not null,
  used_at timestamptz
);
create table public.apex_marketers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  designation text not null default '' check (length(designation) <= 200),
  area text not null default '' check (length(area) <= 200)
);
create table public.apex_parties (
  id uuid primary key default gen_random_uuid(),
  marketer_id uuid not null references public.apex_marketers(id),
  name text not null check (length(trim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  address text not null default '' check (length(address) <= 500),
  discount_pct numeric(7,4) not null default 0 check (discount_pct between 0 and 100),
  unique (marketer_id, name)
);
create table public.apex_products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(trim(code)) between 1 and 60),
  name text not null check (length(trim(name)) between 1 and 300),
  price numeric(14,2) not null default 0 check (price >= 0),
  opening_qty numeric(14,3) not null default 0,
  created_at timestamptz not null default now(),
  forecast_qty numeric(14,3) not null default 0 check (forecast_qty >= 0)
);
create table public.apex_orders (
  id uuid primary key default gen_random_uuid(),
  order_date date not null,
  party_id uuid not null references public.apex_parties(id),
  product_id uuid not null references public.apex_products(id),
  qty numeric(14,3) not null check (qty > 0),
  price numeric(14,2) not null check (price >= 0),
  default_price numeric(14,2) not null default 0,
  discount_pct numeric(7,4) not null default 0 check (discount_pct between 0 and 100),
  note text not null default '' check (length(note) <= 2000),
  created_at timestamptz not null default now()
);
create table public.apex_deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.apex_orders(id),
  delivery_date date not null,
  qty numeric(14,3) not null check (qty > 0),
  created_at timestamptz not null default now()
);
create table public.apex_receives (
  id uuid primary key default gen_random_uuid(),
  receive_date date not null,
  voucher_no text not null default '' check (length(voucher_no) <= 60),
  product_id uuid not null references public.apex_products(id),
  qty numeric(14,3) not null check (qty > 0),
  created_at timestamptz not null default now()
);
create table public.apex_backups (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('auto','manual','before-restore')),
  counts jsonb not null,
  data jsonb not null
);
create table public.apex_activity (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  action text not null,
  item text not null,
  before jsonb,
  after jsonb
);
create index on public.apex_parties (marketer_id);
create index on public.apex_orders (party_id);
create index on public.apex_orders (product_id);
create index on public.apex_deliveries (order_id);
create index on public.apex_receives (product_id);
create index on public.apex_activity (at desc);

-- who may use the system
create function public.apex_is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.apex_members m where m.user_id = (select auth.uid()))
$$;
create function public.apex_require_member() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.apex_is_member() then raise exception 'You are not allowed to use this system.' using errcode = '42501'; end if;
end $$;
create function public.apex_bulk() returns boolean
language sql stable set search_path = '' as $$ select coalesce(current_setting('apex.bulk', true), '') = 'on' $$;

-- stock
create function public.apex_stock(p uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select opening_qty from public.apex_products where id = p), 0)
       + coalesce((select sum(qty) from public.apex_receives where product_id = p), 0)
       - coalesce((select sum(d.qty) from public.apex_deliveries d join public.apex_orders o on o.id = d.order_id where o.product_id = p), 0)
$$;
create function public.apex_check_stock(p uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s numeric; c text;
begin
  select code into c from public.apex_products where id = p for update;
  s := public.apex_stock(p);
  if s < 0 then raise exception 'Not enough stock for %. It would go % below zero.', c, trim_scale(-s) using errcode = 'P0001'; end if;
end $$;

create function public.apex_guard_delivery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.apex_orders; done numeric;
begin
  if public.apex_bulk() then return null; end if;
  if tg_op = 'UPDATE' and new.order_id <> old.order_id then raise exception 'A delivery cannot move to another order.'; end if;
  select * into o from public.apex_orders where id = new.order_id for update;
  select coalesce(sum(qty), 0) into done from public.apex_deliveries where order_id = o.id;
  if done > o.qty then raise exception 'Delivered quantity cannot be more than the order quantity (%).', trim_scale(o.qty); end if;
  if tg_op = 'INSERT' or new.qty > old.qty then perform public.apex_check_stock(o.product_id); end if;
  return null;
end $$;
create trigger guard after insert or update on public.apex_deliveries for each row execute function public.apex_guard_delivery();

create function public.apex_guard_receive() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.apex_bulk() then return null; end if;
  if tg_op = 'DELETE' or new.product_id <> old.product_id or new.qty < old.qty then perform public.apex_check_stock(old.product_id); end if;
  return null;
end $$;
create trigger guard after update or delete on public.apex_receives for each row execute function public.apex_guard_receive();

create function public.apex_guard_opening() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.apex_bulk() and new.opening_qty < old.opening_qty then perform public.apex_check_stock(new.id); end if;
  return null;
end $$;
create trigger guard after update of opening_qty on public.apex_products for each row execute function public.apex_guard_opening();

create function public.apex_guard_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare done numeric;
begin
  if public.apex_bulk() then return new; end if;
  select coalesce(sum(qty), 0) into done from public.apex_deliveries where order_id = old.id;
  if new.qty < done then raise exception 'Order quantity cannot be less than the delivered quantity (%).', trim_scale(done); end if;
  return new;
end $$;
create trigger guard before update on public.apex_orders for each row execute function public.apex_guard_order();
-- a wrong product can be corrected also after a delivery: what was delivered then counts for the new product, so its stock has to be enough
create function public.apex_guard_order_product() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.apex_bulk() then return null; end if;
  if exists (select 1 from public.apex_deliveries where order_id = new.id) then perform public.apex_check_stock(new.product_id); end if;
  return null;
end $$;
create trigger guard_product after update of product_id on public.apex_orders for each row when (old.product_id is distinct from new.product_id) execute function public.apex_guard_order_product();

-- activity log
create function public.apex_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.apex_bulk() then return null; end if;
  insert into public.apex_activity (user_id, action, item, before, after)
  values ((select auth.uid()), lower(tg_op), replace(tg_table_name, 'apex_', ''),
    case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['marketers','parties','products','orders','deliveries','receives'] loop
    execute format('create trigger log after insert or update or delete on public.apex_%s for each row execute function public.apex_log()', t);
  end loop;
end $$;

-- one delivery for a party and product fills the oldest open orders first
create function public.apex_deliver(p_party uuid, p_product uuid, p_qty numeric, p_date date) returns setof public.apex_deliveries
language plpgsql security definer set search_path = '' as $$
declare r record; rest numeric := p_qty; take numeric; d public.apex_deliveries;
begin
  perform public.apex_require_member();
  if p_qty is null or p_qty <= 0 then raise exception 'Enter a quantity more than zero.'; end if;
  if p_date is null then raise exception 'Choose a delivery date.'; end if;
  perform 1 from public.apex_products where id = p_product for update;
  for r in
    select o.id, o.qty - coalesce((select sum(x.qty) from public.apex_deliveries x where x.order_id = o.id), 0) as pend
    from public.apex_orders o where o.party_id = p_party and o.product_id = p_product
    order by o.order_date, o.created_at, o.id for update
  loop
    exit when rest <= 0;
    continue when r.pend <= 0;
    take := least(rest, r.pend);
    insert into public.apex_deliveries (order_id, delivery_date, qty) values (r.id, p_date, take) returning * into d;
    rest := rest - take;
    return next d;
  end loop;
  if rest > 0 then raise exception 'That is % more than the pending quantity.', trim_scale(rest); end if;
end $$;

-- backups
create function public.apex_snapshot() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('app','APEX','version',60,'created_at',now(),
    'marketers', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_marketers t), '[]'),
    'parties', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_parties t), '[]'),
    'products', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_products t), '[]'),
    'orders', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_orders t), '[]'),
    'deliveries', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_deliveries t), '[]'),
    'receives', coalesce((select jsonb_agg(to_jsonb(t)) from public.apex_receives t), '[]'))
$$;
create function public.apex_make_backup(p_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.apex_snapshot(); i uuid;
begin
  insert into public.apex_backups (kind, counts, data) values (p_kind, jsonb_build_object(
    'marketers', jsonb_array_length(s->'marketers'), 'parties', jsonb_array_length(s->'parties'), 'products', jsonb_array_length(s->'products'),
    'orders', jsonb_array_length(s->'orders'), 'deliveries', jsonb_array_length(s->'deliveries'), 'receives', jsonb_array_length(s->'receives')), s)
  returning id into i;
  delete from public.apex_backups b where b.id in (
    select id from (select id, row_number() over (partition by kind order by created_at desc) n from public.apex_backups) x where n > 30);
  delete from public.apex_activity where at < now() - interval '1 year';
  return i;
end $$;
create function public.apex_backup_now() returns uuid
language plpgsql security definer set search_path = '' as $$
begin perform public.apex_require_member(); return public.apex_make_backup('manual'); end $$;

create function public.apex_restore(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  perform public.apex_require_member();
  foreach k in array array['marketers','parties','products','orders','deliveries','receives'] loop
    if jsonb_typeof(p->k) is distinct from 'array' then raise exception 'This is not a complete APEX backup (% is missing).', k; end if;
  end loop;
  perform public.apex_make_backup('before-restore');
  perform set_config('apex.bulk', 'on', true);
  delete from public.apex_deliveries where true;
  delete from public.apex_receives where true;
  delete from public.apex_orders where true;
  delete from public.apex_parties where true;
  delete from public.apex_marketers where true;
  delete from public.apex_products where true;
  -- backups made before these details existed get them empty
  insert into public.apex_marketers select r.* from jsonb_array_elements(p->'marketers') e, jsonb_populate_record(null::public.apex_marketers, '{"designation":"","area":""}'::jsonb || e) r;
  insert into public.apex_parties select r.* from jsonb_array_elements(p->'parties') e, jsonb_populate_record(null::public.apex_parties, '{"address":"","discount_pct":0}'::jsonb || e) r;
  insert into public.apex_products select r.* from jsonb_array_elements(p->'products') e, jsonb_populate_record(null::public.apex_products, '{"forecast_qty":0}'::jsonb || e) r;
  insert into public.apex_orders select * from jsonb_populate_recordset(null::public.apex_orders, p->'orders');
  insert into public.apex_deliveries select * from jsonb_populate_recordset(null::public.apex_deliveries, p->'deliveries');
  insert into public.apex_receives select * from jsonb_populate_recordset(null::public.apex_receives, p->'receives');
  if exists (select 1 from public.apex_orders o join public.apex_deliveries d on d.order_id = o.id group by o.id having sum(d.qty) > o.qty) then
    raise exception 'This file has an order with more delivered than ordered.';
  end if;
  perform set_config('apex.bulk', 'off', true);
  insert into public.apex_activity (user_id, action, item) values ((select auth.uid()), 'restore', 'all data');
end $$;
create function public.apex_restore_backup(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s jsonb;
begin
  perform public.apex_require_member();
  select data into s from public.apex_backups where id = p_id;
  if s is null then raise exception 'Backup not found.'; end if;
  perform public.apex_restore(s);
end $$;

-- opening stock from Excel: {"product id": quantity}
create function public.apex_set_openings(p jsonb) returns setof public.apex_products
language plpgsql security definer set search_path = '' as $$
begin
  perform public.apex_require_member();
  return query update public.apex_products t set opening_qty = (e.value)::numeric
    from jsonb_each_text(p) e where t.id = e.key::uuid returning t.*;
end $$;

-- the forecast from Excel, in the same way. It never touches the stock
create function public.apex_set_forecasts(p jsonb) returns setof public.apex_products
language plpgsql security definer set search_path = '' as $$
begin
  perform public.apex_require_member();
  return query update public.apex_products t set forecast_qty = (e.value)::numeric
    from jsonb_each_text(p) e where t.id = e.key::uuid returning t.*;
end $$;

-- access
do $$ declare t text; begin
  foreach t in array array['members','access_codes','marketers','parties','products','orders','deliveries','receives','backups','activity'] loop
    execute format('alter table public.apex_%s enable row level security', t);
    execute format('revoke all on public.apex_%s from anon, authenticated', t);
  end loop;
  foreach t in array array['marketers','parties','products','orders','deliveries','receives'] loop
    execute format('grant select, insert, update, delete on public.apex_%s to authenticated', t);
    execute format('create policy members on public.apex_%s for all to authenticated using ((select public.apex_is_member())) with check ((select public.apex_is_member()))', t);
    execute format('alter publication supabase_realtime add table public.apex_%s', t);
  end loop;
  foreach t in array array['backups','activity'] loop
    execute format('grant select on public.apex_%s to authenticated', t);
    execute format('create policy members on public.apex_%s for select to authenticated using ((select public.apex_is_member()))', t);
  end loop;
end $$;
grant select, insert, update on public.apex_members, public.apex_access_codes to service_role;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'apex\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.apex_is_member(), public.apex_deliver(uuid,uuid,numeric,date), public.apex_backup_now(),
  public.apex_restore(jsonb), public.apex_restore_backup(uuid), public.apex_set_openings(jsonb), public.apex_set_forecasts(jsonb) to authenticated;

-- every night at 9:00 PM Bangladesh time (15:00 UTC)
select cron.schedule('apex-backup-9pm', '0 15 * * *', $$select public.apex_make_backup('auto')$$);
