import { hosting } from "../../../lib/hosting";
import { collection, reportError } from "../../../lib/db";
export const dynamic = "force-dynamic";
type Hub = { listening: boolean; streams: Set<() => void> };
const scope = globalThis as typeof globalThis & { starMongoChanges?: Hub };
const hub: Hub = (scope.starMongoChanges ??= {
  listening: false,
  streams: new Set(),
});
function listen() {
  if (hub.listening || !hub.streams.size) return;
  hub.listening = true;
  const stream = collection("installation").watch(
    [
      {
        $match: {
          "updateDescription.updatedFields.menuVersion": { $exists: true },
        },
      },
    ],
    { maxAwaitTimeMS: 10000 },
  );
  const reset = () => {
    hub.listening = false;
    void stream.close();
  };
  stream.on("change", () => {
    for (const cb of hub.streams) cb();
  });
  stream.on("error", (e) => {
    reportError(e, "listen");
    reset();
  });
  stream.on("close", () => {
    hub.listening = false;
  });
}
export async function GET(request: Request) {
  if (hosting.preview || hosting.mode === "hosted")
    return new Response(null, { status: 204 });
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
