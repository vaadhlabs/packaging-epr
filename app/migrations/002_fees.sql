-- What a brand owes: CAA's published rates, the sales that went into each
-- state, which CAA category each component falls in, and every estimate we
-- ran, so a figure from March can be explained in June.

-- One row per CAA document we took rates from, with the day we read it.
create table fee_sources (
  id           text primary key,
  state        text not null check (state in ('CA', 'CO', 'OR')),
  program_year integer not null,
  title        text not null,
  url          text not null,
  published_on date,
  read_on      date not null,
  note         text
);

-- A rate for one CAA reporting category in one program year. effective_from
-- and effective_to bound the time this row was the published rate. When CAA
-- revises a schedule we add rows with a later effective_from and the loader
-- closes the old ones; nothing is overwritten, so older estimates can be rerun
-- as of their date. Amounts are dollars. Oregon has negative rates (credits).
create table fee_rates (
  id             uuid primary key default gen_random_uuid(),
  state          text not null check (state in ('CA', 'CO', 'OR')),
  category_key   text not null,
  category_code  text,
  category_name  text not null,
  program_year   integer not null,
  per_lb         numeric(10,4) not null,
  -- California only: charged on the plastic in a category "with plastic component".
  reuse_per_lb   numeric(10,4) not null default 0,
  ppmf_per_lb    numeric(10,4) not null default 0,
  ppmf_per_unit  numeric(10,4) not null default 0,
  source_id      text not null references fee_sources(id),
  source_page    integer not null,
  effective_from date not null,
  effective_to   date,
  check (effective_to is null or effective_to > effective_from),
  unique (state, category_key, program_year, effective_from)
);

-- Oregon and Colorado let a producer supplying 10 tons or less pay a flat
-- amount instead of per-pound rates. Oregon counts metric tons, Colorado short tons.
create table flat_fee_tiers (
  id             uuid primary key default gen_random_uuid(),
  state          text not null check (state in ('CO', 'OR')),
  program_year   integer not null,
  ton_unit       text not null check (ton_unit in ('metric', 'short')),
  min_tons       numeric(8,3) not null,
  max_tons       numeric(8,3) not null check (max_tons > min_tons),
  fee            numeric(10,2) not null,
  condition      text,
  source_id      text not null references fee_sources(id),
  source_page    integer not null,
  effective_from date not null,
  effective_to   date,
  unique (state, program_year, min_tons, effective_from)
);

-- Facts about a component that CAA's categories turn on and the spec form
-- doesn't ask: whether two or more sides are 2 inches or less, and whether the
-- plastic is clear. They describe the physical item, so one answer serves every
-- brand that uses the spec.
create table component_facts (
  component_id uuid primary key references components(id) on delete cascade,
  small_format boolean,
  clear        boolean,
  set_by       text not null,
  note         text,
  set_at       timestamptz not null default now()
);

-- A category chosen by hand for one component in one state, where the rules
-- can't decide (laminates, polystyrene, "something else") or got it wrong.
create table component_categories (
  component_id uuid not null references components(id) on delete cascade,
  state        text not null check (state in ('CA', 'CO', 'OR')),
  category_key text not null,
  reason       text not null,
  decided_by   text not null,
  decided_at   timestamptz not null default now(),
  primary key (component_id, state)
);

create table sales_imports (
  id                    uuid primary key default gen_random_uuid(),
  brand_id              uuid not null references brands(id) on delete cascade,
  source                text not null check (source in ('shopify')),
  file_name             text,
  imported_at           timestamptz not null default now(),
  lines_added           integer not null,
  lines_already_counted integer not null,
  lines_set_aside       integer not null,
  summary               jsonb not null
);

-- Units of a SKU shipped to a state on one order. The unique key is what
-- "counted once" means: the same order, SKU and ship-to state from a second,
-- overlapping export adds nothing.
create table sales_lines (
  id           uuid primary key default gen_random_uuid(),
  brand_id     uuid not null references brands(id) on delete cascade,
  import_id    uuid not null references sales_imports(id) on delete cascade,
  source       text not null,
  order_ref    text not null,
  sku_code     text not null,
  ship_state   text not null,
  ship_country text not null,
  quantity     integer not null check (quantity > 0),
  ordered_on   date not null,
  unique (brand_id, order_ref, sku_code, ship_state)
);

create index sales_lines_brand_year on sales_lines (brand_id, ship_state, ordered_on);

-- Every estimate we ran, with the lines and the rate rows behind it.
create table fee_estimates (
  id           uuid primary key default gen_random_uuid(),
  brand_id     uuid not null references brands(id) on delete cascade,
  data_year    integer not null,
  program_year integer not null,
  rates_year   integer,
  as_of        date not null,
  created_at   timestamptz not null default now(),
  totals       jsonb not null,
  lines        jsonb not null
);
