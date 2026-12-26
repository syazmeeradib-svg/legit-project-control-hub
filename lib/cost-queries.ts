import "server-only";
import type { Tx } from "./db";
import { currentUser, type SessionUser } from "./auth";
import type { BudgetLine, DeliveryRow, PoLine, ProjectCost, PurchaseItem, PurchaseRow, Supplier } from "./domain";
import { scoped, version } from "./queries";

/** What the interface may offer. The database checks the same rules again on every read and write. */
export async function costAccess(user?: SessionUser | null) {
  const u = user ?? (await currentUser());
  return { see: !!u?.canSeeCost, buy: !!u?.canBuy };
}

const costColumns = (sql: Tx) => sql`
  c.project_code as code, c.name, c.status, c.stage, c.contract_value::float8 as contract, c.client_sst::float8 as sst, c.quotation_ref as "quotationRef", c.quotation_date as "quotationDate",
  c.budget_locked_at is not null as locked, c.changes::float8 as changes, c.revenue::float8 as revenue, c.lines, c.original::float8 as original, c.budget::float8 as budget, c.committed::float8 as committed, c.forecast::float8 as forecast,
  c.over_lines as "overLines", c.provisional_open as "provisionalOpen", c.margin::float8 as margin, c.margin_pct::float8 as "marginPct"`;

export const getCosts = () => scoped(async (sql, demo) => [...(await sql<ProjectCost[]>`
  select ${costColumns(sql)} from project_costs c where c.is_demo = ${demo} and c.status <> 'cancelled' order by (c.status = 'active') desc, c.margin_pct nulls last, c.project_code`)]);

export const getProjectCost = (code: string) => scoped(async (sql, demo) => {
  const [c] = await sql<ProjectCost[]>`select ${costColumns(sql)} from project_costs c where c.is_demo = ${demo} and c.project_code = ${code}`;
  return c ?? null;
});

/** Open orders come first, so what drops out is old and finished. The page says so. */
export const ORDERS_SHOWN = 300;
const purchases = async (sql: Tx, demo: boolean, code: string | null, id: string | null = null): Promise<PurchaseRow[]> => {
  const rows = await sql<Omit<PurchaseRow, "items">[]>`
    select o.id, o.po_no as no, o.kind, o.status, p.project_code as "projectCode", p.name as "projectName", p.status = 'active' as "projectActive", o.supplier_id as "supplierId", s.name as supplier, o.expected_on as expected,
      o.task_id as "taskId", t.title as task, m.title as milestone, m.due_date as "milestoneDue", o.receipt_ref as "receiptRef", o.notes, o.over_reason as "overReason", o.cancel_reason as "cancelReason",
      (o.issued_at at time zone 'Asia/Kuala_Lumpur')::date as "issuedOn", i.full_name as "issuedBy", c.full_name as "createdBy", ${version(sql, "o")} as version, x.total::float8 as total
    from purchase_orders o join projects p on p.id = o.project_id join suppliers s on s.id = o.supplier_id join employees c on c.id = o.created_by left join employees i on i.id = o.issued_by
    left join project_tasks t on t.id = o.task_id left join project_milestones m on m.id = t.milestone_id left join (select po_id, sum(total) as total from purchase_order_lines group by 1) x on x.po_id = o.id
    where o.is_demo = ${demo} and (${code}::text is null or p.project_code = ${code}) and (${id}::uuid is null or o.id = ${id})
    order by array_position(array['issued','draft','closed','cancelled'], o.status), o.expected_on nulls last, o.created_at desc limit ${ORDERS_SHOWN}`;
  const items = await sql<PurchaseItem[]>`select id, po_id as "poId", description, qty::float8 as qty, unit, accepted::float8 as accepted, rejected::float8 as rejected
    from app.purchase_items(${demo}, ${code ? sql`(select id from projects where project_code = ${code})` : null})`;
  const by = Map.groupBy(items, (i) => i.poId);
  return rows.map((r) => ({ ...r, items: by.get(r.id) ?? [] }));
};
export const getPurchases = () => scoped((sql, demo) => purchases(sql, demo, null));
export const getProjectPurchases = (code: string) => scoped((sql, demo) => purchases(sql, demo, code));

/** Budget lines with what is committed on each. Empty for people who may not see cost. */
const budget = async (sql: Tx, demo: boolean, code: string) => [...(await sql<BudgetLine[]>`
  select b.id, b.trade, b.description, b.qty::float8 as qty, b.unit, b.unit_cost::float8 as "unitCost", b.amount::float8 as amount, b.provisional, b.buying_done as done, b.change_id as "changeId", t.title as change,
    coalesce(t.change_state = 'approved', false) as "changeApproved", b.original_amount::float8 as original, b.change_reason as reason, x.budget::float8 as budget, x.committed::float8 as committed, x.forecast::float8 as forecast, ${version(sql, "b")} as version
  from project_budget_lines b join budget_line_costs x on x.id = b.id join projects p on p.id = b.project_id left join project_tasks t on t.id = b.change_id
  where p.project_code = ${code} and p.is_demo = ${demo} order by b.trade, b.created_at, b.sort, b.id`)];

export const getProjectCosts = (code: string) => scoped(async (sql, demo) => {
  const [cost] = await sql<ProjectCost[]>`select ${costColumns(sql)} from project_costs c where c.is_demo = ${demo} and c.project_code = ${code}`;
  if (!cost) return null;
  const changes = await sql<{ id: string; title: string }[]>`select t.id, t.title from project_tasks t join projects p on p.id = t.project_id where p.project_code = ${code} and p.is_demo = ${demo} and t.category = 'change_request' and t.change_state <> 'rejected' order by t.created_at`;
  return { cost, lines: await budget(sql, demo, code), orders: await purchases(sql, demo, code), changes: [...changes] };
});

/** Everything the order form needs for one project. */
export const getOrderOptions = (code: string) => scoped(async (sql, demo) => {
  const [p] = await sql`select id, name from projects where project_code = ${code} and is_demo = ${demo} and status <> 'cancelled'`;
  if (!p) return null;
  const tasks = await sql<{ id: string; title: string; due: string | null }[]>`select t.id, t.title, t.due_date as due from project_tasks t where t.project_id = ${p.id} and t.category = 'procurement' and t.status not in ('completed','cancelled')
    and not exists (select from purchase_orders o where o.task_id = t.id and o.status <> 'cancelled') order by t.due_date`;
  const suppliers = await sql<{ id: string; name: string }[]>`select id, name from suppliers where is_demo = ${demo} and is_active order by name`;
  return { code, name: p.name as string, lines: await budget(sql, demo, code), tasks: [...tasks], suppliers: [...suppliers] };
});
export const getOrderProjects = () => scoped(async (sql, demo) => [...(await sql<{ code: string; name: string; lines: number }[]>`
  select project_code as code, name, lines from project_costs where is_demo = ${demo} and status in ('active','on_hold') order by name`)]);

export const getPurchase = (id: string) => scoped(async (sql, demo) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [order] = await purchases(sql, demo, null, id);
  if (!order) return null;
  const [{ today }] = await sql`select app.today() as today`;
  const lines = await sql<PoLine[]>`select l.id, l.budget_line_id as "budgetLineId", b.description as "budgetLine", l.description, l.qty::float8 as qty, l.unit, l.unit_price::float8 as "unitPrice", l.tax::float8 as tax, l.total::float8 as total,
      l.is_adjustment as adjustment, l.reason, c.accepted::float8 as accepted, c.committed::float8 as committed
    from purchase_order_lines l join project_budget_lines b on b.id = l.budget_line_id join purchase_line_costs c on c.id = l.id where l.po_id = ${id} order by l.is_adjustment, l.sort, l.created_at`;
  const deliveries = await sql<DeliveryRow[]>`select d.id, d.line_id as "lineId", i.description as item, i.unit, d.received_on as on, d.do_no as "doNo", d.accepted::float8 as accepted, d.rejected::float8 as rejected, d.remark, e.full_name as by, d.received_by as "byId", v.full_name as "voidedBy", d.void_reason as "voidReason"
    from deliveries d join app.purchase_items(${demo}) i on i.id = d.line_id join employees e on e.id = d.received_by left join employees v on v.id = d.voided_by where d.po_id = ${id} order by d.received_on desc, d.created_at desc`;
  const [supplier] = await sql<Pick<Supplier, "name" | "contact" | "phone" | "email" | "terms">[]>`select name, contact, phone, email, terms from suppliers where id = ${order.supplierId}`;
  const [site] = await sql`select site_location as location from projects where project_code = ${order.projectCode}`;
  return { order, today: today as string, lines: [...lines], deliveries: [...deliveries], supplier, location: site.location as string };
});

export const getSuppliers = () => scoped(async (sql, demo) => [...(await sql<Supplier[]>`
  select s.id, s.name, s.kind, s.contact, s.phone, s.email, s.terms, s.is_active as active, (select count(*)::int from purchase_orders o where o.supplier_id = s.id and o.status <> 'cancelled') as orders, ${version(sql, "s")} as version
  from suppliers s where s.is_demo = ${demo} order by s.is_active desc, s.name`)]);

/** CSV rows. The views return nothing to people who may not see cost. */
export const getCostExport = (what: string) => scoped(async (sql, demo): Promise<Record<string, unknown>[] | null> => {
  switch (what) {
    case "margin": return [...(await sql`select project_code, name, status, contract_value, changes as approved_changes, client_sst, revenue, original as agreed_budget, budget, committed, forecast, margin as margin_before_staff_and_overheads, margin_pct, over_lines as lines_over_budget, budget_locked_at is not null as budget_locked from project_costs where is_demo = ${demo} order by project_code`)];
    case "budget": return [...(await sql`select p.project_code, b.trade, b.description, b.qty, b.unit, b.unit_cost, b.amount, b.original_amount as agreed_amount, x.budget, x.committed, x.forecast, b.provisional, b.buying_done, b.change_reason from project_budget_lines b join budget_line_costs x on x.id = b.id join projects p on p.id = b.project_id where p.is_demo = ${demo} order by p.project_code, b.trade`)];
    case "purchases": return [...(await sql`select p.project_code, o.po_no, o.kind, o.status, s.name as supplier, o.expected_on, l.description, l.qty, l.unit, l.unit_price, l.tax, l.total, l.is_adjustment, l.reason, c.accepted, c.committed, b.trade as budget_trade, b.description as budget_line from purchase_order_lines l join purchase_orders o on o.id = l.po_id join purchase_line_costs c on c.id = l.id join suppliers s on s.id = o.supplier_id join projects p on p.id = o.project_id join project_budget_lines b on b.id = l.budget_line_id where p.is_demo = ${demo} order by p.project_code, o.po_no, l.sort`)];
    default: return null;
  }
});
