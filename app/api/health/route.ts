import { hosting } from "../../../lib/hosting";
import { publicMenu } from "../../../lib/public-menu";
import { accounts, tx, store } from "../../../lib/db";
import { health } from "../../../lib/health";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    if (accounts) {
      await tx(store, false);
      return Response.json(
        { ok: true, mode: "hosted", checkout: false, booking: "direct" },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (hosting.preview) {
      const m = await publicMenu(undefined, true);
      return Response.json(
        { ok: true, mode: m.mode, checkout: false },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const { worker, incidents } = await tx(health, false);
    const ok = worker && incidents === 0;
    return Response.json(
      { ok, worker, incidents },
      { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
