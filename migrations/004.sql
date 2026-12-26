-- Existing service days continue to share stock until the owner sets a quota.
alter table offerings add column online_limit integer check(online_limit between 0 and 100000);
create index if not exists attempts_service_state on attempts(day, state, slot);
