alter table installation add column heartbeat timestamptz;
alter table versions enable row level security;
create index attempts_slot on attempts(slot);
create index outbox_due on outbox(next_try) where sent is null;
create index events_due on events(provider) where processed is null;
create index sessions_expiry on sessions(expires);
create index refund_due on refunds(next_try) where status <> 'refunded';
create function star_invalidate() returns trigger language plpgsql as $$
begin
  perform pg_notify('star_menu','refresh');
  return null;
end;
$$;
do $$ declare t text; begin
  foreach t in array array['stores','service','dishes','offerings','slots','movements','bookings','payments','refunds'] loop
    execute format('create trigger star_changes after insert or update or delete on %I for each row execute function star_invalidate()',t);
  end loop;
end $$;
create trigger star_allocations after insert or update of state,outcome on attempts for each row execute function star_invalidate();
