-- Amazon and wholesale orders beside Shopify's, counted once across them.

alter table sales_imports drop constraint sales_imports_source_check;
alter table sales_imports add constraint sales_imports_source_check check (source in ('shopify', 'amazon', 'wholesale'));

alter table sales_lines add constraint sales_lines_source_check check (source in ('shopify', 'amazon', 'wholesale'));

-- Order numbers are only unique within a source: a wholesale invoice 1001 is
-- not Shopify order #1001. Re-importing a file still adds nothing.
alter table sales_lines drop constraint sales_lines_brand_id_order_ref_sku_code_ship_state_key;
alter table sales_lines add constraint sales_lines_once_per_source unique (brand_id, source, order_ref, sku_code, ship_state);

-- The same order's number in another source, when the file names it: Amazon's
-- merchant-order-id, a wholesale row's Shopify order, an Amazon number in a
-- Shopify order's notes.
alter table sales_lines add column linked_source text check (linked_source in ('shopify', 'amazon', 'wholesale'));
alter table sales_lines add column linked_ref text;

-- A person's call on two orders the files don't link: the same order, or not.
create table order_matches (
  id         uuid primary key default gen_random_uuid(),
  brand_id   uuid not null references brands(id) on delete cascade,
  source_a   text not null,
  ref_a      text not null,
  source_b   text not null,
  ref_b      text not null,
  same       boolean not null,
  reason     text not null,
  decided_by text not null,
  decided_at timestamptz not null default now(),
  unique (brand_id, source_a, ref_a, source_b, ref_b)
);
