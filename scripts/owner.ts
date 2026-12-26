import { z } from "zod";
import {
  client,
  tx,
  mode,
  one,
  check,
  put,
  remove,
  audit,
  reportError,
} from "../lib/db";
import type { Person } from "../lib/types";
// Run once from a protected deployment shell after verifying the Supabase identity.
async function bootstrap() {
  check(["staging", "live"].includes(mode), "Use a configured deployment.");
  const email = z.email().parse(process.env.OWNER_EMAIL),
    id = z.uuid().parse(process.env.OWNER_ID);
  await tx(async () => {
    check(!(await one("profiles", { role: "owner" })), "Owner already exists.");
    const user = await one<Person>("profiles", { email, id });
    check(user, "Sign in with the verified owner identity first.");
    await put("profiles", { id }, { $set: { role: "owner" } });
    await remove("sessions", { person: id });
    await audit(user, "bootstrap-owner", { id });
  });
  console.log("Owner assigned. Sign in again with MFA.");
}
bootstrap()
  .finally(async () => {
    if (["live", "staging"].includes(mode)) await client().close();
  })
  .catch((e) => {
    reportError(e, "bootstrap");
    process.exitCode = 1;
  });
