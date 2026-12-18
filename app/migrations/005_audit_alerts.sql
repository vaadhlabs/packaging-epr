-- Who changed what, and what needs someone's attention.

-- One row per change anyone made: a person on the screens, us on the
-- command line, a supplier through a spec link. Rows are only ever added.
-- The trigger below refuses updates and deletes, so the record can't be
-- quietly edited after the fact, by us or anyone with the app's database login.
-- How long to keep it is a question for counsel; until then, nothing is removed.
create table audit_events (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  actor_user_id uuid references users(id) on delete set null,
  actor         text not null,
  brand_id      uuid references brands(id) on delete set null,
  action        text not null,
  summary       text not null,
  details       jsonb not null default '{}'
);

create index audit_events_brand on audit_events (brand_id, at desc);

create function audit_events_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_events is append-only: rows can be added, never changed or removed';
end $$;

create trigger audit_events_no_change before update or delete on audit_events
  for each row execute function audit_events_append_only();
create trigger audit_events_no_truncate before truncate on audit_events
  for each statement execute function audit_events_append_only();

-- Something that needs a person: a supplier three weeks late, a component
-- no rule can place, a pair of orders that may be one, the 31 May report
-- coming up with gaps. The worker opens one when the condition starts and
-- closes it when the condition stops; nobody has to dismiss it by hand.
-- The key stops the same condition opening twice.
create table alerts (
  id              uuid primary key default gen_random_uuid(),
  brand_id        uuid not null references brands(id) on delete cascade,
  kind            text not null,
  key             text not null,
  audience        text not null check (audience in ('brand', 'staff')),
  message         text not null,
  opened_at       timestamptz not null default now(),
  resolved_at     timestamptz,
  emailed_at      timestamptz
);

create unique index alerts_open_once on alerts (brand_id, kind, key) where resolved_at is null;
