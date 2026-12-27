import "server-only";
import { cache } from "react";
import { asUser, ownerSql, type Tx } from "./db";
import { isDemoWorkspace, requireUser } from "./auth";
import { day, daysBetween, isDated, rm, STAGES, STEPS, when, type ActivityRow, type AlertRow, type Cause, type Company, type DashboardData, type NoticeRow, type PaymentRow, type Phase, type ProjectRow, type WorkCategory, type WorkRow } from "./domain";

/** The company this installation belongs to. Read before sign-in too, for the name on the login page. */
export const getCompany = cache(async (): Promise<Company> => {
  const [c] = await ownerSql()<Company[]>`select c.display_name as name, c.product_name as product, c.legal_name as "legalName", c.registration_no as "registrationNo", c.phone, c.email, c.address, c.project_prefix as prefix, ${version(ownerSql() as unknown as Tx, "c")} as version from company_profile c`;
  return c;
});

/** Runs reads as the signed-in person, in the workspace they are viewing. */
export async function scoped<T>(run: (sql: Tx, demo: boolean, userId: string) => Promise<T>) {
  const user = await requireUser();
  const demo = await isDemoWorkspace();
  return asUser(user.id, (sql) => run(sql, demo, user.id));
}

/** Microsecond timestamp sent with every edit form. If the record moved on in the meantime, the save is refused. */
export const version = (sql: Tx, alias: string) => sql`to_char(${sql(alias)}.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
/** Days later than agreed: the furthest milestone, or the target itself if that moved further since the programme was locked. */
const movedDays = (sql: Tx) => sql`greatest(o.moved_days, o.target_date - (select v.old_target from target_moves v where v.project_id = o.id order by v.id limit 1))`;
const projectColumns = (sql: Tx) => sql`
  o.id, o.project_code as code, o.name, o.site_location as location, o.region, o.property_type as "propertyType", o.category, o.status, o.stage,
  o.client_name as "clientName", o.project_manager_id as "managerId", o.project_manager_name as "managerName",
  o.contract_value::float8 as "contractValue", o.kickoff_date as start, o.target_date as target, o.completed_on as "completedOn", o.progress, o.planned_progress as planned,
  o.next_milestone as "nextMilestone", o.next_milestone_due as "nextMilestoneDue", o.open_tasks as "openTasks", o.overdue_tasks as "overdueTasks",
  o.delay_days as "delayDays", o.payments_scheduled::float8 as "paymentsScheduled", o.payments_received::float8 as "paymentsReceived", o.is_demo as "isDemo",
  base.lost_reason is not null as lost, o.milestones, o.undated, o.verified_progress as verified, ${movedDays(sql)} as "movedDays",
  (select max(l.due_date) from project_milestones l where l.project_id = o.id and l.kind = 'programme' and l.completed_on is null) as "lastOpenDue", o.programme_locked_at is not null as locked, o.hold_cause as "holdCause", o.hold_note as "holdNote",
  o.drawings_url as "drawingsUrl", o.payments_undated as "paymentsUndated", o.payments_changes::float8 as "paymentsChanges", ${version(sql, "o")} as version,
  sales.id as "salesId", sales.full_name as "salesName", sales.avatar as "salesPic", g.design, g.design_tracked as "designTracked", g.procurement, g.procurement_tracked as "procurementTracked", g.site,
  g.payment_overdue::float8 as "paymentOverdue", g.late_deliveries as "lateDeliveries"`;
const projectFrom = (sql: Tx, demo: boolean) => sql`from project_overview o join app.project_signals(${demo}) g on g.project_id = o.id
  join projects base on base.id = o.id left join employees sales on sales.id = base.client_contact_id`;

const workColumns = (sql: Tx) => sql`
  t.id, t.title, t.category, p.project_code as "projectCode", p.name as "projectName", t.assignee_id as "assigneeId", e.full_name as assignee,
  t.start_date as start, t.due_date as due, t.priority, t.status, t.milestone_id as "milestoneId", m.title as milestone, t.description, p.site_location as location,
  t.waiting_for as "waitingFor", t.outside_company as outside, t.change_state as "changeState", t.change_amount::float8 as "changeAmount", t.approved_by_client as "approvedBy", t.approved_on as "approvedOn",
  t.approval_evidence as evidence, ${version(sql, "t")} as version, p.status as "projectStatus",
  (t.reversed_at at time zone 'Asia/Kuala_Lumpur')::date as "reversedOn", t.reverse_reason as "reverseReason"`;
const workFrom = (sql: Tx) => sql`
  from project_tasks t join projects p on p.id = t.project_id
  left join employees e on e.id = t.assignee_id left join project_milestones m on m.id = t.milestone_id`;

export const projects = (sql: Tx, demo: boolean) => sql<ProjectRow[]>`
  select ${projectColumns(sql)} ${projectFrom(sql, demo)} where o.is_demo = ${demo}
  order by (o.status = 'active') desc, o.delay_days desc, o.target_date nulls last`;

const activity = (sql: Tx, demo: boolean, projectId: string | null, limit: number) => sql<ActivityRow[]>`
  select a.id::text, e.full_name as actor, a.summary, a.action, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, p.project_code as "projectCode"
  from activity_log a join employees e on e.id = a.actor_id join projects p on p.id = a.project_id
  where p.is_demo = ${demo} and (${projectId}::uuid is null or p.id = ${projectId}) order by a.created_at desc, a.id desc limit ${limit}`;

const payments = (sql: Tx, demo: boolean) => sql<PaymentRow[]>`
  select m.id, m.title, p.project_code as "projectCode", p.name as "projectName", m.due_date as due, m.amount_due::float8 as amount, m.amount_received::float8 as received, i.invoice_no as invoice, i.id as "invoiceId"
  from project_milestones m join projects p on p.id = m.project_id left join client_invoices i on i.milestone_id = m.id and i.status = 'issued'
  where m.kind = 'payment' and p.is_demo = ${demo} and p.status <> 'cancelled' and m.reversed_at is null and m.amount_received < m.amount_due order by m.due_date nulls last`;

export const getProjects = () => scoped((sql, demo) => projects(sql, demo));
export const getPayments = () => scoped((sql, demo) => payments(sql, demo));
export const getToday = () => scoped(async (sql) => (await sql`select app.today() as today`)[0].today as string);

export const getDashboard = () => scoped(async (sql, demo): Promise<DashboardData> => {
  const [{ today }] = await sql`select app.today() as today`;
  const list = (await projects(sql, demo)).filter((p) => p.status !== "proposal" && !p.lost); // enquiries are on the Sales page
  const open = [...(await sql<WorkRow[]>`select ${workColumns(sql)} ${workFrom(sql)}
    where p.is_demo = ${demo} and p.status in ('active','proposal') and t.status not in ('completed','cancelled') order by t.due_date nulls last, t.priority desc`)];
  const pay = [...(await payments(sql, demo))];
  const recent = [...(await activity(sql, demo, null, 8))];

  // Goods ordered and not all here by their date. The linked work item would say the same thing twice, so it is left out below.
  const lateOrders = [...(await sql<{ id: string; no: string; supplier: string; projectName: string; expected: string; taskId: string | null }[]>`
    select o.id, o.po_no as no, s.name as supplier, p.name as "projectName", o.expected_on as expected, o.task_id as "taskId" from purchase_orders o join projects p on p.id = o.project_id join suppliers s on s.id = o.supplier_id
    where p.is_demo = ${demo} and p.status = 'active' and o.status = 'issued' and o.kind = 'supply' and o.expected_on < ${today}
      and o.id in (select i.po_id from app.purchase_items(${demo}) i where i.accepted < i.qty) order by o.expected_on`)], ordered = new Set(lateOrders.map((o) => o.taskId));

  const waits = [...(await sql<{ id: string; title: string; projectName: string; status: string; needed: string | null }[]>`select r.id, r.title, p.name as "projectName", r.status, r.needed_by as needed from purchase_requests r join projects p on p.id = r.project_id where r.id in (select app.purchase_inbox(${demo})) order by r.needed_by nulls last`)];

  // Quotations: my next step, and prices that ran out without an answer. Row-level security leaves both empty for people who may not see prices.
  const quotes = [...(await sql<{ id: string; code: string; name: string; status: string; until: string | null; mine: boolean }[]>`select q.id, p.project_code as code, p.name, q.status, q.valid_until as until, q.id in (select app.client_quote_inbox(${demo})) as mine from client_quotes q join projects p on p.id = q.project_id
    where q.is_demo = ${demo} and q.status in ('draft', 'approval', 'approved', 'sent') and p.status <> 'cancelled'`)].filter((q) => q.mine || (q.status === "sent" && q.until && q.until < today));

  const bills = [...(await sql<{ id: string; no: string; supplier: string; projectName: string; mismatch: string }[]>`select b.id, b.bill_no as no, s.name as supplier, p.name as "projectName", b.mismatch from supplier_bills b join suppliers s on s.id = b.supplier_id join projects p on p.id = b.project_id where b.id in (select app.bill_inbox(${demo})) order by b.created_at`)];

  const steps = [...(await sql<{ id: string; trade: string; step: keyof typeof STEPS; due: string; code: string; name: string }[]>`select distinct on (c.id) c.id, c.trade, x.step, x.due_on as due, p.project_code as code, p.name from contractor_dates x join site_contractors c on c.id = x.contractor_id join projects p on p.id = x.project_id
    where p.is_demo = ${demo} and p.status = 'active' and x.in_scope and x.done_on is null and x.due_on < ${today} order by c.id, x.sort`)];
  const defects = [...(await sql<{ id: string; title: string; major: boolean; status: string; due: string | null; code: string; name: string }[]>`select d.id, d.title, d.major, d.status, d.due_on as due, p.project_code as code, p.name from defects d join projects p on p.id = d.project_id where p.is_demo = ${demo} and p.status <> 'cancelled' and d.status in ('open', 'fixed') order by d.major desc, d.due_on nulls last`)];

  const late = (d: string | null) => !!d && d < today, badDefect = (d: (typeof defects)[number]) => d.major || (d.status === "open" && late(d.due));
  const activeProjects = list.filter((p) => p.status === "active");
  const of = (c: WorkCategory) => open.filter((w) => w.category === c);
  // Money stays owed after a project is finished or put on hold, so only cancelled projects drop out.
  const billed = list.filter((p) => p.status !== "cancelled");

  const alerts: AlertRow[] = [
    ...activeProjects.filter((p) => p.delayDays > 0).map((p): AlertRow => ({ key: `d${p.id}`, tone: "critical", kind: "Delayed", text: `${p.name}, ${p.delayDays} day${p.delayDays > 1 ? "s" : ""} behind at ${STAGES[p.stage].toLowerCase()}`, href: `/projects/${p.code}` })),
    ...pay.filter((p) => late(p.due)).map((p): AlertRow => ({ key: `y${p.id}`, tone: "critical", kind: "Payment overdue", text: `${p.projectName}, ${rm(p.amount - p.received)} since ${day(p.due, false)}`, href: `/projects/${p.projectCode}#payments` })),
    ...activeProjects.filter((p) => p.delayDays === 0 && !isDated(p)).map((p): AlertRow => ({ key: `n${p.id}`, tone: "pending", kind: "Dates not set", text: `${p.name}, ${p.milestones ? `${p.undated} of ${p.milestones} milestones have no date` : "no milestones yet"}`, href: `/projects/${p.code}#programme` })),
    ...of("change_request").map((w): AlertRow => ({ key: `r${w.id}`, tone: late(w.due) ? "critical" : "pending", kind: `Client change, ${w.changeState}`, text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...of("permit").map((w): AlertRow => ({ key: `m${w.id}`, tone: late(w.due) ? "critical" : "pending", kind: "Permit", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...waits.map((r): AlertRow => ({ key: `q${r.id}`, tone: late(r.needed) ? "critical" : "pending", kind: { open: "Quotations needed", review: "For your review", approval: "For your approval" }[r.status] ?? "Ready to order", text: `${r.title}, ${r.projectName}`, href: `/procurement/requests/${r.id}` })),
    ...bills.map((b): AlertRow => ({ key: `b${b.id}`, tone: "pending", kind: "Bill to approve", text: `${b.no} from ${b.supplier}, ${b.projectName}. ${b.mismatch}`, href: "/bills" })),
    ...quotes.map((q): AlertRow => ({ key: `z${q.id}`, tone: q.mine ? "pending" : "critical", kind: q.mine ? { approval: "Quotation to approve", approved: "Quotation to send" }[q.status] ?? "Quotation sent back" : "Quotation expired", text: q.mine ? q.name : `${q.name}, no answer since ${day(q.until, false)}`, href: `/sales/${q.code}` })),
    ...lateOrders.map((o): AlertRow => ({ key: `o${o.id}`, tone: "critical", kind: "Delivery late", text: `${o.no} from ${o.supplier}, ${o.projectName}, expected ${day(o.expected, false)}`, href: `/procurement/${o.id}` })),
    ...of("procurement").filter((w) => late(w.due) && !ordered.has(w.id)).map((w): AlertRow => ({ key: `p${w.id}`, tone: "critical", kind: "Material late", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...steps.map((c): AlertRow => ({ key: `k${c.id}`, tone: "critical", kind: "Contractor late", text: `${c.trade}, ${STEPS[c.step].toLowerCase()} was due ${day(c.due, false)}, ${c.name}`, href: `/projects/${c.code}/site#${c.id}` })),
    ...defects.filter(badDefect).map((d): AlertRow => ({ key: `f${d.id}`, tone: "critical", kind: d.major ? "Major defect" : "Defect late", text: `${d.title}, ${d.name}`, href: `/projects/${d.code}/site?defect=${d.id}#defects` })),
    ...of("client_approval").map((w): AlertRow => ({ key: `c${w.id}`, tone: "pending", kind: "Client approval", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...of("site_issue").map((w): AlertRow => ({ key: `s${w.id}`, tone: late(w.due) ? "critical" : "pending", kind: "Site issue", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...open.filter((w) => late(w.due) && (w.category === "task" || w.category === "design")).map((w): AlertRow => ({ key: `t${w.id}`, tone: "critical", kind: "Overdue task", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
    ...pay.filter((p) => p.due && !late(p.due) && daysBetween(today, p.due) <= 14).map((p): AlertRow => ({ key: `u${p.id}`, tone: "progress", kind: "Payment coming up", text: `${p.projectName}, ${rm(p.amount - p.received)} due ${day(p.due, false)}`, href: `/projects/${p.projectCode}#payments` })),
  ];
  const rank = { critical: 0, pending: 1, progress: 2, done: 3, idle: 3, gold: 3 };
  alerts.sort((a, b) => rank[a.tone] - rank[b.tone]);

  const dueByDay = Array.from({ length: 7 }, (_, i) => open.filter((w) => w.due && daysBetween(today, w.due) === i).length);
  const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    today, attention: [
      { label: "Site issues", n: of("site_issue").length, href: "/site?tab=issues", hot: of("site_issue").some((w) => w.priority === "urgent" || late(w.due)) },
      { label: "Open defects", n: defects.length, href: "/site?tab=defects", hot: defects.some(badDefect) },
      { label: "Design items", n: of("design").length, href: "/design?tab=items", hot: of("design").some((w) => late(w.due)) },
      { label: "Purchases waiting for you", n: waits.length, href: "/procurement?show=mine", hot: waits.some((r) => late(r.needed)) },
      { label: "Quotations waiting for you", n: quotes.filter((q) => q.mine).length, href: "/sales", hot: quotes.some((q) => q.mine && q.status === "approval") },
      { label: "Late deliveries", n: lateOrders.length, href: "/procurement?tab=orders", hot: lateOrders.length > 0 },
      { label: "Client approvals", n: of("client_approval").length, href: "/work?type=client_approval", hot: of("client_approval").some((w) => late(w.due)) },
      { label: "Client changes", n: of("change_request").length, href: "/work?type=change_request", hot: of("change_request").some((w) => late(w.due)) },
      { label: "Overdue payments", n: pay.filter((p) => late(p.due)).length, href: "/payments", hot: pay.some((p) => late(p.due)) },
    ],
    projects: list, deadlines: open.filter((w) => w.due).slice(0, 8), alerts: alerts.slice(0, 30), alertsTotal: alerts.length, activity: recent,
    stats: {
      active: activeProjects.length, started: activeProjects.filter((p) => p.start && p.start <= today).length, delayed: activeProjects.filter((p) => p.delayDays > 0).length,
      dueSoon: dueByDay.reduce((a, b) => a + b, 0), overdue: open.filter((w) => late(w.due)).length, dueByDay,
      undated: activeProjects.filter((p) => p.delayDays === 0 && !isDated(p)).length, design: of("design").length, designLate: of("design").filter((w) => late(w.due)).length,
      siteIssues: of("site_issue").length, siteUrgent: of("site_issue").filter((w) => w.priority === "urgent" || late(w.due)).length,
      procurement: of("procurement").length, procurementLate: of("procurement").filter((w) => late(w.due)).length,
      paymentUndated: pay.filter((p) => !p.due).length, paymentDue: sum(pay.map((p) => p.amount - p.received)), paymentOverdue: sum(pay.filter((p) => late(p.due)).map((p) => p.amount - p.received)),
      paymentScheduled: sum(billed.map((p) => p.paymentsScheduled)), paymentReceived: sum(billed.map((p) => p.paymentsReceived)),
    },
  };
});

/** Work on closed projects is left out. An item on a project that is on hold stays, marked by projectStatus. */
const workWhere = (sql: Tx, demo: boolean, category: WorkCategory | undefined, onlyOpen: boolean) => sql`where p.is_demo = ${demo} and p.status in ('active','proposal','on_hold')
  and (${category ?? null}::text is null or t.category::text = ${category ?? null}) and (not ${onlyOpen} or t.status not in ('completed','cancelled'))`;
const workRows = async (sql: Tx, demo: boolean, category?: WorkCategory, onlyOpen = true) => [...(await sql<WorkRow[]>`
  select ${workColumns(sql)} ${workFrom(sql)} ${workWhere(sql, demo, category, onlyOpen)} order by t.due_date nulls last, t.id limit 300`)];
export const getWork = (category?: WorkCategory, onlyOpen = true) => scoped((sql, demo) => workRows(sql, demo, category, onlyOpen));
/** The first 300 open items, and how many there really are. */
export const getWorkPage = (category?: WorkCategory) => scoped(async (sql, demo): Promise<{ rows: WorkRow[]; total: number }> => {
  const [{ total }] = await sql`select count(*)::int as total from project_tasks t join projects p on p.id = t.project_id ${workWhere(sql, demo, category, true)}`;
  return { rows: await workRows(sql, demo, category), total };
});

export type Milestone = { id: string; kind: "programme" | "payment"; phase: Phase | null; title: string; weight: number; start: string | null; due: string | null; completedOn: string | null; verifiedBy: string | null; selfVerified: boolean; amount: number | null; received: number | null; tasks: number; tasksDone: number; baseline: string | null; changeId: string | null; retention: 1 | 2 | null; version: string };
export type Receipt = { id: string; stageId: string; stage: string; amount: number; on: string; method: string; reference: string | null; by: string; voidedBy: string | null; voidReason: string | null };
export type Move = { id: string; title: string; from: string | null; to: string; cause: Cause; note: string | null; by: string | null; at: string };
export type AuditRow = { id: string; at: string; actor: string | null; record: string; action: string; changes: { field: string; from: string; to: string }[] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+(\+00:00|Z)$/;
const shown = (field: string, v: unknown, names: Map<string, string>) => v == null || v === "" ? "empty" : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? (/amount|value|cost|price|sst|tax|total/.test(field) ? rm(v) : String(v))
  : typeof v !== "string" ? JSON.stringify(v) : UUID.test(v) ? names.get(v) ?? "a removed record" : STAMP.test(v) ? when(v) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : /note|description|reason|summary|title|name|url|reference|evidence|company/.test(field) ? v : v.replaceAll("_", " ");
/** Field history stores ids. People read names. */
async function namesOf(sql: Tx, rows: readonly Record<string, any>[]) {
  const ids = [...new Set(rows.flatMap((r) => [r.old_values, r.new_values]).flatMap((v) => Object.values(v ?? {})).filter((v): v is string => typeof v === "string" && UUID.test(v)))];
  return new Map(ids.length ? (await sql`select id, full_name as name from employees where id = any(${ids}::uuid[]) union all select id, title from project_milestones where id = any(${ids}::uuid[]) union all select id, title from project_tasks where id = any(${ids}::uuid[])
    union all select id, name from clients where id = any(${ids}::uuid[]) union all select id, name from suppliers where id = any(${ids}::uuid[]) union all select id, description from project_budget_lines where id = any(${ids}::uuid[])`).map((r) => [r.id as string, r.name as string]) : []);
}

export const getProject = (code: string) => scoped(async (sql, demo) => {
  if (code.includes("\0")) return null;
  const [project] = await sql<(ProjectRow & { scope: string | null; sqft: number | null; clientPhone: string | null; clientBudget: number | null; quoted: boolean })[]>`
    select ${projectColumns(sql)}, o.scope_summary as scope, o.built_up_sqft as sqft, c.phone as "clientPhone", base.client_budget::float8 as "clientBudget", exists (select from client_quotes q where q.project_id = o.id and q.status = 'accepted') as quoted
    ${projectFrom(sql, demo)} join clients c on c.id = o.client_id where o.project_code = ${code} and o.is_demo = ${demo}`;
  if (!project) return null;
  const [{ today }] = await sql`select app.today() as today`;
  const milestones = [...(await sql<Milestone[]>`
    select m.id, m.kind, m.phase, m.title, m.weight, m.start_date as start, m.due_date as due, m.completed_on as "completedOn", v.full_name as "verifiedBy",
      m.amount_due::float8 as amount, m.amount_received::float8 as received, m.baseline_due as baseline, m.change_id as "changeId", m.retention, ${version(sql, "m")} as version,
      exists (select from project_tasks t where t.milestone_id = m.id and t.assignee_id = m.verified_by) as "selfVerified",
      (select count(*)::int from project_tasks t where t.milestone_id = m.id and t.status <> 'cancelled') as tasks,
      (select count(*)::int from project_tasks t where t.milestone_id = m.id and t.status = 'completed') as "tasksDone"
    from project_milestones m left join employees v on v.id = m.verified_by where m.project_id = ${project.id} and m.reversed_at is null order by m.sort, m.due_date`)];
  const work = [...(await sql<WorkRow[]>`select ${workColumns(sql)} ${workFrom(sql)} where t.project_id = ${project.id}
    order by (t.status in ('completed','cancelled')), t.due_date nulls last`)];
  const members = [...(await sql<{ id: string; name: string; responsibility: string }[]>`
    select e.id, e.full_name as name, m.responsibility from project_members m join employees e on e.id = m.employee_id where m.project_id = ${project.id} order by m.created_at, e.full_name`)];
  const history = await sql`
    select a.id::text, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, e.full_name as actor, a.record_type as record, a.action, a.old_values, a.new_values
    from audit_log a left join employees e on e.id = a.actor_id where a.project_id = ${project.id} and a.action = 'update' order by a.id desc limit 20`, names = await namesOf(sql, history);
  const audit = history.map((r): AuditRow => ({ id: r.id, at: r.at, actor: r.actor, record: r.record, action: r.action,
      changes: Object.keys(r.new_values ?? {}).filter((k) => !["completed_at", "verified_by", "programme_locked_by"].includes(k)).map((k) => ({ field: k.replace(/_id$/, "").replaceAll("_", " "), from: shown(k, r.old_values?.[k], names), to: shown(k, r.new_values[k], names) })) }));
  const receipts = [...(await sql<Receipt[]>`
    select r.id, r.milestone_id as "stageId", m.title as stage, r.amount::float8 as amount, r.received_on as on, r.method, r.reference, e.full_name as by, v.full_name as "voidedBy", r.void_reason as "voidReason"
    from payment_receipts r join project_milestones m on m.id = r.milestone_id join employees e on e.id = r.recorded_by left join employees v on v.id = r.voided_by
    where r.project_id = ${project.id} order by r.received_on desc, r.created_at desc`)];
  const moves = [...(await sql<Move[]>`
    select v.id::text, m.title, v.old_due as from, v.new_due as to, v.cause, v.note, e.full_name as by, to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
    from milestone_moves v join project_milestones m on m.id = v.milestone_id left join employees e on e.id = v.moved_by where v.project_id = ${project.id}
    union all select 't' || v.id, 'Target completion', v.old_target, v.new_target, v.cause, v.note, e.full_name, to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    from target_moves v left join employees e on e.id = v.moved_by where v.project_id = ${project.id} order by at desc`)];
  return { project, today: today as string, milestones, receipts, moves, work, members, audit, activity: [...(await activity(sql, demo, project.id, 20))] };
});

/** `workspace` goes into every create form as a hidden field, so a save after another tab switched workspace is refused. */
export const getFormOptions = () => scoped(async (sql, demo) => ({
  workspace: demo ? "demo" as const : "live" as const,
  people: [...(await sql<{ id: string; name: string; role: string; title: string | null }[]>`select id, full_name as name, role_code as role, job_title as title from employees where is_active and is_demo = ${demo} order by full_name`)],
  clients: [...(await sql<{ id: string; name: string }[]>`select id, name from clients where is_demo = ${demo} order by name`)],
}));

export const getNotices = () => scoped(async (sql, demo) => {
  await sql`select app.refresh_my_notifications(), app.refresh_purchase_notices()`;
  return [...(await sql<NoticeRow[]>`select n.id::text, n.kind, n.title, to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, n.read_at is not null as read, p.project_code as "projectCode", case when n.kind = 'purchase_request' then split_part(n.dedupe_key, ':', 2) end as ref
    from notifications n left join projects p on p.id = n.project_id where coalesce(p.is_demo, false) = ${demo} order by (n.read_at is not null), n.id desc limit 100`)];
});

export const getMyWork = () => scoped(async (sql, demo, me) => [...(await sql<WorkRow[]>`
  select ${workColumns(sql)} ${workFrom(sql)} where p.is_demo = ${demo} and t.assignee_id = ${me} and p.status in ('active','proposal') and t.status not in ('completed','cancelled')
  order by t.due_date nulls last, t.priority desc limit 200`)]);

/** Malaysia time, in a form Excel reads as a date. */
const local = (sql: Tx, column: string) => sql`to_char(${sql(column)} at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI:SS')`;
/** Flat tables for the CSV export. Row-level security still applies. */
export const getExport = (what: string) => scoped(async (sql, demo): Promise<Record<string, unknown>[] | null> => {
  switch (what) {
    case "projects": return [...(await sql`select project_code, name, client_name, site_location, region, category, status, stage, project_manager_name, contract_value, kickoff_date, target_date, completed_on, progress, verified_progress, planned_progress, delay_days, ${movedDays(sql)} as moved_days, payments_scheduled, payments_received from project_overview o where is_demo = ${demo} order by project_code`)];
    case "programme": return [...(await sql`select p.project_code, m.kind, m.title, m.weight, m.baseline_due as agreed_date, m.due_date, m.completed_on, e.full_name as verified_by, m.amount_due, m.amount_received from project_milestones m join projects p on p.id = m.project_id left join employees e on e.id = m.verified_by where p.is_demo = ${demo} and m.reversed_at is null order by p.project_code, m.kind, m.sort`)];
    case "work": return [...(await sql`select p.project_code, t.category, t.title, t.status, t.priority, e.full_name as assigned_to, t.outside_company, t.due_date, t.waiting_for, t.change_state, t.change_amount, t.approved_by_client, t.approved_on, t.approval_evidence, t.description as notes, ${local(sql, "t.reversed_at")} as reversed_at, t.reverse_reason, ${local(sql, "t.created_at")} as created_at, ${local(sql, "t.completed_at")} as completed_at from project_tasks t join projects p on p.id = t.project_id left join employees e on e.id = t.assignee_id where p.is_demo = ${demo} order by p.project_code, t.due_date`)];
    case "receipts": return [...(await sql`select p.project_code, m.title as stage, r.amount, r.received_on, r.method, r.reference, e.full_name as recorded_by, ${local(sql, "r.created_at")} as created_at, ${local(sql, "r.voided_at")} as voided_at, v.full_name as voided_by, r.void_reason from payment_receipts r join project_milestones m on m.id = r.milestone_id join projects p on p.id = r.project_id join employees e on e.id = r.recorded_by left join employees v on v.id = r.voided_by where p.is_demo = ${demo} order by r.received_on, r.created_at`)];
    default: return null;
  }
});

type RoleState = { name: string; may: string[] } | null;
const roleChange = (action: string, o: RoleState, v: RoleState, labels: Map<string, string>) => {
  if (action !== "update" || !o || !v) return action === "insert" ? "added" : "removed";
  const say = (xs: string[]) => xs.map((c) => (labels.get(c) ?? c).toLowerCase()).join(", "), on = v.may.filter((c) => !o.may.includes(c)), off = o.may.filter((c) => !v.may.includes(c));
  return [o.name !== v.name && `renamed to ${v.name}`, on.length && `may now ${say(on)}`, off.length && `may no longer ${say(off)}`].filter(Boolean).join("; ");
};
export const getAccountHistory = () => scoped(async (sql) => { const labels = new Map((await sql`select code, label from permissions`).map((p) => [p.code as string, p.label as string])); return (await sql`
  select a.id::text, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, coalesce(e.full_name, 'Server script') as actor, coalesce(s.full_name, 'an account') as person, a.record_type as type, a.action, a.old_values as o, a.new_values as v
  from audit_log a left join employees e on e.id = a.actor_id left join employees s on s.id::text = a.record_id where a.record_type in ('employees','password','roles') and not coalesce(s.is_demo, false) order by a.id desc limit 30`)
  .map((r) => ({ id: r.id as string, at: r.at as string, actor: r.actor as string, person: r.type === "roles" ? `Role ${(r.o ?? r.v).name}` : r.person as string,
    what: r.type === "roles" ? roleChange(r.action, r.o, r.v, labels) : r.type === "password" ? r.v.password as string : r.action === "insert" ? "account created" : "is_active" in r.v ? (r.v.is_active ? "reactivated" : "deactivated") : `changed ${Object.keys(r.v).join(", ").replaceAll("_", " ")}` })); });

export const getTeam = () => scoped(async (sql) => ({
  people: [...(await sql<{ id: string; name: string; email: string; role: string; roleName: string; active: boolean; pic: string | null; title: string | null; department: string | null; capacity: number; version: string }[]>`
    select e.id, e.full_name as name, e.email, e.role_code as role, r.name as "roleName", e.is_active as active, e.avatar as pic, e.job_title as title, e.department_id as department, e.design_capacity as capacity, ${version(sql, "e")} as version from employees e join roles r on r.code = e.role_code where not e.is_demo order by e.is_active desc, e.full_name`)],
  roles: [...(await sql<{ code: string; name: string }[]>`select code, name from roles order by sort`)],
  departments: [...(await sql<{ id: string; name: string }[]>`select id, name from departments order by name`)],
}));

export const search = (q: string) => scoped(async (sql, demo) => {
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  return [...(await sql<{ type: string; label: string; detail: string; href: string }[]>`
    (select 'Project' as type, p.name as label, p.project_code || ', ' || c.name as detail, '/projects/' || p.project_code as href
     from projects p join clients c on c.id = p.client_id where p.is_demo = ${demo} and (p.name ilike ${like} or p.project_code ilike ${like} or c.name ilike ${like} or p.site_location ilike ${like}) order by p.updated_at desc limit 6)
    union all
    (select 'Work item', t.title, p.project_code || ', ' || p.name, '/projects/' || p.project_code || '#work'
     from project_tasks t join projects p on p.id = t.project_id where p.is_demo = ${demo} and t.title ilike ${like} order by t.updated_at desc limit 6)`)];
});

/** Choices for the quick "Add work item" form: open projects with their unverified milestones, and who can be assigned. */
export const getWorkOptions = () => scoped(async (sql, demo) => ({
  projects: [...(await sql<{ code: string; name: string; milestones: { id: string; title: string }[] }[]>`
    select p.project_code as code, p.name, coalesce((select json_agg(json_build_object('id', m.id, 'title', m.title) order by m.sort) from project_milestones m where m.project_id = p.id and m.kind = 'programme' and m.completed_on is null), '[]') as milestones
    from projects p where p.is_demo = ${demo} and p.status in ('active','proposal','on_hold') order by (p.status = 'active') desc, p.name`)],
  people: [...(await sql<{ id: string; name: string }[]>`select id, full_name as name from employees where is_active and is_demo = ${demo} order by full_name`)],
}));
