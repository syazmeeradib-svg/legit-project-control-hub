// Shared vocabulary. Values match the Postgres enums; labels are what people read.
export type Tone = "done" | "pending" | "critical" | "progress" | "idle" | "gold";

export const STAGES = {
  planning: "Planning", design_development: "Design development", design_approval: "Design approval",
  procurement: "Procurement", site_preparation: "Site preparation", construction: "Construction",
  installation: "Installation", rectification: "Rectification", handover: "Handover",
} as const;
export type Stage = keyof typeof STAGES;

export const STATUSES = { active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" } as const;
export type Status = keyof typeof STATUSES;

export const CATEGORIES = {
  residential: "Residential bungalow", condominium: "Condominium", commercial: "Commercial office",
  retail: "Retail interior", refurbishment: "Refurbishment",
} as const;
export type Category = keyof typeof CATEGORIES;

export const REGIONS = { klang_valley: "Klang Valley", southern: "Southern" } as const;
export const PRIORITIES = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" } as const;
export type Priority = keyof typeof PRIORITIES;
export const WORK_STATUS = { not_started: "Not started", in_progress: "In progress", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" } as const;
export type WorkStatus = keyof typeof WORK_STATUS;
export const WORK_CATEGORIES = { task: "General task", design: "Design", site_issue: "Site issue", procurement: "Procurement", client_approval: "Client approval", change_request: "Client change request", permit: "Permit or management approval" } as const;
export type WorkCategory = keyof typeof WORK_CATEGORIES;
/** One list for every "why is this waiting" and "why did this move" question. */
export const CAUSES = { client: "Client", design: "Design", material: "Material", contractor: "Contractor", building_management: "Building management or authority", weather: "Weather", internal_decision: "Internal decision", other: "Other" } as const;
export type Cause = keyof typeof CAUSES;
export const CHANGE_STATES = { requested: "Requested", priced: "Priced", approved: "Approved by client", rejected: "Rejected" } as const;
export type ChangeState = keyof typeof CHANGE_STATES;
export const METHODS = { bank_transfer: "Bank transfer", cheque: "Cheque", cash: "Cash", card: "Card", other: "Other" } as const;

/** The five layers of the dashboard's exploded unit, bottom to top. */
export const LAYERS = [
  { key: "design", label: "Design", stages: ["planning", "design_development", "design_approval"] },
  { key: "materials", label: "Procurement", stages: ["procurement"] },
  { key: "site", label: "Site works", stages: ["site_preparation", "construction"] },
  { key: "installation", label: "Installation", stages: ["installation"] },
  { key: "closing", label: "Handover", stages: ["rectification", "handover"] },
] as const satisfies readonly { key: string; label: string; stages: readonly Stage[] }[];

export type ProjectRow = {
  id: string; code: string; name: string; location: string; region: keyof typeof REGIONS; propertyType: string | null;
  category: Category | null; status: Status; stage: Stage; clientName: string; managerId: string | null; managerName: string | null;
  contractValue: number | null; start: string | null; target: string | null; completedOn: string | null; progress: number | null; planned: number | null;
  nextMilestone: string | null; nextMilestoneDue: string | null; openTasks: number; overdueTasks: number;
  delayDays: number; paymentsScheduled: number; paymentsReceived: number; isDemo: boolean;
  milestones: number; undated: number; verified: number | null; movedDays: number; locked: boolean; holdCause: Cause | null; holdNote: string | null; drawingsUrl: string | null; paymentsUndated: number; paymentsChanges: number; version: string;
  /** Latest due date among milestones not yet verified. Later than the target means the two do not agree. */
  lastOpenDue: string | null;
  salesId: string | null; salesName: string | null; salesPic: string | null;
  /** Percent per department, or null when there is nothing to measure yet. "Tracked" means the figure comes from that department's own records, not from the programme. */
  design: number | null; designTracked: boolean; procurement: number | null; procurementTracked: boolean; site: number | null;
  paymentOverdue: number; lateDeliveries: number;
};
export type WorkRow = {
  id: string; title: string; category: WorkCategory; projectCode: string; projectName: string; assigneeId: string | null; assignee: string | null;
  start: string | null; due: string | null; priority: Priority; status: WorkStatus; milestoneId: string | null; milestone: string | null; description: string | null; location: string;
  waitingFor: Cause | null; outside: string | null; changeState: ChangeState | null; changeAmount: number | null; approvedBy: string | null; approvedOn: string | null; evidence: string | null; version: string;
  projectStatus: Status; reversedOn: string | null; reverseReason: string | null;
};
export type PaymentRow = { id: string; title: string; projectCode: string; projectName: string; due: string | null; amount: number; received: number };
export type AlertRow = { key: string; tone: Tone; kind: string; text: string; href: string };
export type ActivityRow = { id: string; actor: string; summary: string; action: string; at: string; projectCode: string | null };
export type NoticeRow = { id: string; kind: string; title: string; at: string; read: boolean; projectCode: string | null; ref?: string | null };

export type DashboardData = {
  today: string;
  attention: { label: string; n: number; href: string; hot: boolean }[];
  projects: ProjectRow[];
  deadlines: WorkRow[];
  /** The 30 most serious. alertsTotal is the true number. */
  alerts: AlertRow[]; alertsTotal: number;
  activity: ActivityRow[];
  stats: {
    active: number; started: number; delayed: number; dueSoon: number; overdue: number; dueByDay: number[];
    undated: number; design: number; designLate: number; siteIssues: number; siteUrgent: number; procurement: number; procurementLate: number;
    paymentUndated: number; paymentDue: number; paymentOverdue: number; paymentScheduled: number; paymentReceived: number;
  };
};

/** True only when every milestone has a date. Without that nobody can say a project is on programme. */
export const isDated = (p: Pick<ProjectRow, "milestones" | "undated">) => p.milestones > 0 && p.undated === 0;
/** Rounds to the sen like the database: half a sen goes away from zero, and 0.5 x 1.15 is exactly half. */
export const sen = (n: number) => (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toFixed(6)))) / 100;
export const projectTone = (p: Pick<ProjectRow, "status" | "delayDays">): Tone =>
  p.status === "completed" ? "done" : p.status !== "active" ? "idle" : p.delayDays > 0 ? "critical" : "progress";
/** Nothing is late yet, but a milestone is planned after the day we promised to finish. */
export const pastTarget = (p: ProjectRow) => p.status === "active" && p.delayDays === 0 && isDated(p) && !!p.target && !!p.lastOpenDue && p.lastOpenDue > p.target;
export const HEALTH = { on_track: "On track", at_risk: "At risk", delayed: "Delayed", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" } as const;
export type Health = keyof typeof HEALTH;
/** One rule for every page. Delayed is about dates only. At risk lists what could delay it next. */
export function health(p: ProjectRow): { key: Health; tone: Tone; why: string[] } {
  if (p.status !== "active") return { key: p.status, tone: p.status === "completed" ? "done" : "idle", why: p.status === "on_hold" && p.holdCause ? [`Waiting for ${CAUSES[p.holdCause].toLowerCase()}`] : [] };
  const why = [pastTarget(p) && "Milestone after target", !isDated(p) && "Dates not set", p.planned !== null && p.progress !== null && p.planned - p.progress >= 10 && `${p.planned - p.progress} points behind plan`,
    p.lateDeliveries > 0 && `${p.lateDeliveries} late deliver${p.lateDeliveries > 1 ? "ies" : "y"}`, p.paymentOverdue > 0 && "Client payment overdue"].filter((x): x is string => !!x);
  if (p.delayDays > 0) return { key: "delayed", tone: "critical", why: [`${p.delayDays} day${p.delayDays > 1 ? "s" : ""} behind`, ...why] };
  return why.length ? { key: "at_risk", tone: "pending", why } : { key: "on_track", tone: "done", why };
}
export const projectLabel = (p: Pick<ProjectRow, "status" | "stage">) => (p.status === "active" ? STAGES[p.stage] : STATUSES[p.status]);

export const workTone = (w: Pick<WorkRow, "status" | "due">, today: string): Tone =>
  w.status === "completed" ? "done" : w.status === "cancelled" ? "idle" : w.due && w.due < today ? "critical"
  : w.status === "in_progress" ? "progress" : w.status === "on_hold" ? "pending" : "idle";
export const workLabel = (w: Pick<WorkRow, "status" | "due">, today: string) =>
  w.due && w.due < today && w.status !== "completed" && w.status !== "cancelled" ? "Overdue" : WORK_STATUS[w.status];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const day = (d: string | null, withYear = true) => {
  if (!d) return "Not set";
  const [y, m, dd] = d.split("-");
  return `${Number(dd)} ${MONTHS[Number(m) - 1]}${withYear ? ` ${y}` : ""}`;
};
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
export const dueText = (due: string | null, today: string) => {
  if (!due) return "No date";
  const n = daysBetween(today, due);
  return n < -1 ? `${-n} days late` : n === -1 ? "1 day late" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`;
};
export const rm = (n: number) => `RM${n.toLocaleString("en-MY", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: n % 1 ? 2 : 0 })}`;
export const rmShort = (n: number) =>
  n >= 1e6 ? `RM${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `RM${(n / 1e3).toFixed(0)}k` : rm(n);
/** Timestamps in Malaysia time, identical on server and browser. */
export const when = (iso: string) => {
  const d = new Date(Date.parse(iso) + 8 * 3600e3);
  const h = d.getUTCHours();
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
export const initials = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Design ------------------------------------------------------------------------------------------------
export const PHASES = { design: "Design", procurement: "Procurement", site: "Site" } as const;
export type Phase = keyof typeof PHASES;
export type DesignStage = { code: string; name: string; short: string; output: string | null; inScope: boolean; status: WorkStatus; due: string | null; done: string | null };
export type DesignRow = {
  id: string; code: string; name: string; clientName: string; projectStatus: Status; leadId: string | null; lead: string | null; status: WorkStatus; start: string | null; due: string | null; progress: number;
  /** The stage being worked on, or the next one to start. Null once everything is done. */
  stage: string | null; stageCode: string | null; stageDue: string | null; tasks: number; tasksLate: number;
};
export type Designer = { id: string; name: string; title: string | null; pic: string | null; capacity: number };
/** Load is the number of running designs against the number this person can carry at once. */
export const load = (jobs: number, capacity: number) => Math.round((jobs / capacity) * 100);
export const LOADS = { available: ["Available", "done"], balanced: ["Balanced", "progress"], full: ["Full", "pending"], overloaded: ["Overloaded", "critical"] } as const satisfies Record<string, readonly [string, Tone]>;
export const loadKey = (pct: number): keyof typeof LOADS => (pct > 100 ? "overloaded" : pct >= 85 ? "full" : pct >= 50 ? "balanced" : "available");
export const isRunning = (d: Pick<DesignRow, "status" | "projectStatus">) => d.projectStatus === "active" && d.status !== "completed" && d.status !== "cancelled" && d.status !== "on_hold";
export type Company = { name: string; product: string; legalName: string | null; registrationNo: string | null; phone: string | null; email: string | null; address: string | null; prefix: string; version: string };

// Costs ------------------------------------------------------------------------------------------------
/** Names only, to group the budget. Not a rate library and not company policy. */
export const TRADES = ["Preliminaries", "Demolition and hacking", "Wet works", "Ceiling and partition", "Electrical", "Plumbing", "Air-conditioning", "Fire protection", "Flooring", "Painting and wall finishes", "Carpentry", "Countertop and stone", "Glass and metal", "Doors and hardware", "Loose furniture", "Lighting", "Curtain and soft furnishing", "Design and submission", "Transport and disposal", "Other"] as const;
export const UNITS = ["lot", "nos", "sqft", "ft run", "m2", "m run", "set", "point", "sheet", "trip", "day", "month"] as const;
export const PO_KINDS = { supply: "Supply of goods", subcontract: "Subcontract work", direct: "Already bought" } as const;
export type PoKind = keyof typeof PO_KINDS;
export const SUPPLIER_KINDS = { supplier: "Supplier", subcontractor: "Subcontractor" } as const;
export type PoState = "draft" | "waiting" | "late" | "part" | "delivered" | "ongoing" | "closed" | "cancelled";
export const PO_STATES: Record<PoState, [label: string, tone: Tone]> = {
  draft: ["Draft", "idle"], waiting: ["Ordered", "progress"], late: ["Late", "critical"], part: ["Part delivered", "pending"],
  delivered: ["Delivered", "done"], ongoing: ["Work ongoing", "progress"], closed: ["Closed", "done"], cancelled: ["Cancelled", "idle"],
};
export type PurchaseItem = { id: string; poId: string; description: string; qty: number; unit: string; accepted: number; rejected: number };
export type PurchaseRow = {
  id: string; no: string | null; kind: PoKind; status: "draft" | "issued" | "closed" | "cancelled"; projectCode: string; projectName: string; projectActive: boolean;
  supplierId: string; supplier: string; expected: string | null; taskId: string | null; task: string | null; milestone: string | null; milestoneDue: string | null; receiptRef: string | null; notes: string | null; overReason: string | null; cancelReason: string | null;
  issuedOn: string | null; issuedBy: string | null; createdBy: string; version: string; items: PurchaseItem[]; total: number | null;
};
/** Part delivered, delivered and late are worked out, never typed. */
export const poState = (o: Pick<PurchaseRow, "status" | "kind" | "expected" | "items">, today: string): PoState => {
  if (o.status !== "issued") return o.status === "closed" ? "closed" : o.status;
  if (o.kind === "supply" && o.items.length && o.items.every((i) => i.accepted >= i.qty)) return "delivered";
  if (o.expected && o.expected < today) return "late";
  if (o.kind !== "supply") return "ongoing";
  return o.items.some((i) => i.accepted > 0) ? "part" : "waiting";
};
export type ProjectCost = {
  code: string; name: string; status: Status; stage: Stage; contract: number | null; sst: number | null; quotationRef: string | null; quotationDate: string | null; locked: boolean;
  changes: number; revenue: number | null; lines: number; original: number | null; budget: number | null; committed: number; forecast: number | null; overLines: number; provisionalOpen: number; margin: number | null; marginPct: number | null;
};
export type BudgetLine = {
  id: string; trade: string; description: string; qty: number; unit: string; unitCost: number; amount: number; provisional: boolean; done: boolean; changeId: string | null; change: string | null; changeApproved: boolean;
  original: number | null; reason: string | null; budget: number; committed: number; forecast: number; version: string;
};
export type PoLine = { id: string; budgetLineId: string; budgetLine: string; description: string; qty: number; unit: string; unitPrice: number; tax: number; total: number; adjustment: boolean; reason: string | null; accepted: number; committed: number };
export type DeliveryRow = { id: string; lineId: string; item: string; unit: string; on: string; doNo: string | null; accepted: number; rejected: number; remark: string | null; by: string; byId: string; voidedBy: string | null; voidReason: string | null };
export type Supplier = { id: string; name: string; kind: keyof typeof SUPPLIER_KINDS; contact: string | null; phone: string | null; email: string | null; terms: string | null; active: boolean; orders: number; version: string };
/** Quantities without trailing zeros: 12, 12.5 */
export const qty = (n: number) => n.toLocaleString("en-MY", { maximumFractionDigits: 2 });

/** Reads rows pasted from Excel: trade, description, quantity, unit, unit cost. Reports the first problem on each bad row. */
export function parseBudget(text: string): { rows: { trade: string; description: string; qty: string; unit: string; cost: string }[]; bad: string[] } {
  const rows = [], bad: string[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const c = line.split("\t").map((x) => x.trim().replace(/^"|"$/g, ""));
    if (i === 0 && /^trade$/i.test(c[0] ?? "")) continue;
    const num = (s = "") => s.replace(/[,\s]/g, "").replace(/^RM/i, ""), [trade = "", description = "", q, unit = "", cost] = c;
    const problem = c.length < 5 ? "needs 5 columns" : trade.length < 2 || trade.length > 40 ? "trade is missing or too long" : description.length < 2 || description.length > 200 ? "description is missing or too long"
      : !/^\d{1,9}(\.\d{1,2})?$/.test(num(q)) || Number(num(q)) <= 0 ? `quantity "${q}" is not a number above zero` : !unit || unit.length > 20 ? "unit is missing or too long" : !/^\d{1,11}(\.\d{1,2})?$/.test(num(cost)) ? `unit cost "${cost}" is not an amount` : "";
    if (problem) bad.push(`Row ${i + 1}: ${problem}`); else rows.push({ trade, description, qty: num(q), unit, cost: num(cost) });
  }
  return { rows, bad };
}

/** RM amounts stay as decimal strings all the way to numeric(14,2). Commas only where thousands go, so 1,5 is refused instead of read as 15. */
export const money = (s: string) => {
  const v = s.replace(/\s/g, "").replace(/^RM/i, "");
  return /^(\d{1,12}|\d{1,3}(,\d{3}){1,3})(\.\d{1,2})?$/.test(v) ? v.replaceAll(",", "") : null;
};
/** A real calendar day in this century: 30 February and the year 0207 are refused. */
export const isDate = (s: string) => { const d = /^20\d{2}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null; return !!d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };

// Purchase approval ----------------------------------------------------------------------------------
export type ReqStatus = "open" | "review" | "approval" | "approved" | "ordered" | "rejected" | "cancelled";
export const REQ_STATES: Record<ReqStatus, [label: string, tone: Tone]> = { open: ["Getting quotations", "pending"], review: ["With Finance", "progress"], approval: ["With the Boss", "progress"], approved: ["Approved, to order", "gold"], ordered: ["Ordered", "done"], rejected: ["Not approved", "critical"], cancelled: ["Cancelled", "idle"] };
export type RequestRow = {
  id: string; no: string; title: string; kind: PoKind; status: ReqStatus; increase: boolean; projectCode: string; projectName: string; neededBy: string | null; items: string; at: string;
  taskId: string | null; requestedBy: string; requestedById: string; approvedBy: string | null; approvedFor: string | null; lastNote: string | null; lastNoteBy: string | null; orderId: string | null; waits: boolean; quotes: number; supplier: string | null; amount: number | null;
};
export type RequestLine = { id: string; description: string; qty: number; unit: string; budgetLineId: string | null };
export type Quote = { id: string; supplierId: string; supplier: string; ref: string | null; on: string | null; deliver: string | null; terms: string | null; note: string | null; version: string; total: number; prices: Record<string, { price: number; tax: number }> };
export const DECISIONS = { recommended: "Recommended", reviewed: "Reviewed", approved: "Approved", sent_back: "Sent back", rejected: "Not approved", taken_back: "Taken back", cancelled: "Cancelled", ordered: "Ordered" } as const;
export type Decision = { id: string; action: keyof typeof DECISIONS; by: string; for: string | null; note: string | null; amount: number | null; at: string };
export type RequestDetail = RequestRow & {
  version: string; note: string | null; task: string | null; quoteId: string | null; reason: string | null; overReason: string | null; how: "boss" | "cover" | "limit" | null; orderNo: string | null; increaseOf: string | null; increaseNo: string | null;
  recommendedBy: string | null; recommendedById: string | null; recommendedAt: string | null; reviewedBy: string | null; reviewedById: string | null; reviewedAt: string | null; approvedAt: string | null;
};
/** Where the money of a request goes: the budget line, what is committed, and what other requests on their way will add. */
export type Charge = { id: string; trade: string; description: string; budget: number; committed: number; pending: number };
export type ReturnRow = { id: string; status: "reported" | "returned" | "closed"; arrived: boolean; orderId: string; orderNo: string | null; supplier: string; projectCode: string; projectName: string; item: string; unit: string; qty: number; problem: string; by: string; on: string; returnedOn: string | null; ref: string | null; outcome: "replaced" | "credited" | null; closeNote: string | null; closedBy: string | null };
export const returnState = (r: Pick<ReturnRow, "status" | "arrived" | "outcome">): [label: string, tone: Tone] => r.status === "closed" ? [r.outcome === "credited" ? "Closed, credited" : "Closed, replaced", "done"] : r.arrived ? ["Replacement received", "gold"] : r.status === "returned" ? ["Replacement pending", "progress"] : ["Defect reported", "critical"];
/** The other quotations beside the chosen one, in one line for whoever reviews or approves. */
export function compareQuotes(quotes: Pick<Quote, "id" | "total" | "supplier">[], chosen: string | null) {
  const pick = quotes.find((q) => q.id === chosen); if (!pick) return null;
  const low = quotes.reduce((a, q) => (q.total < a.total ? q : a), pick), more = sen(pick.total - low.total);
  return { count: quotes.length, more, text: quotes.length === 1 ? "Only one quotation" : more > 0 ? `${rm(more)} more than the lowest, ${low.supplier}` : `Lowest of ${quotes.length} quotations`, low: low.supplier };
}
