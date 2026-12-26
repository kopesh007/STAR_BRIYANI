import { mode, client, tx, one, reportError } from "../lib/db";
import { health } from "../lib/health";
import { readMenu } from "../lib/menu";
async function readiness() {
  const e = process.env;
  const failures = [
    "APP_URL",
    "MONGODB_URI",
    "MONGODB_DB",
    "SUPABASE_URL",
    "SUPABASE_KEY",
    "STRIPE_ACCOUNT",
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_SECRET_KEY",
    "RESEND_API_KEY",
    "STAFF_EMAIL",
    "MAIL_FROM",
  ].filter((k) => !e[k]);
  if (!["live", "staging"].includes(mode))
    failures.push("STAR_MODE must be staging or live");
  if (e.MONGODB_DB && e.MONGODB_DB !== "star_biryani_" + mode)
    failures.push("MongoDB environment mismatch");
  if (mode === "live" && e.LIVE_APPROVED !== "yes")
    failures.push("LIVE_APPROVED");
  if (
    e.APP_URL &&
    (!URL.canParse(e.APP_URL) ||
      !e.APP_URL.startsWith("https://") ||
      new URL(e.APP_URL).origin !== e.APP_URL ||
      e.APP_URL === "https://pickup.example.com")
  )
    failures.push("Set an exact HTTPS origin");
  if (
    e.STRIPE_SECRET_KEY &&
    !e.STRIPE_SECRET_KEY.startsWith(mode === "live" ? "sk_live_" : "sk_test_")
  )
    failures.push("Stripe key environment");
  if (
    e.MONGODB_URI &&
    ["live", "staging"].includes(mode) &&
    e.MONGODB_DB === "star_biryani_" + mode
  ) {
    try {
      await tx(async () => {
        if (!(await one("profiles", { role: "owner" })))
          failures.push("Bootstrap an owner");
        const h = await health();
        if (!h.worker || h.incidents)
          failures.push("Worker heartbeat or open incidents");
        const m = await readMenu();
        if (m.blocked || !m.foods.some((f) => !f.message))
          failures.push("No bookable menu today");
      }, false);
    } finally {
      await client().close();
    }
  }
  if (failures.length) {
    console.error("Release checks failed", failures.join(", "));
    process.exitCode = 1;
  } else
    console.log(
      "Local release checks passed. Verify end-to-end provider flows before opening.",
    );
}
readiness().catch((e) => {
  reportError(e, "readiness");
  process.exitCode = 1;
});
