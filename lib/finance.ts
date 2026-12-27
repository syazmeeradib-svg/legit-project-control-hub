import { sen, type METHODS, type Tone } from "./domain.ts";

export type PlanRow = { title: string; pct: string; due?: string };
export type Terms = { sstOn: boolean; sstRate: number; retention: number; cap: number | null; first: number };
export type Billing = Terms & { sstNo: string | null; supplierRetention: number; days: number; bank: string | null; plan: { title: string; pct: number }[] };
export type Invoice = {
  id: string; no: string; seq: number; status: "issued" | "void"; title: string; stageId: string | null; projectCode: string; projectName: string; client: string; issuedOn: string; dueOn: string;
  claimed: number; retention: number; sstRate: number; sst: number; total: number; received: number; release: boolean; donePct: number | null; ref: string | null; note: string | null; by: string; voidedBy: string | null; voidReason: string | null;
};
/** What the claim form needs to show the result before it is saved. `claimed` and `held` leave out client changes and voided invoices. */
export type ProjectBilling = { terms: Terms; saved: boolean; days: number; plan: Billing["plan"]; contract: number | null; claimed: number; held: number; invoices: Invoice[]; canBill: boolean };
export type SupplierPayment = { id: string; amount: number; on: string; method: keyof typeof METHODS; reference: string | null; by: string; voidedBy: string | null; voidReason: string | null };
export type Bill = {
  id: string; no: string; supplier: string; poId: string; poNo: string; projectCode: string; projectName: string; billedOn: string; dueOn: string; total: number; retention: number; releasedOn: string | null; status: "waiting" | "accepted" | "void"; mismatch: string | null; reason: string | null; note: string | null;
  by: string; byId: string; approvedBy: string | null; approvedFor: string | null; balance: number; paid: number; waits: boolean; voidedBy: string | null; voidReason: string | null; payments: SupplierPayment[];
};
export type CashMonth = { month: string; in: number; out: number };

/** The tax inside an amount that already includes it. Same sum as app.sst_in in the database. */
export const sstIn = (total: number, rate: number) => sen(total - sen(total / (1 + rate / 100)));
/** What a claim comes to under the terms of the project. `pct` is the retention typed on the form; the cap only limits the agreed percentage. */
export function claimResult(claim: number, pct: number, b: Pick<ProjectBilling, "terms" | "contract" | "held">, plain: boolean) {
  const t = b.terms, room = t.cap !== null && pct === t.retention ? Math.max(0, sen(((b.contract ?? 0) * t.cap) / 100 - b.held)) : Infinity, retention = plain ? 0 : Math.min(sen((claim * pct) / 100), room), total = sen(claim - retention);
  return { retention, total, sst: t.sstOn ? sstIn(total, t.sstRate) : 0, capped: retention < sen((claim * pct) / 100) && !plain };
}
export const planTotal = (rows: { pct: string | number }[]) => sen(rows.reduce((a, r) => a + (Number(r.pct) || 0), 0));

export type BillState = "waiting" | "overdue" | "due" | "paid" | "void";
export const BILL_STATES: Record<BillState, [string, Tone]> = { waiting: ["For approval", "pending"], overdue: ["Overdue", "critical"], due: ["To pay", "progress"], paid: ["Paid", "done"], void: ["Void", "idle"] };
export const billState = (b: Pick<Bill, "status" | "balance" | "dueOn">, today: string): BillState => (b.status === "void" ? "void" : b.status === "waiting" ? "waiting" : b.balance <= 0 ? "paid" : b.dueOn < today ? "overdue" : "due");
export const held = (b: Pick<Bill, "retention" | "releasedOn" | "status">) => (b.status === "accepted" && !b.releasedOn ? b.retention : 0);
export const invoiceState = (i: Pick<Invoice, "status" | "total" | "received" | "dueOn">, today: string): [string, Tone] => (i.status === "void" ? ["Void", "idle"] : i.received >= i.total ? ["Paid", "done"] : i.dueOn < today ? ["Overdue", "critical"] : i.received > 0 ? ["Part paid", "pending"] : ["Waiting for payment", "progress"]);

/** Every month from the first to the last, each holding the running total up to its end. */
export function running(rows: CashMonth[]): CashMonth[] {
  if (!rows.length) return [];
  const by = new Map(rows.map((r) => [r.month, r])), out: CashMonth[] = []; let [y, m] = rows[0].month.split("-").map(Number), a = 0, b = 0;
  for (let k = rows[0].month, last = rows.at(-1)!.month; k <= last && out.length < 240; ) { a = sen(a + (by.get(k)?.in ?? 0)); b = sen(b + (by.get(k)?.out ?? 0)); out.push({ month: k, in: a, out: b }); m = m === 12 ? (y++, 1) : m + 1; k = `${y}-${String(m).padStart(2, "0")}`; }
  return out;
}
