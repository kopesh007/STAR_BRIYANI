import { one, tx } from "../../../../lib/db";
import { id } from "../../../../lib/orders";
export async function GET(
  _: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const key = id.safeParse((await ctx.params).id);
  const row =
    key.success &&
    (await tx(
      () =>
        one<{ data: Buffer }>("select data from uploads where id=$1", [
          key.data,
        ]),
      false,
    ));
  return row
    ? new Response(new Uint8Array(row.data), {
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "public,max-age=31536000,immutable",
        },
      })
    : new Response(null, { status: 404 });
}
