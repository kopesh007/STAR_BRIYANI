import type { TestContext } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
export async function setup(t: TestContext, mode: string) {
  const server = await MongoMemoryReplSet.create({
    binary: { version: "8.2.11" },
    replSet: { count: 1 },
  });
  Object.assign(process.env, {
    STAR_LOCAL: "loopback",
    STAR_MODE: mode,
    MONGODB_URI: server.getUri(),
    MONGODB_DB: "star_biryani_" + mode,
    APP_URL: "https://example.invalid",
  });
  const db = await import("../lib/db");
  t.after(async () => {
    await db.client().close();
    await server.stop();
  });
  return db;
}
