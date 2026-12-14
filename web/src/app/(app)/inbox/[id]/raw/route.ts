import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getObject } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  if (!/^\d+$/.test(id)) return new Response("Not found", { status: 404 });
  const doc = await one<{ storage_key: string }>("select storage_key from documents where id = $1", [id]);
  if (!doc) return new Response("Not found", { status: 404 });
  const body = await getObject(doc.storage_key);
  return new Response(Buffer.from(body), {
    headers: {
      "Content-Type": "message/rfc822",
      "Content-Disposition": `attachment; filename="serendip-${id}.eml"`,
      "Cache-Control": "private, no-store",
    },
  });
}
