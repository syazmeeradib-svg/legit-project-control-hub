import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { explain, isUuid } from "@/lib/edit";

type Ctx = { params: Promise<{ id: string }> };
const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });
/** The first bytes must match what the file says it is. */
const looksLike = (mime: string, b: Buffer) => mime === "image/jpeg" ? b[0] === 0xff && b[1] === 0xd8 : mime === "image/png" ? b.subarray(0, 4).toString("hex") === "89504e47" : mime === "image/webp" ? b.toString("latin1", 8, 12) === "WEBP" : mime === "application/pdf" ? b.subarray(0, 1024).includes("%PDF-") : mime === "image/vnd.dwg" ? b.toString("latin1", 0, 4) === "AC10" : false;

/** One part of a file that startFile() has booked. Part 0 is the preview of a photo. A page on another site cannot send this content type. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = await currentUser(), { id } = await params, n = Number(req.nextUrl.searchParams.get("n"));
  if (!user || user.mustChange) return no("You have been signed out. Sign in, then try again.", 401);
  if (req.headers.get("content-type") !== "application/octet-stream" || !isUuid(id) || !Number.isInteger(n) || Number(req.headers.get("content-length") ?? 0) > 524288) return no("This part of the file does not fit.", 400);
  const data = Buffer.from(await req.arrayBuffer());
  try {
    return await asUser(user.id, async (sql) => {
      const [d] = await sql`select mime_type as mime from project_documents where id = ${id} and uploaded_by = ${user.id}`; if (!d) return no("This upload no longer exists.", 404);
      if (n < 2 && !looksLike(n ? d.mime : "image/jpeg", data)) return no("This file is not what its name says. Use a photo, a PDF or a DWG file.", 415);
      const [r] = await sql`select app.put_part(${id}, ${n}, ${data}) as ready`; return NextResponse.json({ ready: r.ready });
    });
  } catch (e) { return no(explain(e)?.error ?? "Could not save.", 409); }
}

/** Opens a file for someone who may see it. ?p=1 is the small preview, ?dl=1 saves it instead of showing it. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = await currentUser(), { id } = await params, q = req.nextUrl.searchParams;
  if (!user || user.mustChange) return no("Sign in first", 401);
  if (!isUuid(id)) return no("Not found", 404);
  const file = await asUser(user.id, async (sql) => {
    const [d] = await sql`select file_name as name, mime_type as mime, parts from project_documents where id = ${id} and storage_provider = 'database' and ready_at is not null and removed_at is null`; if (!d) return null;
    if (q.has("p")) { const [x] = await sql`select data from file_parts where file_id = ${id} and n = 0`; if (x) return { ...d, mime: "image/jpeg", body: [x.data as Buffer] }; }
    const body: Buffer[] = []; for (let n = 1; n <= d.parts; n++) body.push((await sql`select data from file_parts where file_id = ${id} and n = ${n}`)[0].data);
    return { ...d, body };
  }) as { name: string; mime: string; body: Buffer[] } | null;
  if (!file) return no("Not found", 404);
  const save = q.has("dl") || file.mime === "image/vnd.dwg", ascii = file.name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  return new NextResponse(new Blob(file.body as BlobPart[]), { headers: { "content-type": file.mime, "content-length": String(file.body.reduce((a, b) => a + b.length, 0)), "content-disposition": `${save ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    "cache-control": "private, max-age=600", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'", "x-content-type-options": "nosniff" } });
}
