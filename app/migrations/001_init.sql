-- Brands we file for, their suppliers, and the packaging specs suppliers give us.
-- Kept small on purpose: this is the six-week test, not the platform.

create table brands (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  contact_name  text,
  contact_email text,
  created_at    timestamptz not null default now()
);

create table suppliers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  contact_email text,
  created_at    timestamptz not null default now()
);

create table skus (
  id       uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id) on delete cascade,
  code     text not null,
  name     text not null,
  unique (brand_id, code)
);

-- One row per request we send a supplier on a brand's behalf. The token is
-- the whole of the access control: whoever holds the link can answer it.
create table spec_requests (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique,
  brand_id    uuid not null references brands(id) on delete cascade,
  supplier_id uuid not null references suppliers(id) on delete cascade,
  items       text[] not null check (cardinality(items) > 0),
  note        text,
  sent_at     timestamptz not null default now(),
  answered_at timestamptz,
  overdue_at  timestamptz
);

-- A packaging component as the supplier describes it. share_scope records the
-- supplier's choice: only the brand that asked, or any brand buying the same
-- stock item from them.
create table components (
  id                 uuid primary key default gen_random_uuid(),
  supplier_id        uuid not null references suppliers(id) on delete cascade,
  request_id         uuid references spec_requests(id) on delete set null,
  stock_item         text not null,
  notes              text,
  supplier_code      text,
  format             text not null,
  material           text not null,
  weight_grams       numeric(10,3) not null check (weight_grams > 0),
  recycled_pct       numeric(5,2) not null check (recycled_pct between 0 and 100),
  share_scope        text not null check (share_scope in ('requesting_brand', 'any_buyer')),
  submitted_by_name  text not null,
  submitted_by_email text not null,
  submitted_at       timestamptz not null default now()
);

create table sku_components (
  sku_id         uuid not null references skus(id) on delete cascade,
  component_id   uuid not null references components(id) on delete cascade,
  units_per_sku  integer not null default 1 check (units_per_sku > 0),
  primary key (sku_id, component_id)
);

create index spec_requests_open on spec_requests (sent_at) where answered_at is null;
