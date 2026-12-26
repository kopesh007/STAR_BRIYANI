import { recordWebhook } from "../../../lib/gateway";
import { reportError } from "../../../lib/db";
export async function POST(request: Request) {
  try {
    await recordWebhook(
      await request.text(),
      request.headers.get("stripe-signature") || "",
    );
    return new Response("ok");
  } catch (e) {
    reportError(e, "webhook");
    return new Response("Rejected", { status: 400 });
  }
}
