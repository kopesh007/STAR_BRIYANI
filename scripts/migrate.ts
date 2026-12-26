import { readFileSync, readdirSync } from "node:fs";
import { pool, tx, mode, demo, q, check } from "../lib/db";
import { draft, dayAt, makeSlots, track } from "../lib/menu";
import type { Settings } from "../lib/types";
export async function migrate() {
  check(
    process.env.DATABASE_URL && (demo || ["live", "staging"].includes(mode)),
    "Configure a dedicated DATABASE_URL and STAR_MODE.",
  );
  const client = await pool.connect();
  const settings: Settings = {
    address: demo ? "Star Biryani, Demo Street, Chennai" : "",
    map: demo ? "https://maps.google.com/?q=Chennai" : "",
    contact: demo ? "counter@example.test" : "",
    instructions: demo ? "Show your pickup code at the counter." : "",
    zone: "Asia/Kolkata",
    currency: "INR",
    locale: "en-IN",
    open: "00:00",
    close: "24:00",
    closures: "",
    interval: 15,
    lead: 20,
    hold: 5,
    cutoff: 0,
    max: 10,
    orders: 8,
    portions: 24,
    low: 5,
    tax: 0,
    inclusive: true,
    charge: 0,
    cancel: demo
      ? "Cancel before preparation and at least 30 minutes before pickup for a full refund."
      : "",
    missed: demo ? "Missed pickups are not automatically refunded." : "",
    cancelBefore: 30,
    enabled: demo,
    retention: 30,
  };
  try {
    await client.query("begin");
    await client.query(
      "create table if not exists versions(file text primary key)",
    );
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      if (
        (await client.query("select 1 from versions where file=$1", [file]))
          .rowCount
      )
        continue;
      await client.query(readFileSync("migrations/" + file, "utf8"));
      await client.query("insert into versions values($1)", [file]);
    }
    await client.query(
      "insert into installation(mode) values($1) on conflict(mode) do nothing",
      [mode],
    );
    await client.query(
      "insert into stores(id,settings) values(1,$1) on conflict do nothing",
      [settings],
    );
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  if (demo)
    await tx(async () => {
      if (!(await q("select 1 from profiles where role='owner'")).length) {
        await q(
          "insert into profiles(id,email,name,role) values(gen_random_uuid(),'owner@example.test','Demo owner','owner'),(gen_random_uuid(),'guest@example.test','Demo guest','customer')",
        );
        await q(
          "update dishes set price=(array[22000,18000,15000,13000,18000,16000])[id]",
        );
      }
      const c = (
        await q<{ settings: Settings }>("select settings from stores")
      )[0].settings;
      for (let i = 0; i < 2; i++) {
        const day = dayAt(c, i);
        if ((await q("select 1 from service where day=$1", [day])).length)
          continue;
        await draft(day);
        await q(
          "update offerings set opening=(array[24,16,12,9,14,5])[dish] where day=$1",
          [day],
        );
        await makeSlots(day, c);
        await q("update service set published=true where day=$1", [day]);
        await track(day);
      }
    });
}
if (process.argv[1]?.endsWith("migrate.ts"))
  migrate()
    .then(() => pool.end())
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
