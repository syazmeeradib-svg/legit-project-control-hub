import "server-only";
import type { ProjectRow } from "./domain";
import type { Moved } from "./report";
import { plusDays } from "./report";
import { projects, scoped } from "./queries";

type Done = { code: string; project: string; title: string; on: string; due: string | null };
type Amount = { n: number; sum: number };
export type MonthReport = {
  projects: ProjectRow[]; received: Amount; invoiced: Amount; paid: Amount; done: Done[]; next: Done[]; moves: Moved[];
  won: { code: string; project: string; amount: number | null }[]; handed: { code: string; project: string; on: string }[];
  /** Papers that wait for the last yes. Row-level security leaves out what this person may not see. */
  decisions: { kind: string; title: string; project: string; since: string; href: string }[];
};
const KL = "Asia/Kuala_Lumpur";

/** What happened between two dates, and how every project stands today. */
export const getMonthReport = (from: string, to: string, today: string) => scoped(async (sql, demo): Promise<MonthReport> => {
  const list = (await projects(sql, demo)).filter((p) => p.status !== "proposal" && !p.lost && p.status !== "cancelled" && !(p.status === "completed" && (!p.completedOn || p.completedOn < from)));
  const amount = (r: Record<string, any>): Amount => ({ n: r.n, sum: r.sum });
  const [r] = await sql`select count(*)::int as n, coalesce(sum(x.amount), 0)::float8 as sum from payment_receipts x join projects p on p.id = x.project_id where p.is_demo = ${demo} and x.voided_at is null and x.received_on between ${from} and ${to}`;
  const [i] = await sql`select count(*)::int as n, coalesce(sum(total), 0)::float8 as sum from client_invoices where is_demo = ${demo} and status = 'issued' and issued_on between ${from} and ${to}`;
  const [y] = await sql`select count(*)::int as n, coalesce(sum(x.amount), 0)::float8 as sum from supplier_payments x join projects p on p.id = x.project_id where p.is_demo = ${demo} and x.voided_at is null and x.paid_on between ${from} and ${to}`;
  const stage = (when: ReturnType<typeof sql>) => sql<Done[]>`select p.project_code as code, p.name as project, m.title, coalesce(m.completed_on, m.due_date) as on, m.due_date as due from project_milestones m join projects p on p.id = m.project_id
    where p.is_demo = ${demo} and m.kind = 'programme' and m.reversed_at is null and p.status <> 'cancelled' and ${when} order by 4, 1 limit 60`;
  const done = [...(await stage(sql`m.completed_on between ${from} and ${to}`))], next = [...(await stage(sql`m.completed_on is null and p.status = 'active' and m.due_date <= ${plusDays(today, 30)}`))];
  const moves = [...(await sql<Moved[]>`select * from (select p.name as project, p.project_code as code, m.title, v.old_due as from, v.new_due as to, v.cause, v.note, v.created_at from milestone_moves v join project_milestones m on m.id = v.milestone_id join projects p on p.id = v.project_id where p.is_demo = ${demo}
    union all select p.name, p.project_code, 'Target completion', v.old_target, v.new_target, v.cause, v.note, v.created_at from target_moves v join projects p on p.id = v.project_id where p.is_demo = ${demo}) x
    where (x.created_at at time zone ${KL})::date between ${from} and ${to} order by x.created_at desc limit 200`)];
  const won = [...(await sql<MonthReport["won"]>`select project_code as code, name as project, contract_value::float8 as amount from projects where is_demo = ${demo} and confirmed_on between ${from} and ${to} and status <> 'cancelled' order by confirmed_on`)];
  const handed = [...(await sql<MonthReport["handed"]>`select p.project_code as code, p.name as project, h.signed_on as on from handovers h join projects p on p.id = h.project_id where p.is_demo = ${demo} and h.signed_on between ${from} and ${to} order by h.signed_on`)];
  const decisions = [...(await sql<MonthReport["decisions"]>`select kind, title, project, (at at time zone ${KL})::date as since, href from (
      select 'Purchase' as kind, r.title, p.name as project, r.updated_at as at, '/procurement/requests/' || r.id as href from purchase_requests r join projects p on p.id = r.project_id where p.is_demo = ${demo} and r.status = 'approval'
      union all select 'Client quotation', app.client_quote_no(p.project_code, q.revision), p.name, q.submitted_at, '/sales/' || p.project_code from client_quotes q join projects p on p.id = q.project_id where q.is_demo = ${demo} and q.status = 'approval'
      union all select 'Supplier bill', b.bill_no || ' from ' || s.name, p.name, b.created_at, '/bills' from supplier_bills b join suppliers s on s.id = b.supplier_id join projects p on p.id = b.project_id where b.is_demo = ${demo} and b.status = 'waiting'
      union all select 'Drawing', d.title, p.name, r.submitted_at, '/design/' || p.project_code from design_revisions r join design_deliverables d on d.id = r.deliverable_id join design_projects g on g.id = d.design_project_id join projects p on p.id = g.project_id where p.is_demo = ${demo} and r.status = 'pending_management') x order by at limit 40`)];
  return { projects: list, received: amount(r), invoiced: amount(i), paid: amount(y), done, next, moves, won, handed, decisions };
});

/** Work finished in the period, and the newest site photos that belong to work items. */
export const getProgress = (code: string, from: string) => scoped(async (sql, demo) => ({
  done: [...(await sql<{ title: string; on: string; category: string }[]>`select t.title, (t.completed_at at time zone ${KL})::date as on, t.category from project_tasks t join projects p on p.id = t.project_id where p.project_code = ${code} and p.is_demo = ${demo} and t.status = 'completed' and (t.completed_at at time zone ${KL})::date >= ${from} order by t.completed_at desc limit 40`)],
  photos: [...(await sql<{ id: string; title: string; issue: boolean }[]>`select d.id, t.title, t.category = 'site_issue' as issue from project_documents d join projects p on p.id = d.project_id join project_tasks t on t.id = d.task_id where p.project_code = ${code} and p.is_demo = ${demo} and d.mime_type like 'image/%' and d.mime_type <> 'image/vnd.dwg' and d.ready_at is not null and d.removed_at is null order by d.created_at desc limit 12`)],
}));
