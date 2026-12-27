// Words and rules for enquiries and client quotations, shared by pages and server.
import { day, daysBetween, rm, sen, type Category, type Stage, type Status, type Tone } from "./domain.ts";

export const QUOTE_STATES = {
  draft: ["Draft", "idle"], approval: ["With the Boss", "progress"], approved: ["Approved, to send", "gold"], sent: ["With the client", "progress"], accepted: ["Accepted", "done"], declined: ["Declined", "critical"], replaced: ["Replaced", "idle"], withdrawn: ["Withdrawn", "idle"],
} as const satisfies Record<string, readonly [string, Tone]>;
export type QuoteStatus = keyof typeof QUOTE_STATES;
export const LOST = { price: "Price", other_company: "Chose another company", postponed: "Postponed", no_reply: "No reply", not_our_scope: "Not our scope", other: "Other" } as const;
export type Lost = keyof typeof LOST;
export const PIPE = { brief: "Brief", concept: "Concept", quotation: "Quotation and BOQ", client: "Client approval", execution: "Execution", handover: "Handover" } as const;
export type Pipe = keyof typeof PIPE;
export const QUOTE_ACTIONS = { submitted: "Sent for approval", approved: "Approved", sent_back: "Sent back", taken_back: "Taken back", sent: "Sent to the client", accepted: "Accepted by the client", declined: "Declined by the client", replaced: "Replaced by a revision", withdrawn: "Withdrawn", undone: "Client's answer taken back" } as const;

export type PipeQuote = { id: string; revision: number; status: QuoteStatus; total: number; until: string | null; sentOn: string | null; answeredOn: string | null; waits: boolean };
export type PipeRow = {
  code: string; name: string; clientName: string; category: Category | null; location: string; salesId: string | null; sales: string | null; status: Status; stage: Stage; since: string; confirmedOn: string | null; lastOn: string;
  clientBudget: number | null; contractValue: number | null; designing: boolean; lost: Lost | null; lostNote: string | null; lostOn: string | null; quotes: PipeQuote[];
};
const find = (r: Pick<PipeRow, "quotes">, ...s: QuoteStatus[]) => r.quotes.find((q) => s.includes(q.status));
/** Where a project is, worked out from its records: nobody types it, so it cannot disagree with them. */
export function pipeAt(r: Pick<PipeRow, "status" | "stage" | "designing" | "quotes">): Pipe | null {
  if (r.status === "cancelled") return null;
  if (r.status !== "proposal") return r.status === "completed" || r.stage === "handover" || r.stage === "rectification" ? "handover" : "execution";
  return find(r, "sent") ? "client" : find(r, "draft", "approval", "approved", "declined") ? "quotation" : r.designing ? "concept" : "brief";
}
/** The figure that stands for a project: the contract, else the newest quotation still in play, else nothing. The client's own budget is not a price. */
export const pipeValue = (r: Pick<PipeRow, "contractValue" | "quotes">) => r.contractValue ?? (find(r, "sent") ?? find(r, "approved", "approval", "draft"))?.total ?? null;
export const QUIET = 14;
/** What has to happen next on an enquiry, in one line. */
export function pipeNext(r: PipeRow, today: string): [text: string, tone: Tone] {
  const sent = find(r, "sent"), work = find(r, "draft", "approval", "approved"), quiet = daysBetween(r.lastOn, today);
  if (sent) return sent.until && sent.until < today ? [`Expired ${day(sent.until, false)}, no answer yet`, "critical"] : [`Sent ${day(sent.sentOn, false)}, valid until ${day(sent.until, false)}`, sent.until && daysBetween(today, sent.until) <= 3 ? "pending" : "progress"];
  if (work) return work.status === "approval" ? ["Waiting for the Boss to approve", "progress"] : work.status === "approved" ? ["Approved, send it to the client", "gold"] : ["Quotation being prepared", "idle"];
  if (find(r, "declined")) return ["Client declined. Revise it or close the enquiry", "critical"];
  if (quiet >= QUIET) return [`Nothing recorded for ${quiet} days`, "pending"];
  return r.designing ? ["Design is under way", "progress"] : ["Take the brief and start the concept", "idle"];
}

export type QuoteHead = {
  id: string; revision: number; no: string; status: QuoteStatus; until: string | null; discount: number; sst: number; sstRate: number | null; terms: string | null; exclusions: string | null; note: string | null; subtotal: number; total: number; lines: number;
  preparedBy: string; preparedById: string; submittedById: string | null; approvedBy: string | null; approvedFor: string | null; approvedAt: string | null; submittedAt: string | null; sentOn: string | null; answeredOn: string | null; answeredBy: string | null; evidence: string | null; declineReason: string | null;
  lastNote: string | null; lastNoteBy: string | null; waits: boolean; version: string; createdOn: string;
};
export type QuoteLine = { id: string; area: string; trade: string; description: string; qty: number; unit: string; rate: number; amount: number };
export type QuoteStep = { id: string; action: keyof typeof QUOTE_ACTIONS; by: string; for: string | null; note: string | null; amount: number | null; at: string };
/** Expected margin before staff and overheads. SST is not the company's money, so it is left out. */
export function quoteMargin(lines: QuoteLine[], costs: Record<string, number>, q: Pick<QuoteHead, "discount">) {
  const price = sen(lines.reduce((a, l) => a + l.amount, 0) - q.discount), cost = sen(lines.reduce((a, l) => a + sen(l.qty * (costs[l.id] ?? 0)), 0)), missing = lines.filter((l) => costs[l.id] === undefined).length, margin = sen(price - cost);
  return { price, cost, missing, margin, pct: price > 0 ? Math.round((margin / price) * 1000) / 10 : null, below: lines.filter((l) => costs[l.id] !== undefined && costs[l.id] > l.rate).length };
}
/** Lines grouped by room or area, in the order they were typed. */
export function byArea<T extends { area: string }>(lines: T[]) { const m = new Map<string, T[]>(); for (const l of lines) m.set(l.area, [...(m.get(l.area) ?? []), l]); return [...m]; }

export const MAX_LINES = 300;
/** Excel puts quotes around a cell that holds a line break, a tab or a quote. */
function cells(text: string) {
  const out: string[][] = [[""]]; let quoted = false;
  for (let i = 0, t = text.replaceAll("\r\n", "\n"); i < t.length; i++) {
    const row = out.at(-1)!, ch = t[i], at = row.length - 1;
    if (quoted) { if (ch !== '"') row[at] += ch; else if (t[i + 1] === '"') { row[at] += ch; i++; } else quoted = false; }
    else if (ch === '"' && !row[at]) quoted = true; else if (ch === "\t") row.push(""); else if (ch === "\n") out.push([""]); else row[at] += ch;
  }
  return out;
}
/** Rows copied from Excel: area, trade, description, quantity, unit, rate, and cost per unit if it is there. An empty area or trade repeats the one above, as in most BOQs. */
export function parseBoq(text: string) {
  const rows: { area: string; trade: string; description: string; qty: string; unit: string; rate: string; cost: string }[] = [], bad: string[] = [], num = (s = "") => s.replace(/[,\s]/g, "").replace(/^RM/i, "");
  for (const [i, line] of cells(text).entries()) {
    const c = line.map((x) => x.trim()), last = rows.at(-1); if (!c.some(Boolean)) continue;
    if (i === 0 && /^(area|room)$/i.test(c[0] ?? "")) continue;
    const area = c[0] || last?.area || "", trade = c[1] || last?.trade || "", [, , description = "", q, unit = "", rate, cost = ""] = c;
    const problem = c.length < 6 ? "needs 6 columns" : !area || area.length > 80 ? "area is missing or too long" : trade.length < 2 || trade.length > 40 ? "trade is missing or too long" : description.length < 2 || description.length > 500 ? "description is missing or too long"
      : !/^\d{1,9}(\.\d{1,2})?$/.test(num(q)) || Number(num(q)) <= 0 ? `quantity "${q}" is not a number above zero` : !unit || unit.length > 20 ? "unit is missing or too long" : !/^\d{1,11}(\.\d{1,2})?$/.test(num(rate)) ? `rate "${rate}" is not an amount` : num(cost) && !/^\d{1,11}(\.\d{1,2})?$/.test(num(cost)) ? `cost "${cost}" is not an amount` : "";
    if (problem) bad.push(`Row ${i + 1}: ${problem}`); else rows.push({ area, trade, description, qty: num(q), unit, rate: num(rate), cost: num(cost) });
  }
  return { rows, bad };
}
/** For the message that goes with the PDF. */
export const quoteMessage = (company: string, client: string, project: string, q: Pick<QuoteHead, "no" | "total" | "until">) => `${client}, here is our quotation ${q.no} for ${project}: ${rm(q.total)}${q.until ? `, valid until ${day(q.until)}` : ""}. ${company}`;
