import { day } from "./orders";
import { accounts, collection, find, opts, check, store } from "./db";
import { reference, type Line } from "./types";
import type { DishSales } from "./sales";
import { dayAt, instant } from "./menu";
import { z } from "zod";
import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import type { Document } from "mongodb";
function group<T>(rows: T[], key: (r: T) => string) {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  return groups;
}
// Return a bounded summary even when the month contains thousands of tickets.
export async function sales(data: unknown): Promise<DishSales[]> {
  const { start, end } = z.object({ start: day, end: day }).parse(data);
  check(start <= end, "Choose a valid range.");
  const { settings } = await store();
  const today = dayAt(settings);
  const activeIds = await collection("dishes").distinct(
    "id",
    { active: true },
    opts(),
  );
  const offered = await collection("service")
    .aggregate<{ _id: number }>(
      [
        {
          $match: {
            published: true,
            day: {
              $gte: start,
              $lte: end < today ? end : today,
              $nin: settings.closures.split(/[ ,\n]+/),
            },
          },
        },
        { $unwind: "$offerings" },
        {
          $match: {
            "offerings.cooking": true,
            "offerings.dish": { $in: activeIds },
            "offerings.paused": { $ne: true },
            $expr: {
              $gt: [
                { $ifNull: ["$offerings.online_limit", "$offerings.opening"] },
                0,
              ],
            },
          },
        },
        { $group: { _id: "$offerings.dish" } },
      ],
      opts(),
    )
    .toArray();
  const amounts = await collection("attempts")
    .aggregate<{ _id: { dish: number; status: string }; qty: number }>(
      [
        { $match: { day: { $gte: start, $lte: end }, outcome: "unpaid" } },
        { $project: { id: 1, lines: 1 } },
        {
          $lookup: {
            from: "bookings",
            localField: "id",
            foreignField: "attempt",
            as: "ticket",
          },
        },
        { $unwind: "$ticket" },
        { $unwind: "$lines" },
        {
          $group: {
            _id: { dish: "$lines.dish", status: "$ticket.status" },
            qty: { $sum: "$lines.qty" },
          },
        },
      ],
      opts(),
    )
    .toArray();
  const rows = new Map<number, DishSales>();
  function row(dish: number) {
    if (!rows.has(dish))
      rows.set(dish, { dish, sold: 0, pending: 0, cancelled: 0, missed: 0 });
    return rows.get(dish)!;
  }
  for (const { _id } of offered) row(_id);
  for (const {
    _id: { dish, status },
    qty,
  } of amounts) {
    const r = row(dish);
    if (status === "Collected") r.sold += qty;
    else if (status === "Cancelled") r.cancelled += qty;
    else if (status === "Missed") r.missed += qty;
    else r.pending += qty;
  }
  return [...rows.values()].sort((a, b) => b.sold - a.sold || a.dish - b.dish);
}
export async function reports(data: unknown) {
  const { start, end, search } = z
    .object({ start: day, end: day, search: z.string().max(100).default("") })
    .parse(data);
  check(start <= end, "Choose a valid range.");
  const { settings: c } = await store();
  const range = { $gte: start, $lte: end },
    period = {
      $gte: new Date(instant(start, "00:00", c)).toISOString(),
      $lt: new Date(instant(end, "24:00", c)).toISOString(),
    };
  const local = (at: string, pattern: string) =>
    format(new TZDate(Date.parse(at), c.zone), pattern);
  if (accounts) {
    const bookings = await collection("attempts")
      .aggregate(
        [
          { $match: { day: range, outcome: "unpaid" } },
          { $sort: { start: 1, created: 1 } },
          {
            $lookup: {
              from: "bookings",
              localField: "id",
              foreignField: "attempt",
              as: "booking",
            },
          },
          { $unwind: "$booking" },
        ],
        opts(),
      )
      .toArray();
    const totals = new Map<
      string,
      {
        day: string;
        pickup: string;
        dish: string;
        booked: number;
        collected: number;
        cancelled: number;
        missed: number;
      }
    >();
    const orders = [];
    for (const a of bookings) {
      const id = reference(a.id),
        pickup = local(a.start, "HH:mm"),
        status = a.booking.status;
      if (
        search &&
        a.person !== search &&
        !id.includes(search.toUpperCase()) &&
        !a.id.startsWith(search)
      )
        continue;
      orders.push({
        day: a.day,
        pickup,
        booking: id,
        name: a.pickup,
        status,
        items: a.lines.map((l: Line) => l.qty + " × " + l.name).join(", "),
      });
      for (const l of a.lines) {
        const key = a.day + "/" + pickup + "/" + l.dish;
        const row = totals.get(key) || {
          day: a.day,
          pickup,
          dish: l.name,
          booked: 0,
          collected: 0,
          cancelled: 0,
          missed: 0,
        };
        if (status === "Cancelled") row.cancelled += l.qty;
        else row.booked += l.qty;
        if (status === "Collected") row.collected += l.qty;
        if (status === "Missed") row.missed += l.qty;
        totals.set(key, row);
      }
    }
    return { portions: [...totals.values()], orders };
  }
  const ledger = new Map<
    string,
    { currency: string; captured: number; refunded: number; count: number }
  >();
  function book(p: Document, refund = false) {
    const row = ledger.get(p.currency) || {
      currency: p.currency,
      captured: 0,
      refunded: 0,
      count: 0,
    };
    if (refund) row.refunded += p.amount;
    else {
      row.captured += p.amount;
      row.count++;
    }
    ledger.set(p.currency, row);
  }
  for (const p of await find("payments", { captured: period })) book(p);
  for await (const r of collection("refunds").aggregate(
    [
      { $match: { status: "refunded", resolved: period } },
      {
        $lookup: {
          from: "payments",
          localField: "attempt",
          foreignField: "attempt",
          as: "p",
        },
      },
      { $unwind: "$p" },
    ],
    opts(),
  ))
    book(r.p, true);
  const money = Array.from(
    ledger.values(),
    ({ currency, captured, refunded, count }) => ({
      currency,
      captured,
      refunded,
      net: captured - refunded,
      average: count ? Math.round(captured / count) : null,
    }),
  );
  const pipeline: Document[] = [
    { $match: { day: range, outcome: "paid" } },
    { $sort: { day: -1, created: -1 } },
  ];
  for (const from of ["bookings", "payments", "refunds", "ratings"])
    pipeline.push({
      $lookup: { from, localField: "id", foreignField: "attempt", as: from },
    });
  const list = await collection("attempts")
    .aggregate(pipeline, opts())
    .toArray();
  const orders = [],
    detail: Document[] = [],
    active: Document[] = [];
  const counts = {
    captures: 0,
    bookings: 0,
    refund_requests: 0,
    unassigned: 0,
    mismatches: 0,
    consumed: 0,
  };
  const prefix = search.toLowerCase().replace(/^sb-/, "");
  for (const a of list) {
    const b = a.bookings[0],
      p = a.payments[0],
      r = a.refunds[0],
      s = a.snapshot;
    if (!p) continue;
    counts.captures++;
    if (b) counts.bookings++;
    if (r) counts.refund_requests++;
    if (!r && !b) counts.unassigned++;
    const lines: Line[] = a.lines,
      qty = lines.reduce((n, l) => n + l.qty, 0);
    if (
      a.total !== p.amount ||
      a.total !==
        lines.reduce((n, l) => n + l.price * l.qty, 0) +
          s.charge +
          (s.inclusive ? 0 : s.tax)
    )
      counts.mismatches++;
    if (a.state === "committed") counts.consumed += qty;
    if (a.id.startsWith(prefix) || a.person === search)
      orders.push({
        day: a.day,
        booking: reference(a.id),
        customer: a.person,
        items: lines.map((l) => l.qty + " × " + l.name).join(", "),
        currency: p.currency,
        paid: p.amount,
        refund: r?.status ?? null,
        pickup: b?.status ?? null,
      });
    if (!b) continue;
    if (b.status !== "Cancelled")
      active.push({ day: a.day, start: a.start, qty, ...b });
    for (const l of lines)
      detail.push({
        ...l,
        person: a.person,
        currency: a.currency,
        status: b.status,
        refund: r?.status,
        stars: a.ratings.find((x: Document) => x.dish === l.dish)?.stars,
      });
  }
  const favorites = await find("favorites", { created: period });
  const catalog = await find("dishes", {}, { id: 1 });
  const dishes = catalog
    .flatMap((d) => {
      const rows = detail.filter((x) => x.dish === d.id),
        valid = rows.filter((x) => x.status !== "Cancelled" && !x.refund);
      const stars = rows.filter((x) => x.stars).map((x) => x.stars);
      const byCurrency = group(valid, (x) => x.currency);
      if (!byCurrency.size) byCurrency.set("", []);
      return Array.from(byCurrency, ([currency, items]) => ({
        name: d.name,
        currency: currency || null,
        portions: items.reduce((n, x) => n + x.qty, 0),
        orders: items.length,
        sales: items.reduce((n, x) => n + x.qty * x.price, 0),
        cancelled: rows.filter((x) => x.status === "Cancelled").length,
        refunds: rows.filter((x) => x.refund === "refunded").length,
        saves: favorites.filter((x) => x.dish === d.id).length,
        repeat: [...group(valid, (x) => x.person).values()].filter(
          (x) => x.length > 1,
        ).length,
        rating: stars.length
          ? (stars.reduce((n, x) => n + x, 0) / stars.length).toFixed(1)
          : "No ratings yet",
        ratings: stars.length,
      }));
    })
    .sort((a, b) => b.portions - a.portions);
  const movements = await find("movements", { day: range }),
    rejected = await find("rejected", { day: range }),
    history = await find(
      "availability",
      { day: range },
      { day: 1, revision: 1, at: 1 },
    );
  const inventory = catalog.map((d) => {
    const sum = (kind: string) =>
      movements
        .filter((m) => m.dish === d.id && m.kind === kind)
        .reduce((n, m) => n + m.qty, 0);
    const states = history.filter((x) => x.dish === d.id);
    let sellouts = 0,
      ms = 0;
    states.forEach((x, i) => {
      if (x.state !== "depleted") return;
      sellouts++;
      const next = states[i + 1];
      ms += Math.max(
        0,
        Math.min(
          instant(x.day, "24:00", c),
          next?.day === x.day ? Date.parse(next.at) : Date.now(),
        ) - Math.max(instant(x.day, "00:00", c), Date.parse(x.at)),
      );
    });
    return {
      name: d.name,
      counter: -sum("walk"),
      batches: sum("batch"),
      waste: -sum("waste"),
      requests_short: rejected.filter((x) => x.dish === d.id).length,
      sellouts,
      minutes_out: Math.round(ms / 60000),
    };
  });
  const events = history
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((x) => ({
      day: x.day,
      name: catalog.find((d) => d.id === x.dish)?.name,
      state: x.state,
      changed: local(x.at, "dd MMM HH:mm"),
    }));
  const windows = Array.from(
    group(active, (x) => x.start),
    ([start, rows]) => {
      const ready = rows.filter((x) => x.ready);
      return {
        day: rows[0].day,
        pickup: local(start, "HH:mm"),
        orders: rows.length,
        portions: rows.reduce((n, x) => n + x.qty, 0),
        missed: rows.filter((x) => x.status === "Missed").length,
        completion_pct:
          Math.round(
            (1000 * rows.filter((x) => x.status === "Collected").length) /
              rows.length,
          ) / 10,
        late_ready_pct: ready.length
          ? Math.round(
              (1000 * ready.filter((x) => x.ready > start).length) /
                ready.length,
            ) / 10
          : null,
      };
    },
  ).sort((a, b) => b.portions - a.portions);
  return {
    money,
    dishes,
    inventory,
    windows,
    orders,
    reconciliation: [counts],
    events,
  };
}
