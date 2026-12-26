import "server-only";
import type { Tx } from "./db";
import type { Charge, Decision, PurchaseRow, Quote, RequestDetail, RequestLine, RequestRow, ReturnRow } from "./domain";
import { scoped, version } from "./queries";

const stamp = (sql: Tx, c: string) => sql`to_char(${sql(c)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
/** Quotations and amounts come through row-level security, so they are empty for people who may not see cost. */
const row = (sql: Tx, demo: boolean) => sql`
  r.id, r.req_no as no, r.title, r.kind, r.status, r.extra_po_id is not null as increase, p.project_code as "projectCode", p.name as "projectName", r.needed_by as "neededBy", ${stamp(sql, "r.updated_at")} as at,
  coalesce((select string_agg(l.description, ', ' order by l.sort) from purchase_request_lines l where l.request_id = r.id), '') as items, q.full_name as "requestedBy", r.requested_by as "requestedById", r.task_id as "taskId", a.full_name as "approvedBy", f.full_name as "approvedFor", r.last_note as "lastNote", n.full_name as "lastNoteBy",
  coalesce(r.extra_po_id, (select o.id from purchase_orders o where o.request_id = r.id and o.status <> 'cancelled')) as "orderId", r.id in (select app.purchase_inbox(${demo})) as waits, (select count(*)::int from supplier_quotes x where x.request_id = r.id) as quotes,
  (select s.name from supplier_quotes x join suppliers s on s.id = x.supplier_id where x.id = r.quote_id) as supplier,
  (select sum(round(l.qty * y.unit_price, 2) + y.tax)::float8 from supplier_quote_lines y join purchase_request_lines l on l.id = y.line_id where y.quote_id = r.quote_id) as amount`;
const from = (sql: Tx) => sql`from purchase_requests r join projects p on p.id = r.project_id join employees q on q.id = r.requested_by left join employees a on a.id = r.approved_by left join employees f on f.id = r.approved_for left join employees n on n.id = r.last_note_by`;

export const REQUESTS_SHOWN = 300;
export const getRequests = (code: string | null = null) => scoped(async (sql, demo) => [...(await sql<RequestRow[]>`select ${row(sql, demo)} ${from(sql)}
  where r.is_demo = ${demo} and (${code}::text is null or p.project_code = ${code}) order by waits desc, array_position(array['approval','review','approved','open','ordered','rejected','cancelled'], r.status), r.needed_by nulls last, r.created_at desc limit ${REQUESTS_SHOWN}`)]);
/** For the badge in the menu. */
export const getInboxCount = () => scoped(async (sql, demo) => (await sql`select count(*)::int as n from app.purchase_inbox(${demo})`)[0].n as number);

const names = async (sql: Tx, what: "buy" | "review" | "approve", demo: boolean, not: (string | null)[]) =>
  (await sql`select e.full_name as name from employees e where e.id = any(app.people_who(${what}, ${demo})) and not e.id = any(${not.filter((x): x is string => !!x)}::uuid[]) and (e.is_demo or not ${demo} or not exists (select from employees d where d.is_demo and d.id = any(app.people_who(${what}, true)))) order by e.full_name`).map((e) => e.name as string);

export const getRequest = (id: string) => scoped(async (sql, demo) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await sql<RequestDetail[]>`select ${row(sql, demo)}, ${version(sql, "r")} as version, r.note, t.title as task, r.quote_id as "quoteId", r.reason, r.over_reason as "overReason", r.approved_how as how, r.extra_po_id as "increaseOf",
      (select o.po_no from purchase_orders o where o.id = r.extra_po_id) as "increaseNo", (select o.po_no from purchase_orders o where o.request_id = r.id and o.status <> 'cancelled') as "orderNo", c.full_name as "recommendedBy", r.recommended_by as "recommendedById", ${stamp(sql, "r.recommended_at")} as "recommendedAt",
      v.full_name as "reviewedBy", r.reviewed_by as "reviewedById", ${stamp(sql, "r.reviewed_at")} as "reviewedAt", ${stamp(sql, "r.approved_at")} as "approvedAt"
    ${from(sql)} left join project_tasks t on t.id = r.task_id left join employees c on c.id = r.recommended_by left join employees v on v.id = r.reviewed_by where r.id = ${id} and r.is_demo = ${demo}`;
  if (!r) return null;
  const lines = await sql<RequestLine[]>`select id, description, qty::float8 as qty, unit, budget_line_id as "budgetLineId" from purchase_request_lines where request_id = ${id} order by sort, id`;
  const quotes = await sql<Omit<Quote, "prices">[]>`select q.id, q.supplier_id as "supplierId", s.name as supplier, q.ref, q.quoted_on as on, q.deliver_on as deliver, q.terms, q.note, ${version(sql, "q")} as version,
      coalesce((select sum(round(l.qty * y.unit_price, 2) + y.tax) from supplier_quote_lines y join purchase_request_lines l on l.id = y.line_id where y.quote_id = q.id), 0)::float8 as total, coalesce((select json_agg(json_build_object('id', f.id, 'name', f.file_name) order by f.created_at) from project_documents f where f.quote_id = q.id and f.ready_at is not null and f.removed_at is null), '[]') as files from supplier_quotes q join suppliers s on s.id = q.supplier_id where q.request_id = ${id} order by total, s.name`;
  const prices = await sql<{ quote: string; line: string; price: number; tax: number }[]>`select quote_id as quote, line_id as line, unit_price::float8 as price, tax::float8 as tax from supplier_quote_lines where request_id = ${id}`;
  const decisions = await sql<Decision[]>`select d.id::text, d.action, b.full_name as by, f.full_name as for, d.note, d.amount::float8 as amount, ${stamp(sql, "d.created_at")} as at from purchase_decisions d join employees b on b.id = d.by_id left join employees f on f.id = d.for_id where d.request_id = ${id} order by d.id`;
  const budget = await sql<Charge[]>`select b.id, b.trade, b.description, x.budget::float8 as budget, x.committed::float8 as committed, coalesce((select sum(round(l.qty * y.unit_price, 2) + y.tax) from purchase_request_lines l join purchase_requests o on o.id = l.request_id join supplier_quote_lines y on y.line_id = l.id and y.quote_id = o.quote_id
      where l.budget_line_id = b.id and o.id <> ${id} and o.status in ('review','approval','approved')), 0)::float8 as pending from project_budget_lines b join budget_line_costs x on x.id = b.id join projects p on p.id = b.project_id where p.project_code = ${r.projectCode} order by b.trade, b.created_at, b.sort, b.id`;
  const suppliers = await sql<{ id: string; name: string }[]>`select id, name from suppliers where is_demo = ${demo} and is_active order by name`;
  const [{ today, small, past }] = await sql`select app.today() as today, (select small_purchase_limit::float8 from company_profile) as small, (select status in ('completed','cancelled') from projects where project_code = ${r.projectCode}) as past`;
  const step = r.status === "review" ? "review" : r.status === "approval" ? "approve" : r.status === "open" || r.status === "approved" ? "buy" : null;
  const waiting = step ? await names(sql, step, demo, step === "buy" ? [] : [r.requestedById, r.recommendedById, step === "approve" ? r.reviewedById : null]) : [];
  return { request: r, lines: [...lines], quotes: quotes.map((q): Quote => ({ ...q, prices: Object.fromEntries(prices.filter((p) => p.quote === q.id).map((p) => [p.line, { price: p.price, tax: p.tax }])) })), decisions: [...decisions], budget: [...budget], suppliers: [...suppliers], today: today as string, limit: (small as number | null) ?? 0, closed: past as boolean, waiting };
});

/** What the request form needs. No price and no budget: anyone on the project may ask. */
export const getRequestForm = (code: string) => scoped(async (sql, demo) => {
  const [p] = await sql`select id, name, status from projects where project_code = ${code} and is_demo = ${demo} and status not in ('proposal', 'cancelled')`;
  if (!p) return null;
  const tasks = await sql<{ id: string; title: string; due: string | null }[]>`select t.id, t.title, t.due_date as due from project_tasks t where t.project_id = ${p.id} and t.category = 'procurement' and t.status not in ('completed','cancelled')
    and not exists (select from purchase_orders o where o.task_id = t.id and o.status <> 'cancelled') order by t.due_date`;
  return { code, name: p.name as string, open: p.status !== "completed", tasks: [...tasks] };
});
export const getRequestProjects = () => scoped(async (sql, demo) => [...(await sql<{ code: string; name: string }[]>`select project_code as code, name from projects where is_demo = ${demo} and status in ('active','on_hold') order by name`)]);

export const getReturns = (orderId: string | null = null) => scoped(async (sql, demo) => [...(await sql<ReturnRow[]>`
  select t.id, t.status, i.accepted >= i.qty as arrived, o.id as "orderId", o.po_no as "orderNo", s.name as supplier, p.project_code as "projectCode", p.name as "projectName", i.description as item, i.unit, t.qty::float8 as qty, t.problem, e.full_name as by,
    d.received_on as on, t.returned_on as "returnedOn", t.return_ref as ref, t.outcome, t.close_note as "closeNote", c.full_name as "closedBy"
  from supplier_returns t join purchase_orders o on o.id = t.po_id join suppliers s on s.id = o.supplier_id join projects p on p.id = t.project_id join app.purchase_items(${demo}) i on i.id = t.line_id join deliveries d on d.id = t.delivery_id and d.line_id = t.line_id
    join employees e on e.id = t.reported_by left join employees c on c.id = t.closed_by
  where p.is_demo = ${demo} and t.status <> 'void' and (${orderId}::uuid is null or t.po_id = ${orderId}) order by (t.status = 'closed'), t.created_at desc limit 200`)]);

/** The request behind an order, and price increases on it. */
export const getOrderApproval = (o: PurchaseRow) => scoped(async (sql, demo) => {
  const rows = [...(await sql<(RequestRow & { how: string | null; reviewedBy: string | null })[]>`select ${row(sql, demo)}, r.approved_how as how, (select full_name from employees where id = r.reviewed_by) as "reviewedBy" ${from(sql)} where r.is_demo = ${demo} and (r.extra_po_id = ${o.id} or r.id = (select request_id from purchase_orders where id = ${o.id})) order by r.created_at`)];
  return { first: rows.find((r) => !r.increase) ?? null, increases: rows.filter((r) => r.increase) };
});

export const getApprovalSettings = () => scoped(async (sql, demo, me) => {
  const [c] = await sql`select small_purchase_limit::float8 as "limit", app.today() as today from company_profile`;
  const covers = await sql<{ id: string; boss: string; bossId: string; cover: string; from: string; to: string; ended: boolean; state: "now" | "next" | "past" }[]>`
    select v.id, b.full_name as boss, v.boss_id as "bossId", c.full_name as cover, v.from_on as from, v.to_on as to, v.ended_at is not null as ended, case when v.ended_at is not null or v.to_on < app.today() then 'past' when v.from_on > app.today() then 'next' else 'now' end as state
    from approval_cover v join employees b on b.id = v.boss_id join employees c on c.id = v.cover_id where b.is_demo = ${demo} order by v.from_on desc, v.created_at desc limit 20`;
  const people = await sql<{ id: string; name: string }[]>`select e.id, e.full_name as name from employees e join role_permissions p on p.role_code = e.role_code and p.permission_code = 'purchase.cover' where e.is_active and e.is_demo = (select is_demo from employees where id = ${me}) order by 2`;
  const away = await sql<RequestRow[]>`select ${row(sql, demo)} ${from(sql)} where r.is_demo = ${demo} and r.approved_how = 'cover' order by r.approved_at desc limit 50`;
  const boss = sql`and exists (select from role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.approve')`; // people_who also names whoever covers today
  const holders = async (w: "review" | "approve") => (await sql`select e.full_name as name from employees e where e.is_active and e.is_demo = ${demo} and e.id = any(app.people_who(${w}, ${demo})) ${w === "approve" ? boss : sql``} order by 1`).map((e) => e.name as string);
  return { limit: (c?.limit as number | undefined) ?? 0, today: c?.today as string, covers: [...covers], people: [...people], away: [...away], finance: await holders("review"), bosses: await holders("approve") };
});
/** For "try it as" in the demo workspace. */
export const getDemoPeople = () => scoped(async (sql) => [...(await sql<{ id: string; name: string; role: string; pic: string | null }[]>`select e.id, e.full_name as name, coalesce(e.job_title, r.name) as role, e.avatar as pic from employees e join roles r on r.code = e.role_code where e.is_demo and e.is_active and e.email like 'demo.%@demo.invalid' order by array_position(array['designer','project_manager','client_contact','procurement','finance','management','coordinator'], e.role_code), e.full_name`)]);
