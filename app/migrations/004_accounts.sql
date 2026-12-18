-- People who sign in: our staff, and the owners and members of each brand.
-- There are no passwords. Signing in means proving you hold the email
-- address: a link or a six-digit code, sent to it, good for 15 minutes.
-- Suppliers never sign in; their spec links stay the only key they need.

create table users (
  id              uuid primary key default gen_random_uuid(),
  email           text not null unique check (email = lower(email)),
  name            text,
  is_staff        boolean not null default false,
  created_at      timestamptz not null default now(),
  last_sign_in_at timestamptz
);

-- A person's place in a brand. Owners invite and remove people; members
-- upload sales and read estimates. Staff need no row here: they see every
-- brand. Access is checked against this table on every request, so removing
-- a row takes effect on the person's next click.
create table memberships (
  user_id    uuid not null references users(id) on delete cascade,
  brand_id   uuid not null references brands(id) on delete cascade,
  role       text not null check (role in ('owner', 'member')),
  added_by   uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, brand_id)
);

-- One sign-in attempt. Only hashes are stored, so a copy of this table
-- can't be used to sign in. A wrong code counts against the attempt, and
-- five wrong codes end it.
create table sign_in_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  link_hash  text not null unique,
  code_hash  text not null,
  attempts   integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

create index sign_in_tokens_user on sign_in_tokens (user_id, created_at);

-- A signed-in browser. The cookie holds a random token; we keep its hash.
-- Signing out sets ended_at.
create table sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  ended_at     timestamptz,
  user_agent   text
);

-- Who uploaded a sales file from the screens.
alter table sales_imports add column uploaded_by uuid references users(id) on delete set null;
