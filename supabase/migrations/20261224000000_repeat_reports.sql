begin;

-- Give up instead of blocking the app if the table stays busy.
set local lock_timeout = '5s';

-- A member can send further reports about a session, but not the same text twice.
alter table peermock.reports
  drop constraint reports_booking_id_reporter_id_key,
  add constraint reports_booking_id_reporter_id_reason_key unique (booking_id, reporter_id, reason);

commit;
