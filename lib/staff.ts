import { plan } from "./planning";
import { health } from "./health";
import { z } from "zod";
import {
  invalidate,
  put,
  find,
  insert,
  revision,
  many,
  now,
  remove,
  collection,
  opts,
  one,
  tx,
  accounts,
  check,
  audit,
  permit,
  leads,
  staff,
  store,
  Problem,
} from "./db";
import { readMenu, instant, windows, schedule, dayAt, track } from "./menu";
import { day, id, item, tickets, reason } from "./orders";
import { groups, type Person, type Staff } from "./types";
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
  category: positive.max(groups.length - 1),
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
    const prev = await one("movements", { external: b.external });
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
      f = m.foods.find((x) => x.id === b.dish);
    check(f, "Choose a dish from the catalog.");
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
    await insert("movements", {
      ...b,
      id: crypto.randomUUID(),
      qty,
      ready: new Date(at).toISOString(),
      created: now(),
      actor: p.id,
    });
    await audit(p, "movement", b);
    await track(b.day);
  });
}
async function refreshDays(today: string) {
  const services = await find("service", {
    day: { $gte: today },
    published: true,
  });
  const dishes = await find("dishes"),
    { paused } = await store();
  const prior = await collection("availability")
    .aggregate(
      [
        { $match: { day: { $gte: today } } },
        { $sort: { revision: 1, at: 1 } },
        {
          $group: {
            _id: { day: "$day", dish: "$dish" },
            state: { $last: "$state" },
          },
        },
      ],
      opts(),
    )
    .toArray();
  const last = new Map(
    prior.map((x) => [x._id.day + "/" + x._id.dish, x.state]),
  );
  const busy = new Set(
    await collection("attempts").distinct(
      "day",
      { day: { $gte: today } },
      opts(),
    ),
  );
  for (const day of await collection("movements").distinct(
    "day",
    { day: { $gte: today } },
    opts(),
  ))
    busy.add(day);
  const changes = [];
  for (const { day, offerings } of services) {
    if (busy.has(day)) {
      await track(day);
      continue;
    }
    for (const o of offerings) {
      const state =
        !o.cooking || !dishes.find((d) => d.id === o.dish)?.active
          ? "unpublished"
          : paused || o.paused
            ? "paused"
            : o.opening && o.online_limit !== 0
              ? "available"
              : "depleted";
      if (last.get(day + "/" + o.dish) !== state)
        changes.push({
          day,
          dish: o.dish,
          state,
          at: now(),
          revision: revision(),
        });
    }
  }
  await many("availability", changes);
}
export async function manage(p: Person, action: string, raw: unknown) {
  permit(p, ...leads);
  return tx(async () => {
    await invalidate();
    const { settings: c } = await store();
    if (action === "pause") {
      const paused = z.boolean().parse(raw);
      await put("stores", { id: 1 }, { $set: { paused } });
      await audit(p, action, paused);
      await refreshDays(dayAt(c));
    } else if (action === "daily") {
      return plan(p, c, raw);
    } else if (action === "createDish") {
      const { requestId, ...details } = dish
        .omit({ id: true })
        .extend({ requestId: id })
        .parse(raw);
      const previous = await one("audit", {
        actor: p.id,
        action,
        "detail.requestId": requestId,
      });
      if (previous) {
        check(
          JSON.stringify(previous.detail.details) === JSON.stringify(details),
          "This dish was already saved. Reopen Catalog to edit it.",
        );
        return { id: previous.detail.id };
      }
      check(
        details.photo.startsWith("/api/photo/") &&
          (await collection("uploads").findOne(
            { id: details.photo.split("/").pop() },
            { ...opts(), projection: { _id: 1 } },
          )),
        "Choose a photo for the new dish.",
      );
      // All catalog writes share the transaction lock in tx().
      const last = await one("dishes", {}, { id: -1 });
      const newId = item.parse((last?.id ?? 0) + 1);
      await insert("dishes", { id: newId, ...details });
      await audit(p, action, { requestId, id: newId, details });
      return { id: newId };
    } else if (action === "catalog") {
      const d = dish.parse(raw);
      const { id, ...values } = d;
      if (d.photo.startsWith("/api/photo/"))
        check(
          await one("uploads", { id: d.photo.split("/").pop() }),
          "Upload the photo first.",
        );
      const edited = await put("dishes", { id }, { $set: values });
      check(edited.matchedCount, "Dish not found. Refresh the catalog.", 404);
      await audit(p, action, d);
      await refreshDays(dayAt(c));
    } else if (action === "settings") {
      permit(p, "owner");
      const s = settings.parse(raw);
      try {
        new Intl.DateTimeFormat(s.locale, { timeZone: s.zone });
      } catch {
        throw new Problem("Check time zone and locale.");
      }
      check(
        s.open < s.close &&
          schedule(dayAt(s), { ...s, closures: "" }).length > 0 &&
          s.closures
            .split(/[ ,\n]+/)
            .filter(Boolean)
            .every((x) => day.safeParse(x).success),
        "Check your closure dates and allow at least one full pickup slot inside store hours.",
      );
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
        check(
          !(await one("attempts", { state: "held" })) &&
            !(await one("bookings", {
              status: { $in: ["Confirmed", "Preparing", "Ready for pickup"] },
            })),
          "Pause bookings and resolve affected orders first.",
        );
        const days = await collection("service").distinct(
          "day",
          { published: true, day: { $gte: dayAt(c) } },
          opts(),
        );
        if (days.length)
          await collection("service").bulkWrite(
            days.map((day) => ({
              updateOne: {
                filter: { day },
                update: {
                  $set: { slots: windows(day, s), planRevision: revision() },
                },
              },
            })),
            opts(),
          );
      }
      await put("stores", { id: 1 }, { $set: { settings: s } });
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
        await one("profiles", { email: b.email, role: { $ne: "owner" } }),
        "Use an existing non-owner account.",
      );
      const user = await one("profiles", { email: b.email });
      if (accounts && b.role !== "customer")
        check(
          await one("credentials", {
            person: user!.id,
            google: { $type: "string" },
          }),
          "Staff promotion requires a verified Google identity.",
        );
      await put("profiles", { email: b.email }, { $set: { role: b.role } });
      await remove("sessions", { person: user!.id });
    } else throw new Problem("Unknown action.", 400);
  });
}
export async function workspace(p: Person, date?: string): Promise<Staff> {
  permit(p, ...staff);
  return tx(async () => {
    const menu = await readMenu(date, true),
      lead = leads.includes(p.role);
    const status = lead && !accounts ? await health() : null;
    const rows = await tickets({ day: menu.day }, lead ? "lead" : "staff");
    const upcoming = accounts
      ? await collection("bookings")
          .aggregate<{ day: string; count: number; latest: string }>(
            [
              {
                $match: {
                  status: {
                    $in: ["Confirmed", "Preparing", "Ready for pickup"],
                  },
                },
              },
              {
                $lookup: {
                  from: "attempts",
                  localField: "attempt",
                  foreignField: "id",
                  as: "order",
                },
              },
              { $unwind: "$order" },
              {
                $group: {
                  _id: "$order.day",
                  count: { $sum: 1 },
                  latest: { $max: "$created" },
                },
              },
              { $project: { _id: 0, day: "$_id", count: 1, latest: 1 } },
              { $sort: { day: 1 } },
            ],
            opts(),
          )
          .toArray()
      : undefined;
    return {
      menu,
      tickets: rows,
      upcoming,
      people:
        p.role === "owner"
          ? await collection("profiles")
              .find(
                { role: { $ne: "customer" } },
                { ...opts(), projection: { _id: 0, email: 1, role: 1 } },
              )
              .project<Person>({ _id: 0, email: 1, role: 1 })
              .toArray()
          : [],
      moves: lead
        ? await collection("movements")
            .find(
              { day: menu.day },
              {
                ...opts(),
                projection: {
                  _id: 0,
                  dish: 1,
                  kind: 1,
                  qty: 1,
                  reason: 1,
                  ready: 1,
                },
                sort: { created: -1 },
              },
            )
            .project<Staff["moves"][number]>({
              _id: 0,
              dish: 1,
              kind: 1,
              qty: 1,
              reason: 1,
              ready: 1,
            })
            .toArray()
        : [],
      alerts: status ? status.incidents + Number(!status.worker) : 0,
      published: (
        await collection("service").distinct(
          "day",
          { day: { $gte: menu.today } },
          opts(),
        )
      ).sort() as string[],
    };
  }, false);
}
