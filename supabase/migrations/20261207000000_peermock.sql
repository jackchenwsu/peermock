create schema peermock;
revoke all on schema peermock from public, anon, authenticated;

create table peermock.invite (
  singleton boolean primary key default true check (singleton),
  digest text not null
);

create table peermock.members (
  id uuid primary key references auth.users(id) on delete cascade,
  admin boolean not null default false,
  suspended boolean not null default false,
  nickname text not null check (char_length(nickname) between 2 and 30),
  preferences text[] not null default '{}',
  approved_at timestamptz,
  linkedin text unique,
  company text,
  title text
);

create table peermock.applications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references peermock.members(id) on delete cascade,
  linkedin text not null,
  company text not null,
  title text not null,
  status text not null default 'pending' check (status in ('pending', 'changes', 'approved')),
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references peermock.members(id),
  reviewed_at timestamptz,
  reason text
);
create unique index applications_pending_member on peermock.applications(member_id) where status = 'pending';
create unique index applications_pending_profile on peermock.applications(linkedin) where status = 'pending';

create table peermock.slots (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references peermock.members(id),
  kind text not null check (kind in ('Coding','System Design','Behavioral')),
  starts_at timestamptz not null,
  topic text not null default '',
  meeting_url text not null,
  withdrawn_at timestamptz
);
create index slots_start on peermock.slots(starts_at) where withdrawn_at is null;
create index slots_host on peermock.slots(host_id, starts_at);

create table peermock.bookings (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references peermock.slots(id),
  guest_id uuid not null references peermock.members(id),
  created_at timestamptz not null default now(),
  canceled_at timestamptz
);
create unique index bookings_active_slot on peermock.bookings(slot_id) where canceled_at is null;
create index bookings_guest on peermock.bookings(guest_id, slot_id);

create table peermock.feedback (
  booking_id uuid not null references peermock.bookings(id),
  author_id uuid not null references peermock.members(id),
  outcome text not null check (outcome in ('completed', 'no_show')),
  note text not null default '',
  primary key (booking_id, author_id)
);

create table peermock.reports (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references peermock.bookings(id),
  reporter_id uuid not null references peermock.members(id),
  subject_id uuid not null references peermock.members(id),
  reason text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (booking_id, reporter_id)
);

create table peermock.notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references peermock.members(id),
  ref_id uuid not null,
  kind text not null check (kind in ('approved','changes','confirmed','canceled','reminder')),
  due_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  done_at timestamptz,
  attempts int not null default 0,
  failed_at timestamptz,
  unique (member_id, ref_id, kind)
);
create index notifications_due on peermock.notifications(due_at) where done_at is null and failed_at is null;

-- Dedicated server-only role. Enable login and set its password during deployment.
create role peermock_app nologin noinherit;
grant usage on schema peermock, auth to peermock_app;
grant select, insert, update on all tables in schema peermock to peermock_app;
grant select (id, email) on auth.users to peermock_app;

alter table peermock.invite enable row level security;
create policy server_access on peermock.invite to peermock_app using (true) with check (true);

alter table peermock.members enable row level security;
create policy server_access on peermock.members to peermock_app using (true) with check (true);

alter table peermock.applications enable row level security;
create policy server_access on peermock.applications to peermock_app using (true) with check (true);

alter table peermock.slots enable row level security;
create policy server_access on peermock.slots to peermock_app using (true) with check (true);

alter table peermock.bookings enable row level security;
create policy server_access on peermock.bookings to peermock_app using (true) with check (true);

alter table peermock.feedback enable row level security;
create policy server_access on peermock.feedback to peermock_app using (true) with check (true);

alter table peermock.reports enable row level security;
create policy server_access on peermock.reports to peermock_app using (true) with check (true);

alter table peermock.notifications enable row level security;
create policy server_access on peermock.notifications to peermock_app using (true) with check (true);
