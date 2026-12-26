const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process"),
  { randomBytes } = require("node:crypto");
const local = path.resolve(".local"),
  data = path.join(local, "pg"),
  key = path.join(local, "password");
const bin =
  process.env.PG_BIN ||
  (process.platform === "win32"
    ? path.resolve("node_modules/@embedded-postgres/windows-x64/native/bin")
    : "");
const run = (name, ...args) =>
  execFileSync(
    path.join(bin, name + (process.platform === "win32" ? ".exe" : "")),
    args,
    { stdio: "inherit", windowsHide: true },
  );
function ensure() {
  fs.mkdirSync(local, { recursive: true });
  if (!fs.existsSync(key))
    fs.writeFileSync(key, randomBytes(24).toString("hex"), { mode: 0o600 });
  const password = fs.readFileSync(key, "utf8");
  if (!fs.existsSync(path.join(data, "PG_VERSION")))
    run(
      "initdb",
      "--auth=scram-sha-256",
      "--pwfile=" + key,
      "-U",
      "star",
      "--encoding=UTF8",
      "--locale=C",
      "-D",
      data,
    );
  try {
    run("pg_ctl", "-D", data, "status");
  } catch {
    run(
      "pg_ctl",
      "-D",
      data,
      "-l",
      path.join(local, "postgres.log"),
      "-o",
      "-h 127.0.0.1 -p 54871 -c timezone=UTC",
      "-w",
      "start",
    );
  }
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://star:" + password + "@127.0.0.1:54871/postgres",
    STAR_LOCAL: "loopback",
    STAR_MODE: "demo",
    APP_URL: "http://127.0.0.1:3100",
  });
}
if (require.main === module) {
  if (process.argv[2] === "stop") run("pg_ctl", "-D", data, "stop");
  else ensure();
}
module.exports = ensure;
