import "server-only";
import { currentUser } from "./auth";
import { ownerSql, type Tx } from "./db";
import type { Bill, Billing, CashMonth, Invoice, ProjectBilling } from "./finance";
import { scoped, version } from "./queries";

const defaults = (sql: Tx) => sql<(Billing & { version: string })[]>`select c.sst_on as "sstOn", c.sst_rate::float8 as "sstRate", c.sst_no as "sstNo", c.retention_pct::float8 as retention, c.retention_cap_pct::float8 as cap, c.retention_first_pct::float8 as first, c.supplier_retention_pct::float8 as "supplierRetention", c.invoice_days as days, c.bank_details as bank, c.payment_plan as plan, ${version(sql, "c")} as version from company_profile c`;
/** The company's own settings. Printed on every invoice, so everyone signed in may read them. */
export const getBilling = async () => (await defaults(ownerSql() as unknown as Tx))[0];

const invoices = (sql: Tx, demo: boolean, code: string | null, id: string | null = null) => sql<Invoice[]>`
  select i.id, i.invoice_no as no, i.seq, i.status, i.title, i.milestone_id as "stageId", p.project_code as "projectCode", p.name as "projectName", c.name as client, i.issued_on as "issuedOn", i.due_on as "dueOn", i.claimed::float8 as claimed, i.retention::float8 as retention, i.sst_rate::float8 as "sstRate", i.sst::float8 as sst, i.total::float8 as total,
    case when i.status = 'issued' then coalesce(m.amount_received, 0) else 0 end::float8 as received, i.is_release as release, i.done_pct::float8 as "donePct", i.accounts_ref as ref, i.note, e.full_name as by, v.full_name as "voidedBy", i.void_reason as "voidReason"
  from client_invoices i join projects p on p.id = i.project_id join clients c on c.id = p.client_id join employees e on e.id = i.issued_by left join employees v on v.id = i.voided_by left join project_milestones m on m.id = i.milestone_id
  where i.is_demo = ${demo} and (${code}::text is null or p.project_code = ${code}) and (${id}::uuid is null or i.id = ${id}) order by i.issued_on desc, i.created_at desc limit 500`;
export const getInvoices = () => scoped(async (sql, demo) => [...(await invoices(sql, demo, null))]);

export const getProjectBilling = (code: string) => scoped(async (sql, demo): Promise<ProjectBilling | null> => {
  const user = await currentUser(), [p] = await sql`select id, contract_value::float8 as contract from projects where project_code = ${code} and is_demo = ${demo}`; if (!p) return null;
  const [t] = await sql`select b.sst_on as "sstOn", b.sst_rate::float8 as "sstRate", b.retention_pct::float8 as retention, b.retention_cap_pct::float8 as cap, b.retention_first_pct::float8 as first, exists (select from project_billing where project_id = ${p.id}) as saved from app.billing_of(${p.id}) b`;
  const [s] = await sql`select coalesce(sum(i.claimed), 0)::float8 as claimed, coalesce(sum(i.retention), 0)::float8 as held from client_invoices i join project_milestones m on m.id = i.milestone_id where i.project_id = ${p.id} and i.status = 'issued' and not i.is_release and m.change_id is null`;
  const [d] = await sql`select invoice_days as days, payment_plan as plan from company_profile`, { saved, ...terms } = t;
  return { terms: terms as ProjectBilling["terms"], saved, days: d.days, plan: d.plan, contract: p.contract, claimed: s.claimed, held: s.held, invoices: [...(await invoices(sql, demo, code))], canBill: !!user?.canBill };
});

export type InvoiceSheet = Invoice & { location: string; contract: number | null; quotationRef: string | null; toDate: number; heldToDate: number };
export const getInvoice = (id: string) => scoped(async (sql, demo): Promise<{ invoice: InvoiceSheet; today: string } | null> => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [i] = await invoices(sql, demo, null, id); if (!i) return null;
  // As it stood when this one was issued, without the claims voided since.
  const [x] = await sql`select p.site_location as location, p.contract_value::float8 as contract, p.quotation_ref as "quotationRef", app.today() as today, coalesce(sum(k.claimed) filter (where not k.is_release), 0)::float8 as "toDate", coalesce(sum(case when k.is_release then -k.total else k.retention end), 0)::float8 as "heldToDate"
    from projects p left join client_invoices k on k.project_id = p.id and k.seq <= ${i.seq} and (k.status = 'issued' or k.id = ${id}) where p.project_code = ${i.projectCode} group by p.id`;
  const { today, ...rest } = x; return { invoice: { ...i, ...rest } as InvoiceSheet, today };
});

const bills = async (sql: Tx, demo: boolean, po: string | null): Promise<Bill[]> => [...(await sql<Bill[]>`
  select b.id, b.bill_no as no, s.name as supplier, b.po_id as "poId", o.po_no as "poNo", p.project_code as "projectCode", p.name as "projectName", b.billed_on as "billedOn", b.due_on as "dueOn", b.total::float8 as total, b.retention::float8 as retention, b.released_on as "releasedOn", b.status, b.mismatch, b.reason, b.note,
    e.full_name as by, b.recorded_by as "byId", a.full_name as "approvedBy", f.full_name as "approvedFor", app.bill_balance(b)::float8 as balance, b.id in (select app.bill_inbox(${demo})) as waits, v.full_name as "voidedBy", b.void_reason as "voidReason",
    coalesce((select sum(y.amount) from supplier_payments y where y.bill_id = b.id and y.voided_at is null), 0)::float8 as paid,
    coalesce((select json_agg(json_build_object('id', y.id, 'amount', y.amount::float8, 'on', y.paid_on, 'method', y.method, 'reference', y.reference, 'by', z.full_name, 'voidedBy', w.full_name, 'voidReason', y.void_reason) order by y.paid_on desc, y.created_at desc) from supplier_payments y join employees z on z.id = y.recorded_by left join employees w on w.id = y.voided_by where y.bill_id = b.id), '[]') as payments
  from supplier_bills b join suppliers s on s.id = b.supplier_id join purchase_orders o on o.id = b.po_id join projects p on p.id = b.project_id join employees e on e.id = b.recorded_by left join employees a on a.id = b.approved_by left join employees f on f.id = b.approved_for left join employees v on v.id = b.voided_by
  where b.is_demo = ${demo} and (${po}::uuid is null or b.po_id = ${po}) order by array_position(array['waiting','accepted','void'], b.status), b.due_on, b.created_at limit 1000`)];
export type Unbilled = { id: string; no: string; supplier: string; projectName: string; projectCode: string; left: number };
export const getBills = () => scoped(async (sql, demo) => ({
  rows: await bills(sql, demo, null), today: (await sql`select app.today() as today`)[0].today as string,
  // Issued orders the supplier has not billed in full, newest first.
  open: [...(await sql<Unbilled[]>`select o.id, o.po_no as no, s.name as supplier, p.name as "projectName", p.project_code as "projectCode", (sum(c.committed) - sum(c.actual))::float8 as left from purchase_orders o join purchase_line_costs c on c.po_id = o.id join suppliers s on s.id = o.supplier_id join projects p on p.id = o.project_id
    where o.is_demo = ${demo} and o.kind <> 'direct' and o.status in ('issued', 'closed') group by o.id, s.id, p.id having sum(c.committed) - sum(c.actual) > 0 order by o.issued_at desc limit 300`)],
}));
export const getOrderBills = (po: string) => scoped(async (sql, demo) => ({ rows: await bills(sql, demo, po), retention: (await sql`select supplier_retention_pct::float8 as pct from company_profile`)[0].pct as number }));
export const getBillInbox = () => scoped(async (sql, demo) => (await sql`select count(*)::int as n from app.bill_inbox(${demo})`)[0].n as number);

/** Money that really moved, per month. Row-level security leaves the money out empty for people who may not see cost. */
export const getCash = (code: string) => scoped(async (sql, demo) => [...(await sql<CashMonth[]>`with p as (select id from projects where project_code = ${code} and is_demo = ${demo}), m as (
    select received_on as d, amount as a, 0 as b from payment_receipts where project_id in (select id from p) and voided_at is null
    union all select paid_on, 0, amount from supplier_payments where project_id in (select id from p) and voided_at is null
    union all select (o.issued_at at time zone 'Asia/Kuala_Lumpur')::date, 0, c.actual from purchase_orders o join purchase_line_costs c on c.po_id = o.id where o.project_id in (select id from p) and o.kind = 'direct' and o.status = 'closed')
  select to_char(d, 'YYYY-MM') as month, sum(a)::float8 as in, sum(b)::float8 as out from m group by 1 order by 1`)]);

export const getFinanceExport = (what: string) => scoped(async (sql, demo): Promise<Record<string, unknown>[] | null> => {
  switch (what) {
    case "invoices": return [...(await sql`select i.invoice_no, i.accounts_ref as accounting_or_einvoice_no, i.status, p.project_code, p.name as project, c.name as client, i.title, i.issued_on, i.due_on, i.claimed, i.retention, (i.total - i.sst)::numeric(14,2) as before_sst, i.sst_rate, i.sst, i.total, case when i.status = 'issued' then m.amount_received end as received, i.void_reason from client_invoices i join projects p on p.id = i.project_id join clients c on c.id = p.client_id left join project_milestones m on m.id = i.milestone_id where i.is_demo = ${demo} order by i.invoice_no`)];
    case "bills": return [...(await sql`select b.bill_no, b.status, s.name as supplier, o.po_no, p.project_code, p.name as project, b.billed_on, b.due_on, b.total, b.retention, b.released_on as retention_released_on, coalesce((select sum(y.amount) from supplier_payments y where y.bill_id = b.id and y.voided_at is null), 0) as paid, app.bill_balance(b) as to_pay, b.mismatch, b.reason, b.void_reason from supplier_bills b join suppliers s on s.id = b.supplier_id join purchase_orders o on o.id = b.po_id join projects p on p.id = b.project_id where b.is_demo = ${demo} order by b.billed_on, b.bill_no`)];
    case "supplier-payments": return [...(await sql`select y.paid_on, s.name as supplier, b.bill_no, p.project_code, y.amount, y.method, y.reference, e.full_name as recorded_by, y.voided_at is not null as void, y.void_reason from supplier_payments y join supplier_bills b on b.id = y.bill_id join suppliers s on s.id = b.supplier_id join projects p on p.id = y.project_id join employees e on e.id = y.recorded_by where p.is_demo = ${demo} order by y.paid_on, y.created_at`)];
    default: return null;
  }
});
