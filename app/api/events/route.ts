import { Client } from "pg";
import { reportError } from "../../../lib/db";
export const dynamic = "force-dynamic";
type Hub = { client?: Client; streams: Set<() => void> };
const scope = globalThis as typeof globalThis & { starChanges?: Hub };
const hub: Hub = (scope.starChanges ??= { streams: new Set() });
function listen() {
  if (hub.client) return;
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 4000,
  });
  hub.client = client;
  const reset = () => {
    if (hub.client === client) hub.client = undefined;
  };
  client.on("notification", () => {
    for (const cb of hub.streams) cb();
  });
  client.on("error", (e) => {
    reportError(e, "listen");
    reset();
  });
  client.on("end", reset);
  client
    .connect()
    .then(() => client.query("listen star_menu"))
    .catch((e) => {
      reportError(e, "listen");
      reset();
      void client.end();
    });
}
export async function GET(request: Request) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      function send(value: string) {
        try {
          controller.enqueue(encoder.encode(value + "\n\n"));
        } catch {
          cleanup();
        }
      }
      const update = () => send("data: refresh");
      const timer = setInterval(() => {
        listen();
        send(": keepalive");
      }, 20000);
      cleanup = () => {
        clearInterval(timer);
        hub.streams.delete(update);
        request.signal.removeEventListener("abort", cleanup);
      };
      request.signal.addEventListener("abort", cleanup);
      hub.streams.add(update);
      listen();
      send("retry: 5000");
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
