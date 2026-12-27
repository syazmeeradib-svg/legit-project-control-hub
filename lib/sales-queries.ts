import "server-only";
import type { Tx } from "./db";
import { scoped, version } from "./queries";
import type { Category, Status, Stage } from "./domain";
import type { Lost, PipeRow, QuoteHead, QuoteLine, QuoteStep } from "./sales";

const stamp = (sql: Tx, c: string) => sql`to_char(${sql(c)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`, local = (sql: Tx, c: string) => sql`(${sql(c)} at time zone 'Asia/Kuala_Lumpur')::date`;
const total = (sql: Tx) => sql`(coalesce((select sum(l.amount) from client_quote_lines l where l.quote_id = q.id), 0) - q.discount + q.sst)::float8`;
/** The first drawing stage has been started, or a drawing was issued. */
const designing = (sql: Tx) => sql`exists (select from design_projects d join design_project_stages s on s.design_project_id = d.id where d.project_id = p.id and s.in_scope and s.status in ('in_progress', 'completed'))`;

/** Every enquiry, running project and lost enquiry with its open quotations. Finished projects stay for 60 days. */
export const getPipeline = () => scoped(async (sql, demo) => {
  const [{ today }] = await sql`select app.today() as today`;
  const rows = [...(await sql<PipeRow[]>`select p.project_code as code, p.name, c.name as "clientName", p.category, p.site_location as location, p.client_contact_id as "salesId", e.full_name as sales, p.status, p.stage, ${local(sql, "p.created_at")} as since, p.confirmed_on as "confirmedOn",
      p.client_budget::float8 as "clientBudget", p.contract_value::float8 as "contractValue", ${designing(sql)} as designing, p.lost_reason as lost, p.lost_note as "lostNote", p.lost_on as "lostOn",
      coalesce((select max(a.created_at at time zone 'Asia/Kuala_Lumpur')::date from activity_log a where a.project_id = p.id), ${local(sql, "p.created_at")}) as "lastOn",
      coalesce((select json_agg(json_build_object('id', q.id, 'revision', q.revision, 'status', q.status, 'total', ${total(sql)}, 'until', q.valid_until, 'sentOn', q.sent_on, 'answeredOn', q.answered_on, 'waits', q.id in (select app.client_quote_inbox(${demo}))) order by q.revision desc) from client_quotes q where q.project_id = p.id and (q.status not in ('replaced', 'withdrawn') or p.lost_reason is not null and q.status = 'withdrawn')), '[]') as quotes
    from projects p join clients c on c.id = p.client_id left join employees e on e.id = p.client_contact_id
    where p.is_demo = ${demo} and (p.status <> 'cancelled' or p.lost_reason is not null) and (p.status <> 'completed' or p.completed_on >= app.today() - 60) order by p.created_at desc, p.project_code`)];
  return { rows, today: today as string };
});
export const getQuoteInbox = () => scoped(async (sql, demo) => (await sql`select count(*)::int as n from app.client_quote_inbox(${demo})`)[0].n as number);

export type Sale = { code: string; name: string; clientName: string; clientPhone: string | null; location: string; propertyType: string | null; category: Category | null; status: Status; stage: Stage; scope: string | null; clientBudget: number | null; contractValue: number | null; start: string | null; target: string | null; sales: string | null; manager: string | null; confirmedOn: string | null; lost: Lost | null; lostNote: string | null; lostOn: string | null; designing: boolean; hasDesign: boolean; budgetLines: number; hasPayments: boolean; hasProgramme: boolean };
/** One enquiry or project with all its quotations, and the BOQ of one of them: the revision asked for, else the newest that still counts. */
export const getSale = (code: string, revision?: number) => scoped(async (sql, demo) => {
  if (code.includes("\0")) return null;
  const [project] = await sql<(Sale & { id: string })[]>`select p.id, p.project_code as code, p.name, c.name as "clientName", c.phone as "clientPhone", p.site_location as location, p.property_type as "propertyType", p.category, p.status, p.stage, p.scope_summary as scope, p.client_budget::float8 as "clientBudget", p.contract_value::float8 as "contractValue",
      p.kickoff_date as start, p.target_date as target, e.full_name as sales, m.full_name as manager, p.confirmed_on as "confirmedOn", p.lost_reason as lost, p.lost_note as "lostNote", p.lost_on as "lostOn", ${designing(sql)} as designing, exists (select from design_projects d where d.project_id = p.id) as "hasDesign",
      (select count(*)::int from project_budget_lines b where b.project_id = p.id) as "budgetLines", exists (select from project_milestones x where x.project_id = p.id and x.kind = 'payment' and x.reversed_at is null) as "hasPayments", exists (select from project_milestones x where x.project_id = p.id and x.kind = 'programme') as "hasProgramme"
    from projects p join clients c on c.id = p.client_id left join employees e on e.id = p.client_contact_id left join employees m on m.id = p.project_manager_id where p.project_code = ${code} and p.is_demo = ${demo}`;
  if (!project) return null;
  const [{ today }] = await sql`select app.today() as today`;
  const quotes = [...(await sql<QuoteHead[]>`select q.id, q.revision, app.client_quote_no(${project.code}, q.revision) as no, q.status, q.valid_until as until, q.discount::float8 as discount, q.sst::float8 as sst, q.sst_rate::float8 as "sstRate", q.terms, q.exclusions, q.note, ${total(sql)} as total, (${total(sql)} + q.discount - q.sst)::numeric(14,2)::float8 as subtotal, (select count(*)::int from client_quote_lines l where l.quote_id = q.id) as lines,
      a.full_name as "preparedBy", q.prepared_by as "preparedById", q.submitted_by as "submittedById", b.full_name as "approvedBy", f.full_name as "approvedFor", ${stamp(sql, "q.approved_at")} as "approvedAt", ${stamp(sql, "q.submitted_at")} as "submittedAt", q.sent_on as "sentOn", q.answered_on as "answeredOn", q.answered_by as "answeredBy", q.answer_evidence as evidence, q.decline_reason as "declineReason",
      q.last_note as "lastNote", n.full_name as "lastNoteBy", q.id in (select app.client_quote_inbox(${demo})) as waits, ${version(sql, "q")} as version, ${local(sql, "q.created_at")} as "createdOn"
    from client_quotes q join employees a on a.id = q.prepared_by left join employees b on b.id = q.approved_by left join employees f on f.id = q.approved_for left join employees n on n.id = q.last_note_by where q.project_id = ${project.id} order by q.revision desc`)];
  const quote = quotes.find((q) => q.revision === revision) ?? quotes.find((q) => !["replaced", "withdrawn"].includes(q.status)) ?? quotes[0] ?? null;
  const lines = quote ? [...(await sql<QuoteLine[]>`select id, area, trade, description, qty::float8 as qty, unit, rate::float8 as rate, amount::float8 as amount from client_quote_lines where quote_id = ${quote.id} order by sort, id`)] : [];
  // Row-level security leaves this empty for people who may not see costs.
  const costs: Record<string, number> = quote ? Object.fromEntries((await sql`select line_id as id, unit_cost::float8 as cost from client_quote_costs where quote_id = ${quote.id}`).map((r) => [r.id, r.cost])) : {};
  const steps = [...(await sql<(QuoteStep & { revision: number })[]>`select d.id::text, q.revision, d.action, b.full_name as by, f.full_name as for, d.note, d.amount::float8 as amount, ${stamp(sql, "d.created_at")} as at from client_quote_decisions d join client_quotes q on q.id = d.quote_id join employees b on b.id = d.by_id left join employees f on f.id = d.for_id where d.project_id = ${project.id} order by d.id desc`)];
  const waiting = quote?.status === "approval" ? (await sql`select e.full_name as name from client_quotes q, employees e where q.id = ${quote.id} and e.id = any(app.quote_approvers(q)) order by 1`).map((r) => r.name as string) : [];
  const { id: _, ...sale } = project;
  return { project: sale as Sale, quotes, quote, lines, costs, steps, waiting, today: today as string };
});
/** A new quotation starts with the wording of the last one, because terms and exclusions seldom change. */
export const getLastWording = () => scoped(async (sql, demo) => (await sql<{ terms: string | null; exclusions: string | null }[]>`select terms, exclusions from client_quotes where is_demo = ${demo} and status <> 'withdrawn' order by created_at desc limit 1`)[0] ?? { terms: null, exclusions: null });

/** CSV rows. Empty for people who may not see quotations. */
export const getSalesExport = (what: string) => scoped(async (sql, demo): Promise<Record<string, unknown>[] | null> => what === "quotations" ? [...(await sql`select app.client_quote_no(p.project_code, q.revision) as quotation, p.name as project, c.name as client, e.full_name as sales_person, q.status, q.valid_until, q.sent_on, q.answered_on, q.discount, q.sst, l.area, l.trade, l.description, l.qty, l.unit, l.rate, l.amount
  from client_quotes q join projects p on p.id = q.project_id join clients c on c.id = p.client_id left join employees e on e.id = p.client_contact_id left join client_quote_lines l on l.quote_id = q.id where q.is_demo = ${demo} order by p.project_code, q.revision, l.sort`)] : null);
