begin;

-- Hosted Supabase protects auth.users with RLS. Read only the address for a
-- pending notification while keeping the Auth schema out of the app role.
create function peermock.notification_email(notification_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text
  from peermock.notifications n
  join auth.users u on u.id = n.member_id
  where n.id = notification_id and n.done_at is null and n.failed_at is null;
$$;

revoke all on function peermock.notification_email(uuid) from public, anon, authenticated;
grant execute on function peermock.notification_email(uuid) to peermock_app;
revoke select (id, email) on auth.users from peermock_app;
revoke usage on schema auth from peermock_app;

commit;
