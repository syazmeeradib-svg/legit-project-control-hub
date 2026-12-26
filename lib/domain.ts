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
};
export type WorkRow = {
  id: string; title: string; category: WorkCategory; projectCode: string; projectName: string; assigneeId: string | null; assignee: string | null;
  start: string | null; due: string | null; priority: Priority; status: WorkStatus; milestoneId: string | null; milestone: string | null; description: string | null; location: string;
  waitingFor: Cause | null; outside: string | null; changeState: ChangeState | null; changeAmount: number | null; approvedBy: string | null; approvedOn: string | null; evidence: string | null; version: string;
};
export type PaymentRow = { id: string; title: string; projectCode: string; projectName: string; due: string | null; amount: number; received: number };
export type AlertRow = { key: string; tone: Tone; kind: string; text: string; href: string };
export type ActivityRow = { id: string; actor: string; summary: string; action: string; at: string; projectCode: string | null };
export type NoticeRow = { id: string; kind: string; title: string; at: string; read: boolean; projectCode: string | null };

export type DashboardData = {
  today: string;
  projects: ProjectRow[];
  deadlines: WorkRow[];
  alerts: AlertRow[];
  activity: ActivityRow[];
  stats: {
    active: number; started: number; delayed: number; dueSoon: number; overdue: number; dueByDay: number[];
    undated: number; design: number; designLate: number; siteIssues: number; siteUrgent: number; procurement: number; procurementLate: number;
    paymentUndated: number; paymentDue: number; paymentOverdue: number; paymentScheduled: number; paymentReceived: number;
  };
};

/** True only when every milestone has a date. Without that nobody can say a project is on programme. */
export const isDated = (p: Pick<ProjectRow, "milestones" | "undated">) => p.milestones > 0 && p.undated === 0;
export const sen = (n: number) => Math.round(n * 100) / 100;
export const projectTone = (p: Pick<ProjectRow, "status" | "delayDays">): Tone =>
  p.status === "completed" ? "done" : p.status !== "active" ? "idle" : p.delayDays > 0 ? "critical" : "progress";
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
