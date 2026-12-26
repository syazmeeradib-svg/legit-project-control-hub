import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { search } from "@/lib/queries";
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChange) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").replaceAll("\0", "").trim().slice(0, 80);
  return NextResponse.json(q.length < 2 ? [] : await search(q), { headers: { "cache-control": "no-store" } });
}
