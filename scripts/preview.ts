import { createRequire } from "node:module";
import { spawn } from "node:child_process";
const load = createRequire(process.cwd() + "/package.json");
async function preview() {
  load("./scripts/local.cjs")();
  const { migrate } = await import("./migrate");
  await migrate();
  if (process.argv.includes("--seed")) {
    await (await import("../lib/db")).client().close();
    return;
  }
  const server = spawn(
    process.execPath,
    [
      load.resolve("next/dist/bin/next"),
      "dev",
      "--webpack",
      "-H",
      "127.0.0.1",
      "-p",
      "3100",
    ],
    { stdio: "inherit", windowsHide: true },
  );
  server.on("exit", (code) => process.exit(code ?? 0));
  await import("./worker");
}
preview().catch((e) => {
  console.error("Demo unavailable", e.name);
  process.exit(1);
});
