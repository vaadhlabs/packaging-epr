-- What a brand pays us. The offer is a fixed price per brand for all three
-- states, with a deposit that counts toward it and comes back if we can't
-- file. The price is set per brand, since the test quotes two.
-- Amounts are whole cents.

create table quotes (
  brand_id      uuid primary key references brands(id) on delete cascade,
  price_cents   integer not null check (price_cents > 0),
  deposit_cents integer not null check (deposit_cents >= 0),
  note          text,
  set_by        text not null,
  set_at        timestamptz not null default now(),
  check (deposit_cents <= price_cents)
);

-- Money asked for, received or given back. With no payment provider chosen
-- yet, an owner asks for a payment link (status requested), staff send one
-- by hand and record it as paid when it lands. A refund is its own row.
create table payments (
  id           uuid primary key default gen_random_uuid(),
  brand_id     uuid not null references brands(id) on delete cascade,
  kind         text not null check (kind in ('deposit', 'balance', 'refund')),
  amount_cents integer not null check (amount_cents > 0),
  status       text not null check (status in ('requested', 'paid', 'cancelled')),
  method       text,
  reference    text,
  requested_by uuid references users(id) on delete set null,
  recorded_by  text,
  requested_at timestamptz not null default now(),
  paid_at      timestamptz
);

create index payments_brand on payments (brand_id, requested_at);
