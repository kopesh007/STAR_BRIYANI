-- Each job cycle sweeps stale rate limits and expired reservations in one
-- transaction. A rolled-back cycle must not advance the worker heartbeat.
create function mark_sweep() returns trigger language plpgsql as $$
begin
  update installation set heartbeat=clock_timestamp();
  return null;
end;
$$;
create trigger expiry_sweep after delete on limits for each statement execute function mark_sweep();
