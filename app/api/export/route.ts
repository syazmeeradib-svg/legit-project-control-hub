import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { getCostExport } from "@/lib/cost-queries";
import { getFinanceExport } from "@/lib/finance-queries";
import { getExport } from "@/lib/queries";
import { getSalesExport } from "@/lib/sales-queries";
/** A leading = + - or @ would run as a formula in Excel, so text cells starting with one get a quote mark. */
const cell = (v: unknown) => { const s = v == null ? "" : String(v), safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChange) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const what = req.nextUrl.searchParams.get("what") ?? "", rows = (await getExport(what)) ?? (await getCostExport(what)) ?? (await getSalesExport(what)) ?? (await getFinanceExport(what));
  if (!rows) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  const heads = Object.keys(rows[0] ?? {}), csv = `\uFEFF${[heads, ...rows.map((r) => heads.map((h) => r[h]))].map((r) => r.map(cell).join(",")).join("\r\n")}`;
  return new NextResponse(rows.length ? csv : "\uFEFFNo records", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${what}-${new Date(Date.now() + 288e5).toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
}
