import { collection, healthy, mode, now, opts } from "./db";
export async function health() {
  const count = (name: string, filter: import("mongodb").Document) =>
    collection(name).countDocuments(filter, opts());
  let incidents = await count("outbox", { sent: null, retries: { $gt: 2 } });
  incidents += await count("attempts", {
    $or: [
      { issue: { $ne: null } },
      { state: "held", expires: { $lt: now(-30000) } },
    ],
  });
  incidents += await count("refunds", {
    $or: [
      { status: { $in: ["retrying", "failed"] } },
      { status: { $ne: "refunded" }, created: { $lt: now(-900000) } },
    ],
  });
  incidents += await count("events", {
    processed: null,
    received: { $lt: now(-120000) },
  });
  if (mode !== "demo") {
    const missing = await collection("payments")
      .aggregate(
        [
          { $match: { captured: { $gt: now(-86400000), $lt: now(-300000) } } },
          {
            $lookup: {
              from: "attempts",
              localField: "attempt",
              foreignField: "id",
              as: "a",
            },
          },
          {
            $lookup: {
              from: "events",
              localField: "a.provider",
              foreignField: "provider",
              as: "events",
            },
          },
          { $match: { events: { $size: 0 } } },
          { $count: "n" },
        ],
        opts(),
      )
      .next();
    incidents += missing?.n || 0;
  }
  const conflicts = await collection("attempts")
    .aggregate(
      [
        {
          $match: {
            state: { $in: ["held", "committed"] },
            end: { $gt: now() },
          },
        },
        {
          $lookup: {
            from: "bookings",
            localField: "id",
            foreignField: "attempt",
            as: "b",
          },
        },
        { $match: { "b.status": { $ne: "Cancelled" } } },
        {
          $group: {
            _id: "$slot",
            day: { $first: "$day" },
            n: { $sum: 1 },
            qty: { $sum: { $sum: "$lines.qty" } },
          },
        },
        {
          $lookup: {
            from: "service",
            localField: "day",
            foreignField: "day",
            as: "s",
          },
        },
        { $unwind: "$s" },
        { $unwind: "$s.slots" },
        {
          $match: {
            $expr: {
              $and: [
                { $eq: ["$_id", "$s.slots.id"] },
                {
                  $or: [
                    { $gt: ["$n", "$s.slots.orders"] },
                    { $gt: ["$qty", "$s.slots.portions"] },
                  ],
                },
              ],
            },
          },
        },
        { $count: "n" },
      ],
      opts(),
    )
    .next();
  return { incidents: incidents + (conflicts?.n || 0), worker: healthy() };
}
