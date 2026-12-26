// One-time cutover. PostgreSQL is read through a single read-only snapshot.
// Never merge a source database into an occupied MongoDB database.
import { Client, types } from "pg";
import { client, collection, mode, check, reportError } from "../lib/db";
import { indexes, keys } from "./migrate";
types.setTypeParser(1082, (s) => s);
types.setTypeParser(1184, (s) => new Date(s).toISOString());
async function run() {
  check(process.env.DATABASE_URL, "Source required");
  const source = new Client({ connectionString: process.env.DATABASE_URL });
  await source.connect();
  try {
    await source.query("begin isolation level repeatable read read only");
    check(
      (await source.query("select mode from installation")).rows[0]?.mode ===
        mode,
      "Source environment mismatch",
    );
    const target = client().db(process.env.MONGODB_DB);
    for (const item of await target
      .listCollections({}, { nameOnly: true })
      .toArray())
      check(
        Object.hasOwn(keys, item.name) &&
          !(await target.collection(item.name).findOne({})),
        "Target must be empty",
      );
    await indexes();
    const tables: Record<string, import("mongodb").Document[]> = {};
    for (const name of [...Object.keys(keys), "slots", "lines"]) {
      tables[name] = (await source.query("select * from " + name)).rows;
    }
    tables.offerings = (
      await source.query("select * from offerings order by dish")
    ).rows;
    await source.query("commit");
    for (const d of tables.service) {
      d.slots = tables.slots
        .filter((s) => s.day === d.day)
        .map((s) => ({
          id: s.id,
          start: s.start_at,
          end: s.end_at,
          orders: s.orders,
          portions: s.portions,
        }))
        .sort((a, b) => a.start.localeCompare(b.start));
      d.offerings = tables.offerings
        .filter((o) => o.day === d.day)
        .map((o) => ({ ...o, day: undefined }));
    }
    for (const a of tables.attempts) {
      const slot = tables.slots.find((s) => s.id === a.slot)!;
      a.start = slot.start_at;
      a.end = slot.end_at;
      a.lines = tables.lines
        .filter((l) => l.attempt === a.id)
        .map(({ dish, qty, name, price }) => ({ dish, qty, name, price }));
      check(a.lines.length, "Missing lines");
    }
    for (const a of tables.availability) a.revision = Number(a.id);
    Object.assign(tables.installation[0], {
      heartbeat: null,
      schema: 1,
      revision: Math.max(0, ...tables.availability.map((x) => x.revision)),
    });
    for (const s of tables.sessions) s.purge = new Date(s.expires);
    for (const l of tables.limits)
      l.purge = new Date(Date.parse(l.at) + 600000);
    await client().withSession((session) =>
      session.withTransaction(
        async () => {
          for (const name of Object.keys(keys)) {
            const rows = tables[name];
            if (rows.length)
              await collection(name).insertMany(rows, { session });
            check(
              (await collection(name).countDocuments({}, { session })) ===
                rows.length,
              "Count mismatch",
            );
          }
        },
        { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" } },
      ),
    );
    console.log(
      "Verified collections",
      Object.keys(keys).length,
      "days",
      tables.service.length,
      "slots",
      tables.slots.length,
      "items",
      tables.lines.length,
      "orders",
      tables.attempts.length,
      "payments",
      tables.payments.length,
    );
  } finally {
    await source.end();
  }
}
run()
  .finally(() => client().close())
  .catch((e) => {
    reportError(e, "import");
    process.exitCode = 1;
  });
