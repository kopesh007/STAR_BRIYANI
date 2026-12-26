import { plan } from "./planning";
import { health } from "./health";
import { z } from "zod";
import {
  q,
  one,
  tx,
  check,
  audit,
  permit,
  leads,
  staff,
  store,
  Problem,
} from "./db";
import { readMenu, instant, makeSlots, dayAt, track } from "./menu";
import { day, id, item, tickets, reason } from "./orders";
import type { Person, Staff } from "./types";
const count = z.int().min(0).max(100000),
  positive = z.int().min(1).max(1000),
  clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settings = z.object({
  address: z.string().max(300),
  map: z.union([z.literal(""), z.url({ protocol: /^https$/ })]),
  contact: z.string().max(120),
  instructions: z.string().max(500),
  zone: z.string().max(70),
  locale: z.string().max(20),
  currency: z.enum([
    "INR",
    "USD",
    "EUR",
    "GBP",
    "SGD",
    "AED",
    "JPY",
    "CAD",
    "AUD",
  ]),
  open: clock,
  close: z.union([clock, z.literal("24:00")]),
  closures: z.string().max(2000),
  interval: positive.min(5),
  lead: positive,
  hold: positive.max(25),
  cutoff: count,
  max: positive.max(200),
  orders: positive,
  portions: positive,
  low: count,
  tax: count.max(10000),
  inclusive: z.boolean(),
  charge: count,
  cancel: z.string().max(1000),
  missed: z.string().max(1000),
  cancelBefore: z.int().min(-1).max(9999),
  enabled: z.boolean(),
  retention: positive.max(365),
});
const dish = z.object({
  id: item,
  name: z.string().trim().min(1).max(80),
  price: z.int().min(1).max(9999999),
  category: positive.max(3),
  sort: positive,
  active: z.boolean(),
  prep: count.max(360),
  photo: z.string().regex(/^\/(food\/[1-6]\.webp|api\/photo\/[a-f0-9-]{36})$/),
  alt: z.string().min(1).max(150),
  description: z.string().max(600),
  ingredients: z.string().max(600),
  dietary: z.string().max(600),
  allergens: z.string().max(600),
  crop: count.max(100),
});
const movement = z.object({
  day,
  dish: item,
  kind: z.enum(["walk", "waste", "correction", "batch"]),
  qty: z.int().min(-9999).max(9999),
  reason: z.string().max(300),
  ready: clock.optional(),
  external: id,
});
export async function move(p: Person, data: unknown) {
  const b = movement.parse(data);
  permit(p, ...leads, ...(b.kind === "walk" ? ["counter"] : []));
  check(
    b.qty !== 0 && (b.kind === "correction" || b.qty > 0),
    "Enter a positive portion count.",
  );
  if (b.kind === "correction") reason.parse(b.reason);
  return tx(async () => {
    const prev = await one("select * from movements where external=$1", [
      b.external,
    ]);
    if (prev) {
      check(
        prev.day === b.day &&
          prev.dish === b.dish &&
          prev.kind === b.kind &&
          prev.qty === (["walk", "waste"].includes(b.kind) ? -b.qty : b.qty),
        "Movement ID already used.",
      );
      return;
    }
    const m = await readMenu(b.day, true),
      f = m.foods.find((x) => x.id === b.dish)!;
    check(
      m.published && (b.kind !== "walk" || b.day === m.today),
      "Publish the service day first. Counter sales use today only.",
    );
    const qty = ["waste", "walk"].includes(b.kind) ? -b.qty : b.qty;
    if (qty < 0 && f.available + qty < 0)
      throw new Problem(
        "Only " +
          f.available +
          " free now. Protected portions include " +
          f.paid +
          " paid and " +
          f.held +
          " held.",
        409,
        [b.day, b.dish, -qty],
      );
    const at =
      b.kind === "batch" && b.ready
        ? instant(b.day, b.ready, m.settings)
        : Date.now();
    check(
      at < instant(b.day, m.settings.close, m.settings) || b.kind !== "batch",
      "Batch must be ready before closing.",
    );
    await q(
      "insert into movements(day,dish,kind,qty,reason,ready,external,actor) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [b.day, b.dish, b.kind, qty, b.reason, new Date(at), b.external, p.id],
    );
    await audit(p, "movement", b);
    await track(b.day);
  });
}
export async function manage(p: Person, action: string, raw: unknown) {
  permit(p, ...leads);
  return tx(async () => {
    const { settings: c } = await store();
    if (action === "pause") {
      const paused = z.boolean().parse(raw);
      await q("update stores set paused=$1", [paused]);
      await audit(p, action, paused);
      for (const r of await q<{ day: string }>(
        "select day from service where day>=$1 and published",
        [dayAt(c)],
      ))
        await track(r.day);
    } else if (action === "daily") {
      return plan(p, c, raw);
    } else if (action === "catalog") {
      const d = dish.parse(raw);
      const { id, ...values } = d;
      await q(
        "update dishes set " +
          Object.keys(values)
            .map((k, i) => k + "=$" + (i + 2))
            .join(",") +
          " where id=$1",
        [id, ...Object.values(values)],
      );
      await audit(p, action, d);
      for (const r of await q<{ day: string }>(
        "select day from service where day>=$1 and published",
        [dayAt(c)],
      ))
        await track(r.day);
    } else if (action === "settings") {
      permit(p, "owner");
      const s = settings.parse(raw);
      check(
        s.open < s.close &&
          s.closures
            .split(/[ ,\n]+/)
            .filter(Boolean)
            .every((x) => day.safeParse(x).success),
        "Check your hours and closure dates.",
      );
      try {
        new Intl.DateTimeFormat(s.locale, { timeZone: s.zone });
      } catch {
        throw new Problem("Check time zone and locale.");
      }
      const scheduleChanged = (
        [
          "zone",
          "open",
          "close",
          "closures",
          "interval",
          "orders",
          "portions",
          "currency",
          "address",
        ] as const
      ).some((k) => s[k] !== c[k]);
      if (scheduleChanged) {
        const booked = await q<{ id: string; day: string }>(
          `select a.id,a.day from attempts a left join bookings b on b.attempt=a.id where a.state='held' or b.status in ('Confirmed','Preparing','Ready for pickup')`,
        );
        check(
          !booked.length,
          "Pause bookings and resolve affected orders first. " +
            booked.map((b) => b.day + " SB-" + b.id.slice(0, 8)).join(", "),
        );
        for (const r of await q<{ day: string }>(
          "select day from service where published and day>=$1",
          [dayAt(c)],
        ))
          await makeSlots(r.day, s);
      }
      await q("update stores set settings=$1", [s]);
      await audit(p, action, s);
    } else if (action === "role") {
      permit(p, "owner");
      const b = z
        .object({
          email: z.email(),
          role: z.enum(["manager", "kitchen", "counter", "customer"]),
        })
        .parse(raw);
      check(
        await one(
          "update profiles set role=$2 where email=$1 and role<>'owner' returning id",
          [b.email, b.role],
        ),
        "Use an existing non-owner account.",
      );
      await q(
        "delete from sessions where person in (select id from profiles where email=$1)",
        [b.email],
      );
      await audit(p, action, b);
    } else throw new Problem("Unknown action.", 400);
  });
}
export async function workspace(p: Person, date?: string): Promise<Staff> {
  permit(p, ...staff);
  return tx(async () => {
    const menu = await readMenu(date, true),
      lead = leads.includes(p.role);
    const status = lead ? await health() : null;
    const rows = await tickets(
      "a.day=$1 and " +
        (lead
          ? "(a.state='held' or a.outcome in ('checking','paid'))"
          : "b.status in ('Confirmed','Preparing','Ready for pickup')"),
      [menu.day],
      lead ? "lead" : "staff",
    );
    return {
      menu,
      tickets: rows,
      people:
        p.role === "owner"
          ? await q<Person>(
              "select email,role from profiles where role<>'customer'",
            )
          : [],
      moves: lead
        ? await q<Staff["moves"][number]>(
            "select dish,kind,qty,reason,ready from movements where day=$1 order by created desc",
            [menu.day],
          )
        : [],
      alerts: status ? status.incidents + Number(!status.worker) : 0,
      published: (
        await q<{ day: string }>("select day from service where day>=$1", [
          menu.today,
        ])
      ).map((d) => d.day),
    };
  }, false);
}
