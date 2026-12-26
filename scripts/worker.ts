import { tick } from "../lib/gateway";
import { reportError } from "../lib/db";
async function worker() {
  try {
    await tick();
  } catch (e) {
    reportError(e, "worker");
  }
  setTimeout(worker, 2000);
}
worker();
