import "server-only";
import { asUser, type Tx } from "./db";
import { isDemoWorkspace, requireUser } from "./auth";
import { day, daysBetween, isDated, rm, STAGES, type ActivityRow, type AlertRow, type Cause, type DashboardData, type NoticeRow, type PaymentRow, type ProjectRow, type WorkCategory, type WorkRow } from "./domain";

async function scoped<T>(run: (sql: Tx, demo: boolean, userId: string) => Promise<T>) {
  const user = await requireUser();
  const demo = await isDemoWorkspace();
  return asUser(user.id, (sql) => run(sql, demo, user.id));
}

/** Microsecond timestamp sent with every edit form. If the record moved on in the meantime, the save is refused. */
export const version = (sql: Tx, alias: string) => sql`to_char(${sql(alias)}.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
const projectColumns = (sql: Tx) => sql`
  o.id, o.project_code as code, o.name, o.site_location as location, o.region, o.property_type as "propertyType", o.category, o.status, o.stage,
  o.client_name as "clientName", o.project_manager_id as "managerId", o.project_manager_name as "managerName",
  o.contract_value::float8 as "contractValue", o.kickoff_date as start, o.target_date as target, o.completed_on as "completedOn", o.progress, o.planned_progress as planned,
  o.next_milestone as "nextMilestone", o.next_milestone_due as "nextMilestoneDue", o.open_tasks as "openTasks", o.overdue_tasks as "overdueTasks",
  o.delay_days as "delayDays", o.payments_scheduled::float8 as "paymentsScheduled", o.payments_received::float8 as "paymentsReceived", o.is_demo as "isDemo",
  o.milestones, o.undated, o.verified_progress as verified, o.moved_days as "movedDays", o.programme_locked_at is not null as locked, o.hold_cause as "holdCause", o.hold_note as "holdNote",
  o.drawings_url as "drawingsUrl", o.payments_undated as "paymentsUndated", o.payments_changes::float8 as "paymentsChanges", ${version(sql, "o")} as version`;

const workColumns = (sql: Tx) => sql`
  t.id, t.title, t.category, p.project_code as "projectCode", p.name as "projectName", t.assignee_id as "assigneeId", e.full_name as assignee,
  t.start_date as start, t.due_date as due, t.priority, t.status, t.milestone_id as "milestoneId", m.title as milestone, t.description, p.site_location as location,
  t.waiting_for as "waitingFor", t.outside_company as outside, t.change_state as "changeState", t.change_amount::float8 as "changeAmount", t.approved_by_client as "approvedBy", t.approved_on as "approvedOn",
  t.approval_evidence as evidence, ${version(sql, "t")} as version`;
const workFrom = (sql: Tx) => sql`
  from project_tasks t join projects p on p.id = t.project_id
  left join employees e on e.id = t.assignee_id left join project_milestones m on m.id = t.milestone_id`;

const projects = (sql: Tx, demo: boolean) => sql<ProjectRow[]>`
  select ${projectColumns(sql)} from project_overview o where o.is_demo = ${demo}
  order by (o.status = 'active') desc, o.delay_days desc, o.target_date nulls last`;

const activity = (sql: Tx, demo: boolean, projectId: string | null, limit: number) => sql<ActivityRow[]>`
  select a.id::text, e.full_name as actor, a.summary, a.action, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, p.project_code as "projectCode"
  from activity_log a join employees e on e.id = a.actor_id join projects p on p.id = a.project_id
  where p.is_demo = ${demo} and (${projectId}::uuid is null or p.id = ${projectId}) order by a.created_at desc, a.id desc limit ${limit}`;

const payments = (sql: Tx, demo: boolean) => sql<PaymentRow[]>`
  select m.id, m.title, p.project_code as "projectCode", p.name as "projectName", m.due_date as due, m.amount_due::float8 as amount, m.amount_received::float8 as received
  from project_milestones m join projects p on p.id = m.project_id
  where m.kind = 'payment' and p.is_demo = ${demo} and p.status <> 'cancelled' and m.amount_received < m.amount_due order by m.due_date nulls last`;

export const getProjects = () => scoped((sql, demo) => projects(sql, demo));
export const getPayments = () => scoped((sql, demo) => payments(sql, demo));
export const getToday = () => scoped(async (sql) => (await sql`select app.today() as today`)[0].today as string);

export const getDashboard = () => scoped(async (sql, demo): Promise<DashboardData> => {
  const [{ today }] = await sql`select app.today() as today`;
  const list = [...(await projects(sql, demo))];
  const open = [...(await sql<WorkRow[]>`select ${workColumns(sql)} ${workFrom(sql)}
    where p.is_demo = ${demo} and p.status = 'active' and t.status not in ('completed','cancelled') order by t.due_date nulls last, t.priority desc`)];
  const pay = [...(await payments(sql, demo))];
  const recent = [...(await activity(sql, demo, null, 8))];

  const late = (d: string | null) => !!d && d < today;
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
    ...of("procurement").filter((w) => late(w.due)).map((w): AlertRow => ({ key: `p${w.id}`, tone: "critical", kind: "Material late", text: `${w.title}, ${w.projectName}`, href: `/projects/${w.projectCode}#work` })),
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
    today, projects: list, deadlines: open.filter((w) => w.due).slice(0, 8), alerts, activity: recent,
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

export const getWork = (category?: WorkCategory, onlyOpen = true) => scoped(async (sql, demo) => [...(await sql<WorkRow[]>`
  select ${workColumns(sql)} ${workFrom(sql)} where p.is_demo = ${demo}
  and (${category ?? null}::text is null or t.category::text = ${category ?? null}) and (not ${onlyOpen} or t.status not in ('completed','cancelled'))
  order by t.due_date nulls last limit 300`)]);

export type Milestone = { id: string; kind: "programme" | "payment"; title: string; weight: number; start: string | null; due: string | null; completedOn: string | null; verifiedBy: string | null; selfVerified: boolean; amount: number | null; received: number | null; tasks: number; tasksDone: number; baseline: string | null; changeId: string | null; version: string };
export type Receipt = { id: string; stageId: string; stage: string; amount: number; on: string; method: string; reference: string | null; by: string; voidedBy: string | null; voidReason: string | null };
export type Move = { id: string; title: string; from: string | null; to: string; cause: Cause; note: string | null; by: string | null; at: string };
export type AuditRow = { id: string; at: string; actor: string | null; record: string; action: string; changes: { field: string; from: string; to: string }[] };

const shown = (field: string, v: unknown) => v == null ? "empty" : typeof v === "number" && /amount|value/.test(field) ? rm(v) : String(v).replaceAll("_", " ");

export const getProject = (code: string) => scoped(async (sql, demo) => {
  const [project] = await sql<(ProjectRow & { scope: string | null; sqft: number | null; clientPhone: string | null })[]>`
    select ${projectColumns(sql)}, o.scope_summary as scope, o.built_up_sqft as sqft, c.phone as "clientPhone"
    from project_overview o join clients c on c.id = o.client_id where o.project_code = ${code} and o.is_demo = ${demo}`;
  if (!project) return null;
  const [{ today }] = await sql`select app.today() as today`;
  const milestones = [...(await sql<Milestone[]>`
    select m.id, m.kind, m.title, m.weight, m.start_date as start, m.due_date as due, m.completed_on as "completedOn", v.full_name as "verifiedBy",
      m.amount_due::float8 as amount, m.amount_received::float8 as received, m.baseline_due as baseline, m.change_id as "changeId", ${version(sql, "m")} as version,
      exists (select from project_tasks t where t.milestone_id = m.id and t.assignee_id = m.verified_by) as "selfVerified",
      (select count(*)::int from project_tasks t where t.milestone_id = m.id and t.status <> 'cancelled') as tasks,
      (select count(*)::int from project_tasks t where t.milestone_id = m.id and t.status = 'completed') as "tasksDone"
    from project_milestones m left join employees v on v.id = m.verified_by where m.project_id = ${project.id} order by m.sort, m.due_date`)];
  const work = [...(await sql<WorkRow[]>`select ${workColumns(sql)} ${workFrom(sql)} where t.project_id = ${project.id}
    order by (t.status in ('completed','cancelled')), t.due_date nulls last`)];
  const members = [...(await sql<{ id: string; name: string; responsibility: string }[]>`
    select e.id, e.full_name as name, m.responsibility from project_members m join employees e on e.id = m.employee_id where m.project_id = ${project.id} order by m.created_at, e.full_name`)];
  const audit = (await sql`
    select a.id::text, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, e.full_name as actor, a.record_type as record, a.action, a.old_values, a.new_values
    from audit_log a left join employees e on e.id = a.actor_id where a.project_id = ${project.id} and a.action = 'update' order by a.id desc limit 20`)
    .map((r): AuditRow => ({ id: r.id, at: r.at, actor: r.actor, record: r.record, action: r.action,
      changes: Object.keys(r.new_values ?? {}).filter((k) => !["completed_at", "verified_by", "programme_locked_by"].includes(k)).map((k) => ({ field: k.replaceAll("_", " "), from: shown(k, r.old_values?.[k]), to: shown(k, r.new_values[k]) })) }));
  const receipts = [...(await sql<Receipt[]>`
    select r.id, r.milestone_id as "stageId", m.title as stage, r.amount::float8 as amount, r.received_on as on, r.method, r.reference, e.full_name as by, v.full_name as "voidedBy", r.void_reason as "voidReason"
    from payment_receipts r join project_milestones m on m.id = r.milestone_id join employees e on e.id = r.recorded_by left join employees v on v.id = r.voided_by
    where r.project_id = ${project.id} order by r.received_on desc, r.created_at desc`)];
  const moves = [...(await sql<Move[]>`
    select v.id::text, m.title, v.old_due as from, v.new_due as to, v.cause, v.note, e.full_name as by, to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
    from milestone_moves v join project_milestones m on m.id = v.milestone_id left join employees e on e.id = v.moved_by where v.project_id = ${project.id} order by v.id desc`)];
  return { project, today: today as string, milestones, receipts, moves, work, members, audit, activity: [...(await activity(sql, demo, project.id, 20))] };
});

export const getFormOptions = () => scoped(async (sql, demo) => ({
  people: [...(await sql<{ id: string; name: string; role: string }[]>`select id, full_name as name, role_code as role from employees where is_active and is_demo = ${demo} order by full_name`)],
  clients: [...(await sql<{ id: string; name: string }[]>`select id, name from clients where is_demo = ${demo} order by name`)],
}));

export const getNotices = () => scoped(async (sql, demo) => {
  await sql`select app.refresh_my_notifications()`;
  return [...(await sql<NoticeRow[]>`select n.id::text, n.kind, n.title, to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, n.read_at is not null as read, p.project_code as "projectCode"
    from notifications n left join projects p on p.id = n.project_id where coalesce(p.is_demo, false) = ${demo} order by (n.read_at is not null), n.id desc limit 100`)];
});

export const getMyWork = () => scoped(async (sql, demo, me) => [...(await sql<WorkRow[]>`
  select ${workColumns(sql)} ${workFrom(sql)} where p.is_demo = ${demo} and t.assignee_id = ${me} and p.status = 'active' and t.status not in ('completed','cancelled')
  order by t.due_date nulls last, t.priority desc limit 200`)]);

/** Flat tables for the CSV export. Row-level security still applies. */
export const getExport = (what: string) => scoped(async (sql, demo): Promise<Record<string, unknown>[] | null> => {
  switch (what) {
    case "projects": return [...(await sql`select project_code, name, client_name, site_location, region, category, status, stage, project_manager_name, contract_value, kickoff_date, target_date, completed_on, progress, verified_progress, planned_progress, delay_days, moved_days, payments_scheduled, payments_received from project_overview where is_demo = ${demo} order by project_code`)];
    case "programme": return [...(await sql`select p.project_code, m.kind, m.title, m.weight, m.baseline_due as agreed_date, m.due_date, m.completed_on, e.full_name as verified_by, m.amount_due, m.amount_received from project_milestones m join projects p on p.id = m.project_id left join employees e on e.id = m.verified_by where p.is_demo = ${demo} order by p.project_code, m.kind, m.sort`)];
    case "work": return [...(await sql`select p.project_code, t.category, t.title, t.status, t.priority, e.full_name as assigned_to, t.outside_company, t.due_date, t.waiting_for, t.change_state, t.change_amount, t.approved_by_client, t.approved_on, t.approval_evidence, t.description as notes, t.created_at::text, t.completed_at::text from project_tasks t join projects p on p.id = t.project_id left join employees e on e.id = t.assignee_id where p.is_demo = ${demo} order by p.project_code, t.due_date`)];
    case "receipts": return [...(await sql`select p.project_code, m.title as stage, r.amount, r.received_on, r.method, r.reference, e.full_name as recorded_by, r.created_at::text, r.voided_at::text, v.full_name as voided_by, r.void_reason from payment_receipts r join project_milestones m on m.id = r.milestone_id join projects p on p.id = r.project_id join employees e on e.id = r.recorded_by left join employees v on v.id = r.voided_by where p.is_demo = ${demo} order by r.received_on, r.created_at`)];
    default: return null;
  }
});

export const getAccountHistory = () => scoped(async (sql) => (await sql`
  select a.id::text, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, coalesce(e.full_name, 'Server script') as actor, coalesce(s.full_name, 'an account') as person, a.record_type as type, a.action, a.new_values as v
  from audit_log a left join employees e on e.id = a.actor_id left join employees s on s.id::text = a.record_id where a.record_type in ('employees','password') and not coalesce(s.is_demo, false) order by a.id desc limit 30`)
  .map((r) => ({ id: r.id as string, at: r.at as string, actor: r.actor as string, person: r.person as string,
    what: r.type === "password" ? r.v.password as string : r.action === "insert" ? "account created" : "is_active" in r.v ? (r.v.is_active ? "reactivated" : "deactivated") : `changed ${Object.keys(r.v).join(", ").replaceAll("_", " ")}` })));

export const getTeam = () => scoped(async (sql) => ({
  people: [...(await sql<{ id: string; name: string; email: string; role: string; roleName: string; active: boolean }[]>`
    select e.id, e.full_name as name, e.email, e.role_code as role, r.name as "roleName", e.is_active as active from employees e join roles r on r.code = e.role_code where not e.is_demo order by e.is_active desc, e.full_name`)],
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
