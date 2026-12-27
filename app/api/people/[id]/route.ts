import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { isUuid } from "@/lib/edit";
/** A person's own photo, for anyone who is signed in. The id changes with every new photo, so a browser may keep its copy. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser(), { id } = await params;
  if (!user || user.mustChange) return new NextResponse(null, { status: 401 });
  const [p] = isUuid(id) ? await asUser(user.id, (sql) => sql`select image from employee_photos where id = ${id}`) : [];
  if (!p) return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  return new NextResponse(new Blob([p.image as BlobPart]), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=604800, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" } });
}
