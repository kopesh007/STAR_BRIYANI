import { tx } from "../../../lib/db";
import { health } from "../../../lib/health";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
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
