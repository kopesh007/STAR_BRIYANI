import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
const url = process.env.DATABASE_URL,
  dir = process.env.BACKUP_DIRECTORY;
if (!url || !dir || !["live", "staging"].includes(process.env.STAR_MODE || ""))
  throw Error("Set a configured database and an encrypted BACKUP_DIRECTORY.");
mkdirSync(dir, { recursive: true });
const file = join(
  resolve(dir),
  "star-" +
    process.env.STAR_MODE +
    "-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    ".dump",
);
const proc = spawnSync(
  "pg_dump",
  ["--no-password", "--format=custom", "--no-owner", "--file", file],
  {
    env: { ...process.env, PGDATABASE: url },
    windowsHide: true,
    stdio: "inherit",
  },
);
if (proc.status !== 0)
  throw Error(
    "Backup failed. Check pg_dump version, disk and database access.",
  );
const check = spawnSync("pg_restore", ["--list", file], { windowsHide: true });
if (check.status !== 0) throw Error("Backup directory check failed");
console.log("Archive created and readable. Schedule a recovery drill.");
