-- ============================================================================
-- Local rehearsal of migration 0011 (PostgreSQL 17, cargoflow_rehearsal).
-- Synthetic data only (Naveed / Farhad test fixtures). NEVER run on staging
-- or production. Run as: psql -U <user> -d cargoflow_rehearsal -f this_file
-- ============================================================================
\set ON_ERROR_STOP on

-- ---- identity fixture ------------------------------------------------------
alter table auth.users add column if not exists raw_user_meta_data jsonb default '{}'::jsonb;
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'rehearsal-owner@test.local')
on conflict (id) do nothing;

insert into public.profiles (id, email, full_name, country_code, role, billing_country_verified)
values ('11111111-1111-1111-1111-111111111111', 'rehearsal-owner@test.local', 'Rehearsal Owner', 'PK', 'customer', true)
on conflict (id) do nothing;

insert into public.subscriptions (user_id, plan, status, starts_at, expires_at, source)
values ('11111111-1111-1111-1111-111111111111', 'monthly', 'active',
        now() - interval '1 day', now() + interval '1 year', 'complimentary')
on conflict do nothing;

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","aal":"aal1"}', false);

-- ---- business settings + parties + products --------------------------------
insert into public.business_settings (user_id, business_name, default_currency, timezone)
values ('11111111-1111-1111-1111-111111111111', 'Rehearsal Traders', 'PKR', 'Asia/Karachi')
on conflict (user_id) do update set business_name = excluded.business_name;

delete from public.business_customers where user_id = '11111111-1111-1111-1111-111111111111'
  and customer_name in ('Naveed', 'Farhad');

with s as (select id from public.business_settings where user_id = '11111111-1111-1111-1111-111111111111')
insert into public.business_customers
  (user_id, business_settings_id, customer_name, phone, outstanding_balance)
select '11111111-1111-1111-1111-111111111111', s.id, x.name, null, 0 from s,
  (values ('Naveed'), ('Farhad')) as x(name)
returning id, customer_name;

delete from public.business_products where user_id = '11111111-1111-1111-1111-111111111111'
  and sku in ('R-1','R-2','R-3');

with s as (select id from public.business_settings where user_id = '11111111-1111-1111-1111-111111111111')
insert into public.business_products
  (user_id, business_settings_id, product_name, sku, unit_price, currency, tax_percentage)
select '11111111-1111-1111-1111-111111111111', s.id, x.name, x.sku, x.price, 'PKR', 0
from s, (values ('Rice 25kg','R-1', 4200.00), ('Sugar 50kg','R-2', 8100.00), ('Oil Tin','R-3', 9350.50)) as x(name,sku,price)
returning id, sku, unit_price;

-- ---- invoice 1: Naveed, 2 lines, via the canonical atomic RPC --------------
with s as (select id from public.business_settings where user_id = '11111111-1111-1111-1111-111111111111'),
c as (select id from public.business_customers where user_id = '11111111-1111-1111-1111-111111111111' and customer_name = 'Naveed'),
p as (select id, sku, unit_price, product_name from public.business_products where user_id = '11111111-1111-1111-1111-111111111111'),
inv as (
  select jsonb_build_object(
    'business_settings_id', (select id from s),
    'customer_id', (select id from c),
    'invoice_date', current_date,
    'due_date', current_date + 15,
    'currency', 'PKR',
    'is_draft', false,
    'notes', 'rehearsal invoice 1'
  ) as hdr
),
lines as (
  select jsonb_agg(x.line) as lines from (
    select jsonb_build_object(
      'product_id', p.id, 'product_name', p.product_name, 'sku', p.sku,
      'quantity', 10, 'unit_price', p.unit_price,
      'discount_type', 'none', 'tax_percentage', 0) as line
    from p where p.sku in ('R-1','R-2')
  ) x
)
select public.create_invoice_with_lines(inv.hdr, lines.lines) as invoice1_result
from inv, lines \gset

-- ---- invoice 2: Farhad, partial payment scenario ---------------------------
with s as (select id from public.business_settings where user_id = '11111111-1111-1111-1111-111111111111'),
c as (select id from public.business_customers where user_id = '11111111-1111-1111-1111-111111111111' and customer_name = 'Farhad'),
p as (select id, sku, unit_price, product_name from public.business_products where user_id = '11111111-1111-1111-1111-111111111111'),
inv as (
  select jsonb_build_object(
    'business_settings_id', (select id from s),
    'customer_id', (select id from c),
    'invoice_date', current_date,
    'currency', 'PKR',
    'is_draft', false
  ) as hdr
),
lines as (
  select jsonb_agg(x.line) as lines from (
    select jsonb_build_object(
      'product_id', p.id, 'product_name', p.product_name, 'sku', p.sku,
      'quantity', 3, 'unit_price', p.unit_price,
      'discount_type', 'none', 'tax_percentage', 0) as line
    from p where p.sku = 'R-3'
  ) x
)
select public.create_invoice_with_lines(inv.hdr, lines.lines) as invoice2_result
from inv, lines \gset

-- show results
select 'invoice1' as which, :'invoice1_result'::jsonb as result
union all
select 'invoice2', :'invoice2_result'::jsonb;
