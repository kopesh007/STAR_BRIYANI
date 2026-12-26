import { one } from "./db";
export function health() {
  return one<{
    worker: boolean;
    incidents: number;
  }>(`select coalesce(heartbeat>now()-interval '60 seconds',false) worker,
 ((select count(*) from outbox where sent is null and retries>2)
 +(select count(*) from attempts where issue is not null or state='held' and expires<now()-interval '30 seconds')
 +(select count(*) from refunds where status in ('retrying','failed') or status<>'refunded' and created<now()-interval '15 minutes')
 +(select count(*) from events where processed is null and received<now()-interval '2 minutes')
 +(select count(*) from payments p join attempts a on a.id=p.attempt where installation.mode<>'demo' and p.captured>now()-interval '24 hours' and p.captured<now()-interval '5 minutes' and not exists(select 1 from events e where e.provider=a.provider))
 +(select count(*) from (select s.id from slots s join attempts a on a.slot=s.id join lines l on l.attempt=a.id left join bookings b on b.attempt=a.id where a.state in ('held','committed') and b.status is distinct from 'Cancelled' group by s.id having sum(l.qty)>s.portions or count(distinct a.id)>s.orders) conflicts))::int incidents from installation`);
}
