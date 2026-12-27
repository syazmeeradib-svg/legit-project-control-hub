import { NextResponse, type NextRequest } from "next/server";
import { currentUser, type SessionUser } from "@/lib/auth";
import { getCostExport } from "@/lib/cost-queries";
import { getFinanceExport } from "@/lib/finance-queries";
import { getExport } from "@/lib/queries";
import { getSalesExport } from "@/lib/sales-queries";
import { workbook, type Sheet } from "@/lib/xlsx";
/** A leading = + - or @ would run as a formula in Excel, so text cells starting with one get a quote mark. */
const cell = (v: unknown) => { const s = v == null ? "" : String(v), safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
const read = async (what: string) => (await getExport(what)) ?? (await getCostExport(what)) ?? (await getSalesExport(what)) ?? (await getFinanceExport(what));
const SHEETS: [what: string, name: string, may: (u: SessionUser) => boolean][] = [["projects", "Projects", () => true], ["programme", "Milestones and payments", () => true], ["work", "Work items", () => true], ["receipts", "Receipts", () => true], ["invoices", "Invoices", () => true], ["quotations", "Quotations", (u) => u.canSeeQuotes],
  ["margin", "Cost and margin", (u) => u.canSeeCost], ["budget", "Budgets", (u) => u.canSeeCost], ["purchases", "Purchase orders", (u) => u.canSeeCost], ["bills", "Supplier bills", (u) => u.canSeeCost], ["supplier-payments", "Supplier payments", (u) => u.canSeeCost]];
export async function GET(req: NextRequest) {
  const user = await currentUser(), q = req.nextUrl.searchParams, what = q.get("what") ?? "", excel = q.get("as") === "xlsx";
  if (!user || user.mustChange) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const send = (body: BodyInit, type: string, ext: string) => new NextResponse(body, { headers: { "content-type": type, "content-disposition": `attachment; filename="${what === "all" ? "reports" : what}-${new Date(Date.now() + 288e5).toISOString().slice(0, 10)}.${ext}"`, "cache-control": "no-store" } });
  if (excel) {
    const sheets = await Promise.all(SHEETS.filter(([k, , may]) => (what === "all" || what === k) && may(user)).map(async ([k, name]): Promise<Sheet> => ({ name, rows: (await read(k)) ?? [] })));
    if (sheets.length) return send(workbook(sheets) as BodyInit, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx");
  }
  const rows = excel || what === "all" ? null : await read(what);
  if (!rows) return NextResponse.json({ error: "Unknown export" }, { status: 404 });
  const heads = Object.keys(rows[0] ?? {}), csv = `\uFEFF${[heads, ...rows.map((r) => heads.map((h) => r[h]))].map((r) => r.map(cell).join(",")).join("\r\n")}`;
  return send(rows.length ? csv : "\uFEFFNo records", "text/csv; charset=utf-8", "csv");
}
