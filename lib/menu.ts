import { TZDate } from "@date-fns/tz";
import { format, addDays } from "date-fns";
import { q, one, mode, demo, store, check } from "./db";
import type { Menu, Food, Slot, Settings } from "./types";
export function dayAt(c: Settings, delta = 0, now = Date.now()) {
  return format(addDays(new TZDate(now, c.zone), delta), "yyyy-MM-dd");
}
export function instant(day: string, clock: string, c: Settings) {
  const date = day.split("-").map(Number),
    [h, m] = clock.split(":").map(Number);
  return new TZDate(date[0], date[1] - 1, date[2], h, m, 0, c.zone).getTime();
}
export function schedule(day: string, c: Settings) {
  const list: { start: string; end: string }[] = [];
  if (c.closures.split(/[ ,\n]+/).includes(day)) return list;
  const start = instant(day, c.open, c),
    end = instant(day, c.close, c),
    step = c.interval * 60000;
  for (let t = start; t + step <= end; t += step)
    list.push({
      start: new Date(t).toISOString(),
      end: new Date(t + step).toISOString(),
    });
  return list;
}
export async function makeSlots(day: string, c: Settings) {
  const slots = schedule(day, c);
  await q(
    `insert into slots(day,start_at,end_at,orders,portions) select $1,x.s,x.e,$2,$3 from unnest($4::timestamptz[],$5::timestamptz[]) x(s,e)
 on conflict(day,start_at) do update set end_at=excluded.end_at,orders=excluded.orders,portions=excluded.portions`,
    [
      day,
      c.orders,
      c.portions,
      slots.map((x) => x.start),
      slots.map((x) => x.end),
    ],
  );
  await q(
    "delete from slots where day=$1 and start_at<>all($2::timestamptz[]) and id not in(select slot from attempts)",
    [day, slots.map((x) => x.start)],
  );
  await q(
    "update slots set orders=0,portions=0 where day=$1 and start_at<>all($2::timestamptz[])",
    [day, slots.map((x) => x.start)],
  );
}
export async function draft(day: string, copy = false) {
  await q("insert into service(day) values($1) on conflict do nothing", [day]);
  await q(
    `insert into offerings(day,dish,cooking,special) select $1,d.id,coalesce(o.cooking,true),coalesce(o.special,false) from dishes d left join offerings o on o.day=(select max(day) from service where day<$1) and o.dish=d.id and $2 on conflict do nothing`,
    [day, copy],
  );
}
export async function readMenu(date?: string, admin = false): Promise<Menu> {
  const { settings: c, paused } = await store(),
    now = Date.now(),
    today = dayAt(c, 0, now),
    day = date || today;
  const days = (
    await q<{ day: string }>(
      "select day from service where day>=$1 and published order by day",
      [today],
    )
  ).map((d) => d.day);
  const published = days.includes(day);
  const closed = c.closures.split(/[ ,\n]+/).includes(day);
  const open =
    !closed &&
    day === today &&
    instant(day, c.open, c) <= now &&
    now < instant(day, c.close, c);
  const configured =
    demo ||
    Boolean(
      c.enabled &&
      (
        await one(
          "select heartbeat>now()-interval '60 seconds' ok from installation",
        )
      ).ok &&
      c.address &&
      c.map &&
      c.instructions &&
      c.contact &&
      c.cancel &&
      c.missed &&
      process.env.STRIPE_SECRET_KEY?.startsWith(
        mode === "live" ? "sk_live_" : "sk_test_",
      ) &&
      process.env.STRIPE_WEBHOOK_SECRET &&
      process.env.STRIPE_ACCOUNT &&
      process.env.APP_URL &&
      process.env.SUPABASE_URL &&
      process.env.SUPABASE_KEY &&
      process.env.MAIL_FROM &&
      process.env.RESEND_API_KEY &&
      process.env.STAFF_EMAIL &&
      (mode !== "live" || process.env.LIVE_APPROVED === "yes"),
    );
  const blocked = !configured
    ? "Online booking is disabled"
    : paused
      ? "Bookings paused"
      : closed
        ? "Closed for pickup"
        : !published
          ? "Menu not published"
          : "";
  const base = {
    settings: c,
    paused,
    mode,
    now,
    day,
    today,
    days,
    open,
    published,
    blocked,
  };
  if (!published && !admin) return { ...base, foods: [], slots: [] };
  const slots = await q<Slot>(
    `select s.id,start_at as start,end_at as end,orders-count(distinct a.id)::int orders,portions-coalesce(sum(l.qty),0)::int portions
 from slots s left join attempts a on a.slot=s.id and (a.state='held' or (a.state='committed' and not exists (select 1 from bookings b where b.attempt=a.id and b.status='Cancelled'))) left join lines l on l.attempt=a.id where s.day=$1 and s.orders>0 group by s.id order by start_at`,
    [day],
  );
  const foods = await q<Food>(
    `select d.*,o.online_limit,coalesce(o.opening,0) opening,coalesce(o.cooking,true) cooking,coalesce(o.special,false) special,coalesce(o.paused,false) paused,
 coalesce(sum(qty) filter(where kind='batch'),0)::int batch, -coalesce(sum(qty) filter(where kind='walk'),0)::int walk, -coalesce(sum(qty) filter(where kind='waste'),0)::int waste, coalesce(sum(qty) filter(where kind='correction'),0)::int correction
 from dishes d left join offerings o on o.dish=d.id and o.day=$1 left join movements m on m.day=o.day and m.dish=o.dish group by d.id,o.day,o.dish order by sort,d.id`,
    [day],
  );
  const changes = await q<{
    dish: number;
    at: string;
    qty: number;
    state: string;
    due: boolean;
  }>(
    `
 select dish,ready at,qty,'batch' state,false due from movements where day=$1 and kind='batch'
 union all select l.dish,s.start_at,-l.qty,a.state,coalesce(b.status in ('Confirmed','Preparing','Ready for pickup'),false)
 from attempts a join lines l on a.id=l.attempt join slots s on s.id=a.slot left join bookings b on b.attempt=a.id where a.day=$1 and a.state in ('held','committed') order by 2`,
    [day],
  );
  for (const f of foods) {
    f.held = f.paid = f.due = 0;
    const events = new Map<number, number>();
    for (const e of changes.filter((e) => e.dish === f.id)) {
      const at = Date.parse(e.at);
      events.set(at, (events.get(at) || 0) + e.qty);
      if (e.state === "held") f.held -= e.qty;
      if (e.state === "committed") f.paid -= e.qty;
      if (e.due) f.due -= e.qty;
    }
    let free = f.opening + f.correction - f.walk - f.waste;
    const balances = Array.from(events, ([at, qty]) => ({
      at,
      left: (free += qty),
    }));
    f.physical = free;
    f.left =
      f.online_limit === null
        ? free
        : Math.min(free, f.online_limit - f.held - f.paid);
    // A new allocation must fit at its requested time and every later commitment.
    function capacity(at: number) {
      let slack = free;
      for (let i = balances.length - 1; i >= 0; i--) {
        if (balances[i].at <= at) break;
        slack = Math.min(
          slack,
          i
            ? balances[i - 1].left
            : f.opening + f.correction - f.walk - f.waste,
        );
      }
      return slack;
    }
    f.available = capacity(now);
    f.waiting = free - f.available;
    f.possible = {};
    f.message =
      !f.active || !f.cooking
        ? "Not cooking today"
        : f.paused
          ? "Taking a break"
          : f.price <= 0
            ? "Price pending"
            : !f.left
              ? f.physical > 0
                ? "Sold out online"
                : "Sold out today"
              : blocked;
    const earliest =
      now + 60000 * (Math.max(c.lead, f.prep) + c.hold + c.cutoff);
    for (const s of slots)
      if (Date.parse(s.start) >= earliest && s.orders > 0 && s.portions > 0)
        f.possible[s.id] = Math.min(
          f.left,
          capacity(Date.parse(s.start)),
          s.portions,
          c.max,
        );
    f.next = slots.find((s) => f.possible[s.id] > 0)?.start || "";
    if (!f.next && !f.message) f.message = "No pickup times left";
    if (!admin) {
      f.online_limit = null;
      f.physical = 0;
      f.opening =
        f.walk =
        f.waste =
        f.paid =
        f.held =
        f.correction =
        f.batch =
        f.due =
        f.available =
        f.waiting =
          0;
    }
  }
  return {
    ...base,
    foods: foods.filter((f) => admin || (f.active && f.cooking)),
    slots: admin
      ? slots
      : slots.filter(
          (s) =>
            Date.parse(s.start) >= now + 60000 * (c.lead + c.hold + c.cutoff),
        ),
  };
}
export async function track(day: string) {
  const m = await readMenu(day, true);
  for (const f of m.foods) {
    check(
      f.left >= 0 && f.available >= 0,
      "This would consume reserved portions.",
    );
    const state =
      !m.published || !f.cooking || !f.active
        ? "unpublished"
        : m.paused || f.paused
          ? "paused"
          : f.left > 0
            ? "available"
            : f.held
              ? "held"
              : "depleted";
    await one(
      `insert into availability(day,dish,state) select $1,$2,$3 where (select state from availability where day=$1 and dish=$2 order by id desc limit 1) is distinct from $3`,
      [day, f.id, state],
    );
  }
}
