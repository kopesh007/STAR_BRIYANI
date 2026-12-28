import { hosting } from "./hosting";
import { TZDate } from "@date-fns/tz";
import { format, addDays } from "date-fns";
import {
  invalidate,
  collection,
  opts,
  find,
  put,
  many,
  healthy,
  revision,
  one,
  mode,
  accounts,
  demo,
  store,
  check,
} from "./db";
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
export function windows(day: string, c: Settings) {
  return schedule(day, c).map((s) => ({
    ...s,
    id: crypto.randomUUID(),
    orders: c.orders,
    portions: c.portions,
  }));
}
export async function makeSlots(day: string, c: Settings) {
  await put("service", { day }, { $set: { slots: windows(day, c) } });
}
export async function draft(day: string, copy = false) {
  const prior = copy
    ? await one("service", { day: { $lt: day } }, { day: -1 })
    : null;
  const dishes = await find("dishes", {}, { id: 1 });
  const offerings = dishes.map(({ id: dish }) => {
    const old = prior?.offerings.find((o: { dish: number }) => o.dish === dish);
    return {
      dish,
      opening: 0,
      online_limit: null,
      pickupFrom: old?.pickupFrom,
      pickupTo: old?.pickupTo,
      cooking: old?.cooking ?? !prior,
      special: old?.special ?? false,
      paused: false,
    };
  });
  await put(
    "service",
    { day },
    { $setOnInsert: { day, published: false, slots: [], offerings } },
    true,
  );
}
export async function readMenu(date?: string, admin = false): Promise<Menu> {
  const { settings: c, paused } = await store(),
    now = Date.now(),
    today = dayAt(c, 0, now),
    day = date || today;
  const days = (await collection("service").distinct(
    "day",
    { day: { $gte: today }, published: true },
    opts(),
  )) as string[];
  days.sort();
  const published = days.includes(day);
  const closed = c.closures.split(/[ ,\n]+/).includes(day);
  const open =
    !closed &&
    day === today &&
    instant(day, c.open, c) <= now &&
    now < instant(day, c.close, c);
  const configured =
    accounts ||
    demo ||
    hosting.preview ||
    Boolean(
      c.enabled &&
      healthy() &&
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
  const service = await one("service", { day });
  const slots: Slot[] = service?.slots || [];
  const dishes = await find<Food>("dishes", {}, { sort: 1, id: 1 });
  const foods = dishes.map((d) => {
    const o = service?.offerings.find((x: { dish: number }) => x.dish === d.id);
    return {
      ...d,
      pickupFrom: o?.pickupFrom || c.open,
      pickupTo: o?.pickupTo || c.close,
      opening: o?.opening ?? 0,
      online_limit: o?.online_limit ?? null,
      cooking: o?.cooking ?? !service,
      special: o?.special ?? false,
      paused: o?.paused ?? false,
      batch: 0,
      walk: 0,
      waste: 0,
      correction: 0,
    };
  });
  const changes: {
    dish: number;
    at: string;
    qty: number;
    state: string;
    due: boolean;
  }[] = [];
  for (const m of await find("movements", { day })) {
    const f = foods.find((x) => x.id === m.dish)!;
    if (m.kind === "batch") {
      f.batch += m.qty;
      changes.push({
        dish: m.dish,
        at: m.ready,
        qty: m.qty,
        state: "batch",
        due: false,
      });
    } else if (m.kind === "walk") f.walk -= m.qty;
    else if (m.kind === "waste") f.waste -= m.qty;
    else f.correction += m.qty;
  }
  const allocated = collection("attempts").aggregate(
    [
      { $match: { day, state: { $in: ["held", "committed"] } } },
      {
        $lookup: {
          from: "bookings",
          localField: "id",
          foreignField: "attempt",
          as: "booking",
        },
      },
      {
        $project: {
          slot: 1,
          start: 1,
          state: 1,
          lines: 1,
          status: { $first: "$booking.status" },
        },
      },
    ],
    opts(),
  );
  const byId = new Map(slots.map((s) => [s.id, s]));
  for await (const a of allocated) {
    const slot = byId.get(a.slot);
    if (slot && a.status !== "Cancelled") {
      slot.orders--;
      for (const l of a.lines) slot.portions -= l.qty;
    }
    for (const l of a.lines)
      changes.push({
        dish: l.dish,
        at: a.start,
        qty: -l.qty,
        state: a.state,
        due: ["Confirmed", "Preparing", "Ready for pickup"].includes(a.status),
      });
  }
  changes.sort((a, b) => a.at.localeCompare(b.at));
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
      now +
      60000 * (Math.max(c.lead, f.prep) + (accounts ? 0 : c.hold) + c.cutoff);
    const from = instant(day, f.pickupFrom, c),
      until = instant(day, f.pickupTo, c);
    for (const s of slots)
      if (
        Date.parse(s.start) >= Math.max(earliest, from) &&
        Date.parse(s.end) <= until &&
        s.orders > 0 &&
        s.portions > 0
      )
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
    ...(admin && accounts ? { planRevision: service?.planRevision ?? 0 } : {}),
    foods: foods.filter((f) => admin || (f.active && f.cooking)),
    slots: admin
      ? slots
      : slots.filter(
          (s) =>
            Date.parse(s.start) >=
            now + 60000 * (c.lead + (accounts ? 0 : c.hold) + c.cutoff),
        ),
  };
}
export async function track(day: string) {
  const m = await readMenu(day, true);
  const states = new Map<number, string>();
  for (const r of await find("availability", { day }, { revision: 1, at: 1 }))
    states.set(r.dish, r.state);
  const updates = [];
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
    if (states.get(f.id) !== state)
      updates.push({
        day,
        dish: f.id,
        state,
        at: new Date().toISOString(),
        revision: revision(),
      });
  }
  await many("availability", updates);
  await invalidate();
}
