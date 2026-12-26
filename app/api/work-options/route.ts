import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { getWorkOptions } from "@/lib/queries";
/** Projects, milestones and people for the quick add form. */
export async function GET() {
  const user = await currentUser();
  if (!user || user.mustChange) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  return NextResponse.json(await getWorkOptions(), { headers: { "cache-control": "no-store" } });
}
