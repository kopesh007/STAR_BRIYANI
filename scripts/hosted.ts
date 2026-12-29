import { shopName } from "../lib/brand";
// Run only from a trusted shell with the production database URI and auth key.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  accounts,
  client,
  check,
  tx,
  one,
  put,
  digest,
  now,
  reportError,
} from "../lib/db";
import { migrate } from "./migrate";

async function prepare() {
  check(
    accounts &&
      process.env.STAR_MODE === "hosted" &&
      Buffer.from(process.env.STAR_AUTH_KEY!.trim(), "base64url").length === 32,
    "Set the hosted environment explicitly.",
  );
  await migrate();
  if (!process.argv.includes("--invite")) return;
  const secret = randomBytes(24).toString("base64url");
  const expires = now(7 * 86400000);
  mkdirSync(".local/private", { recursive: true, mode: 0o700 });
  await tx(async () => {
    check(
      !(await one("profiles", { role: "owner" })),
      "An owner already exists.",
    );
    await put(
      "installation",
      { mode: "hosted" },
      { $set: { invite: digest(secret), inviteExpires: expires } },
    );
  });
  writeFileSync(
    ".local/private/owner-setup.txt",
    [
      `${shopName} owner setup`,
      "Open /admin on your restaurant site and choose Set up owner.",
      "Paste only the next line into Owner setup code.",
      secret,
      "Expires " + expires,
      "Choose a unique staff email and a new password. Keep the recovery code in a password manager. This file is no longer needed after setup.",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log(
    "Single-use code written to .local/private/owner-setup.txt. Expiry",
    expires,
  );
}
prepare()
  .catch((e) => {
    reportError(e, "hosted-setup");
    process.exitCode = 1;
  })
  .finally(async () => {
    if (accounts) await client().close();
  });
