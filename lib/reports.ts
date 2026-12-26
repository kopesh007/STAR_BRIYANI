import { day } from "./orders";
import { one, q, check, store } from "./db";
import { z } from "zod";
export async function reports(data: unknown) {
  const { start, end, search } = z
    .object({ start: day, end: day, search: z.string().max(100).default("") })
    .parse(data);
  check(start <= end, "Choose a valid range.");
  const { settings: c } = await store(),
    dates = [start, end],
    local = [...dates, c.zone];
  const money = await q(
    `with ledger as (
 select currency,amount gross,0 refund from payments where (captured at time zone $3)::date between $1 and $2
 union all select p.currency,0,p.amount from refunds r join payments p using(attempt) where status='refunded' and (resolved at time zone $3)::date between $1 and $2)
 select currency,sum(gross) captured,sum(refund) refunded,sum(gross-refund) net,round(avg(nullif(gross,0))) average from ledger group by currency`,
    local,
  );
  const dishes = await q(
    `with detail as (
 select l.*,a.person,a.currency,b.status,r.status as refund,rt.stars from lines l join attempts a on a.id=l.attempt join bookings b using(attempt) left join refunds r using(attempt) left join ratings rt using(attempt,dish) where l.day between $1 and $2),
 valid as (select * from detail where status<>'Cancelled' and refund is null)
 select d.name,v.currency,coalesce(sum(v.qty),0) portions,count(distinct v.attempt) orders,coalesce(sum(v.qty*v.price),0) sales,
 (select count(*) from detail where dish=d.id and status='Cancelled') cancelled,
 (select count(*) from detail where dish=d.id and refund='refunded') refunds,
 (select count(distinct person) from favorites where dish=d.id and (created at time zone $3)::date between $1 and $2) saves,
 (select count(*) from (select person from valid where dish=d.id group by person having count(*)>1) buyers) repeat,
 (select coalesce(round(avg(stars),1)::text,'No ratings yet') from detail where dish=d.id) rating,
 (select count(stars) from detail where dish=d.id) ratings
 from dishes d left join valid v on d.id=v.dish group by d.id,v.currency order by portions desc`,
    local,
  );
  const inventory = await q(
    `with periods as (select *,lead(at) over(partition by day,dish order by id) until from availability where day between $1 and $2)
 select d.name,coalesce(-sum(qty) filter(where kind='walk'),0) counter,coalesce(sum(qty) filter(where kind='batch'),0) batches,coalesce(-sum(qty) filter(where kind='waste'),0) waste,
 (select count(*) from rejected where dish=d.id and day between $1 and $2) requests_short,
 (select count(*) from periods where dish=d.id and state='depleted') sellouts,
 (select coalesce(round(sum(greatest(0,extract(epoch from (least(coalesce(until,now()),(day+1)::timestamp at time zone $3)-greatest(at,day::timestamp at time zone $3))))/60)),0) from periods where dish=d.id and state='depleted') minutes_out
 from dishes d left join movements m on m.dish=d.id and m.day between $1 and $2 group by d.id order by d.id`,
    local,
  );
  const windows = await q(
    `select a.day,to_char(s.start_at at time zone $3,'HH24:MI') as pickup,count(*) orders,sum(x.n) portions,count(*) filter(where status='Missed') missed,
 round(100.0*count(*) filter(where status='Collected')/count(*),1) completion_pct,
 round(100.0*count(*) filter(where b.ready>s.start_at)/nullif(count(b.ready),0),1) late_ready_pct
 from bookings b join attempts a on a.id=b.attempt join slots s on s.id=a.slot join (select attempt,sum(qty) n from lines group by attempt)x on x.attempt=a.id where a.day between $1 and $2 and b.status<>'Cancelled' group by a.day,s.start_at order by portions desc`,
    local,
  );
  const orders = await q(
    `select a.day,'SB-'||upper(left(a.id::text,8)) booking,a.person customer,string_agg(l.qty||' × '||l.name,', ') items,p.currency,p.amount paid,r.status refund,b.status pickup from attempts a join lines l on a.id=l.attempt join payments p using(attempt) left join bookings b using(attempt) left join refunds r using(attempt)
 where a.day between $1 and $2 and ($3='' or a.id::text like lower(replace(upper($3),'SB-',''))||'%' or a.person::text=$3) group by a.id,p.attempt,r.status,b.status order by a.day desc`,
    [...dates, search],
  );
  const reconciliation = await one(
    `select count(*) captures,count(b.attempt) bookings,count(r.attempt) refund_requests,count(*) filter(where b.attempt is null and r.attempt is null) unassigned,count(*) filter(where a.total<>p.amount or a.total<>x.sales+(a.snapshot->>'charge')::int+case when (a.snapshot->>'inclusive')::boolean then 0 else (a.snapshot->>'tax')::int end) mismatches,coalesce(sum(x.n) filter(where a.state='committed'),0) consumed from attempts a join payments p on p.attempt=a.id left join bookings b using(attempt) left join refunds r using(attempt) join (select attempt,sum(qty) n,sum(qty*price) sales from lines group by attempt)x on x.attempt=a.id where a.day between $1 and $2`,
    dates,
  );
  const events = await q(
    `select a.day,d.name,a.state,to_char(a.at at time zone $3,'DD Mon HH24:MI') changed from availability a join dishes d on d.id=a.dish where day between $1 and $2 order by a.at desc`,
    local,
  );
  return {
    money,
    dishes,
    inventory,
    windows,
    orders,
    reconciliation: [reconciliation],
    events,
  };
}
