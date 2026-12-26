// Budget, orders and deliveries: rules the database must hold whatever the interface does. Local database with demo data.
import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 4, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}; type Q = postgres.TransactionSql;
class Undo extends Error {}
async function as(id: string, run: (q: Q) => Promise<void>) { try { await sql.begin(async (q) => { await q`select set_config('app.employee_id', ${id}, true)`; await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const refused = (q: Q, c: string, run: (s: Q) => PromiseLike<unknown>) => assert.rejects(q.savepoint(async (s) => { await run(s); }), (e: unknown) => (e as { code: string }).code === c || (console.error(e), false));
before(async () => { for (const [k, r, d] of [["admin", "admin", null], ["pm", "project_manager", null], ["designer", "designer", null], ["viewer", "viewer", null], ["accounts", "designer", "Accounts"], ["buyer", "client_contact", "Admin & Purchasing"], ["boss", "management", null]] as const) {
  const [e] = await sql`insert into employees (full_name, email, role_code, department_id) values (${"C " + k}, ${`c.${k}@test.local`}, ${r}, (select id from departments where name = ${d})) on conflict (email) do update set role_code = ${r}, department_id = excluded.department_id returning id`; who[k] = e.id; } });
after(() => sql.end());

/** One fresh demo project: contract 100,000, two budget lines of 40,000 and 20,000. */
async function setup(q: Q, me = who.admin, lock = true) {
  const [c] = await q`insert into clients (client_code, name, is_demo) values (${randomUUID()}, 'Costs client', true) returning id`;
  const [p] = await q`insert into projects (project_code, client_id, name, site_location, region, contract_value, is_demo) values (${"C-" + randomUUID().slice(0, 8)}, ${c.id}, 'Costs test', 'Kajang', 'klang_valley', 100000, true) returning id`;
  const line = async (d: string, n: string, cost: string) => (await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, created_by) values (${p.id}, 'Carpentry', ${d}, ${n}, 'nos', ${cost}, ${me}) returning id`)[0].id as string;
  const a = await line("Cabinet", "10", "4000"), b = await line("Tile", "1000", "20");
  if (lock) await q`update projects set budget_locked_at = now(), budget_locked_by = ${me} where id = ${p.id}`;
  const [s] = await q`insert into suppliers (name, is_demo, created_by) values (${"S " + randomUUID()}, true, ${me}) returning id`;
  return { p: p.id as string, a, b, s: s.id as string };
}
type S = Awaited<ReturnType<typeof setup>>;
const act = async (q: Q, id: string, run: () => PromiseLike<unknown>) => { const [b] = await q`select current_setting('app.employee_id', true) as id`; await q`select set_config('app.employee_id', ${id}, true)`; await run(); await q`select set_config('app.employee_id', ${b.id}, true)`; };
/** A draft order behind an approved request. Orders need one since 0013; the approval itself is tested in approval.test.ts. */
async function order(q: Q, x: S, budget: string, n: string, price: string, { kind = "supply", tax = "0", me = who.admin, task = null as string | null } = {}) {
  const [r] = await q`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, true, ${kind}, 'Goods', ${me}) returning id`;
  const [i] = await q`insert into purchase_request_lines (request_id, project_id, description, qty, unit) values (${r.id}, ${x.p}, 'Goods', ${n}, 'nos') returning id`;
  await act(q, who.buyer, async () => {
    const [b] = await q`insert into supplier_quotes (request_id, project_id, is_demo, supplier_id, ref, created_by) values (${r.id}, ${x.p}, true, ${x.s}, 'INV-1', ${who.buyer}) returning id`;
    await q`insert into supplier_quote_lines (quote_id, request_id, project_id, line_id, unit_price, tax) values (${b.id}, ${r.id}, ${x.p}, ${i.id}, ${price}, ${tax})`;
    await q`select app.recommend_purchase(${r.id}, ${b.id}, 'Usual supplier', 'Known', ${q.json({ [i.id]: budget })})`; });
  await act(q, who.accounts, () => q`select app.review_purchase(${r.id}, true, null)`); await act(q, who.boss, () => q`select app.decide_purchase(${r.id}, 'approve', null)`);
  const [o] = await q`insert into purchase_orders (project_id, is_demo, supplier_id, kind, expected_on, task_id, receipt_ref, created_by, request_id) values (${x.p}, true, ${x.s}, ${kind}, app.today() + 5, ${task}, ${kind === "direct" ? "INV-1" : null}, ${me}, ${r.id}) returning id`;
  const [l] = await q`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, tax, created_by) values (${o.id}, ${x.p}, ${budget}, 'Goods', ${n}, 'nos', ${price}, ${tax}, ${me}) returning id`;
  return { o: o.id as string, l: l.id as string };
}
/** The bill came out higher: asked, reviewed, approved and recorded. */
async function more(q: Q, x: S, o: string, amount: string, buyer = who.buyer) {
  const id = randomUUID(); await act(q, buyer, () => q`select app.request_increase(${id}, ${o}, ${x.b}, ${amount}, 'Bill was higher', 'Known')`);
  await act(q, who.accounts, () => q`select app.review_purchase(${id}, true, null)`); await act(q, who.boss, () => q`select app.decide_purchase(${id}, 'approve', null)`); await act(q, buyer, () => q`select app.order_purchase(${id}, null, null, null)`);
}
const issue = (q: Q, id: string, reason: string | null = null) => q`update purchase_orders set status = case kind when 'direct' then 'closed' else 'issued' end, over_reason = ${reason} where id = ${id} returning po_no, issued_by`;
const got = (q: Q, x: S, r: { o: string; l: string }, accepted: string, { rejected = "0", me = who.admin, on = "2026-01-01", id = randomUUID() as string } = {}) => q`insert into deliveries (id, line_id, po_id, project_id, received_on, accepted, rejected, received_by) values (${id}, ${r.l}, ${r.o}, ${x.p}, ${on}, ${accepted}, ${rejected}, ${me})`;
const cost = async (q: Q, x: S) => (await q`select revenue::text, original::text, budget::text, committed::text, forecast::text, margin::text, margin_pct::text, over_lines from project_costs where id = ${x.p}`)[0];

test("the whole chain matches a hand calculation to the sen", () => as(who.admin, async (q) => {
  const x = await setup(q); assert.deepEqual(await cost(q, x), { revenue: "100000.00", original: "60000.00", budget: "60000.00", committed: "0.00", forecast: "60000.00", margin: "40000.00", margin_pct: "40.0", over_lines: 0 });
  // The client approves a change worth 5,000 that costs 3,000.
  const [t] = await q`insert into project_tasks (project_id, category, title, change_state) values (${x.p}, 'change_request', 'Extra shelf', 'requested') returning id`;
  await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, change_id, change_reason, created_by) values (${x.p}, 'Carpentry', 'Extra shelf', 1, 'lot', 3000, ${t.id}, 'Client change', ${who.admin})`;
  assert.equal((await cost(q, x)).budget, "60000.00", "a change nobody approved adds no budget");
  await q`update project_tasks set change_state = 'approved', change_amount = 5000, approved_by_client = 'Mr A', approved_on = app.today(), approval_evidence = 'WhatsApp' where id = ${t.id}`;
  await q`insert into project_milestones (project_id, kind, title, amount_due, amount_received, change_id) values (${x.p}, 'payment', 'Change', 5000, 0, ${t.id})`;
  await q`update projects set client_sst = 1000 where id = ${x.p}`; // 100,000 + 5,000 - 1,000
  const c1 = await cost(q, x); assert.deepEqual([c1.revenue, c1.budget, c1.margin], ["104000.00", "63000.00", "41000.00"]);
  // 700 of 1,000 tiles at 19.99 plus 1,199.40 SST = 21,189.40, which is 1,189.40 over the 20,000 budget.
  const r = await order(q, x, x.b, "1000", "19.99", { tax: "1199.40" }); assert.equal((await cost(q, x)).committed, "0.00", "a draft commits nothing");
  await issue(q, r.o, "Tile price went up"); assert.deepEqual([(await cost(q, x)).committed, (await cost(q, x)).over_lines], ["21189.40", 1]);
  await got(q, x, r, "300"); await got(q, x, r, "400", { rejected: "50" });
  await q`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, is_adjustment, reason) values (${r.o}, ${x.p}, ${x.b}, 'Reduction', 1, 'lot', -100.50, true, 'Discount for chips')`;
  await q`update purchase_orders set status = 'closed' where id = ${r.o}`; // round(21189.40 x 700 / 1000, 2) - 100.50 = 14,832.58 - 100.50
  assert.equal((await cost(q, x)).committed, "14732.08");
  await q`update project_budget_lines set buying_done = true where id = ${x.b}`; // forecast 40,000 + 14,732.08 + 3,000
  const c2 = await cost(q, x); assert.deepEqual([c2.forecast, c2.margin, c2.margin_pct], ["57732.08", "46267.92", "44.5"]);
}));
test("a designer finds no price anywhere, but can record what arrived", () => as(who.admin, async (q) => {
  const x = await setup(q), r = await order(q, x, x.b, "10", "77.77"); await issue(q, r.o);
  await q`select set_config('app.employee_id', ${who.designer}, true)`;
  for (const t of ["project_budget_lines", "purchase_order_lines", "purchase_line_costs", "budget_line_costs", "project_costs"]) assert.equal((await q`select 1 from ${q(t)}`).length, 0, t);
  assert.equal((await q`select 1 from audit_log where record_type in ('project_budget_lines','purchase_order_lines')`).length, 0);
  assert.equal((await q`select 1 from audit_log where project_id = ${x.p} and (coalesce(old_values::text,'') || coalesce(new_values::text,'')) like '%77.77%'`).length, 0);
  const [i] = await q`select * from app.purchase_items(true, ${x.p})`; assert.deepEqual(Object.keys(i).sort(), ["accepted", "description", "id", "po_id", "project_id", "qty", "rejected", "sort", "unit"]);
  await got(q, x, r, "4", { me: who.designer }); assert.equal((await q`select accepted::text n from app.purchase_items(true, ${x.p})`)[0].n, "4.00");
  await refused(q, "42501", (s) => s`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, change_reason) values (${x.p}, 'Other', 'Mine', 1, 'lot', 1, 'no right to')`);
  await refused(q, "42501", (s) => s`insert into purchase_orders (project_id, is_demo, supplier_id, kind, created_by) values (${x.p}, true, ${x.s}, 'supply', ${who.designer})`);
  assert.equal((await q`update purchase_orders set status = 'cancelled', cancel_reason = 'mine' returning id`).length, 0);
  await refused(q, "42501", (s) => s`update projects set client_sst = 5 where id = ${x.p}`);
}));
test("who may see and who may buy", () => as(who.admin, async (q) => {
  const x = await setup(q); for (const [k, see, buy] of [["admin", 1, 1], ["boss", 1, 1], ["pm", 1, 1], ["accounts", 1, 0], ["buyer", 1, 1], ["designer", 0, 0], ["viewer", 0, 0]] as const) {
    await q`select set_config('app.employee_id', ${who[k]}, true)`; const [a] = await q`select app.can_see_cost()::int see, app.can_buy()::int buy`; assert.deepEqual([k, a.see, a.buy], [k, see, buy]); assert.equal((await q`select 1 from project_costs where id = ${x.p}`).length, see, k); }
  await q`select set_config('app.employee_id', ${who.accounts}, true)`; await refused(q, "42501", (s) => s`insert into suppliers (name, is_demo) values ('Accounts supplier', true)`);
  await q`select set_config('app.employee_id', '', true)`; assert.equal((await q`select 1 from suppliers`).length, 0); assert.equal((await q`select * from app.purchase_items(true)`).length, 0);
}));
test("a locked budget keeps the agreed amounts and asks why", () => as(who.admin, async (q) => {
  const x = await setup(q); await refused(q, "LP003", (s) => s`update project_budget_lines set unit_cost = 4100 where id = ${x.a}`);
  await q`update project_budget_lines set unit_cost = 4100, change_reason = 'Thicker board' where id = ${x.a}`; const c = await cost(q, x); assert.deepEqual([c.original, c.budget], ["60000.00", "61000.00"]);
  await refused(q, "23514", (s) => s`delete from project_budget_lines where id = ${x.b}`); await refused(q, "23514", (s) => s`update project_budget_lines set original_amount = 1 where id = ${x.a}`);
  await refused(q, "23514", (s) => s`update projects set budget_locked_at = null, budget_locked_by = null where id = ${x.p}`); await refused(q, "LP003", (s) => s`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost) values (${x.p}, 'Other', 'Late line', 1, 'lot', 5)`);
}));
test("going over budget needs a reason and tells management", () => as(who.pm, async (q) => {
  const x = await setup(q, who.pm), r = await order(q, x, x.b, "1000", "20.01", { me: who.pm }); await refused(q, "LP002", (s) => issue(s, r.o)); const [o] = await issue(q, r.o, "Only stock available");
  assert.match(o.po_no, /^DPO-\d{4}-\d{3}$/); assert.equal(o.issued_by, who.pm);
  await q`select set_config('app.employee_id', ${who.boss}, true)`; const [n] = await q`select title from notifications where kind = 'purchase_over' and project_id = ${x.p}`; assert.ok(n); assert.doesNotMatch(n.title, /20[.,]?01/);
}));
test("an issued order is frozen, and goods cannot arrive twice, early or after closing", () => as(who.admin, async (q) => {
  const x = await setup(q), r = await order(q, x, x.b, "10", "5"); await refused(q, "23514", (s) => got(s, x, r, "1")); await issue(q, r.o);
  await refused(q, "23514", (s) => s`update purchase_order_lines set unit_price = 1 where id = ${r.l}`); await refused(q, "23514", (s) => s`delete from purchase_order_lines where id = ${r.l}`); await refused(q, "23514", (s) => s`update purchase_orders set status = 'draft' where id = ${r.o}`);
  assert.equal((await q`delete from purchase_orders where id = ${r.o} returning id`).length, 0);
  await got(q, x, r, "6"); await refused(q, "23514", (s) => got(s, x, r, "4.01")); await refused(q, "23514", (s) => got(s, x, r, "1", { on: "2999-01-01" })); await refused(q, "42501", (s) => got(s, x, r, "1", { me: who.designer }));
  await refused(q, "23514", (s) => s`update purchase_orders set status = 'cancelled', cancel_reason = 'changed mind' where id = ${r.o}`); await refused(q, "23514", (s) => s`update deliveries set accepted = 1 where po_id = ${r.o}`);
  await q`update deliveries set voided_at = now(), voided_by = ${who.admin}, void_reason = 'typo' where po_id = ${r.o}`; await got(q, x, r, "10"); await q`update purchase_orders set status = 'closed' where id = ${r.o}`; await refused(q, "23514", (s) => got(s, x, r, "0", { rejected: "1" }));
}));
test("records of two projects or two workspaces never mix", () => as(who.admin, async (q) => {
  const x = await setup(q), y = await setup(q); await refused(q, "23503", (s) => order(s, x, y.a, "1", "1"));
  const [live] = await q`insert into suppliers (name, is_demo) values (${"Live " + randomUUID()}, false) returning id`; await refused(q, "23503", (s) => order(s, { ...x, s: live.id }, x.a, "1", "1"));
  await refused(q, "23503", async (s) => { await s`insert into purchase_orders (project_id, is_demo, supplier_id, kind, created_by) values (${x.p}, false, ${live.id}, 'supply', ${who.admin})`; });
}));
test("the linked work item follows the order", () => as(who.admin, async (q) => {
  const x = await setup(q), [t] = await q`insert into project_tasks (project_id, category, title, due_date) values (${x.p}, 'procurement', 'Order tile', app.today()) returning id`, r = await order(q, x, x.b, "10", "5", { task: t.id });
  const now = async () => (await q`select status::text, due_date = app.today() + 5 as moved from project_tasks where id = ${t.id}`)[0]; await issue(q, r.o); assert.deepEqual(await now(), { status: "in_progress", moved: true });
  const id = randomUUID(); await got(q, x, r, "10", { id }); assert.equal((await now()).status, "completed"); await q`update deliveries set voided_at = now(), voided_by = ${who.admin}, void_reason = 'wrong site' where id = ${id}`; assert.equal((await now()).status, "in_progress");
}));
test("something already bought counts at once and needs its receipt number", () => as(who.admin, async (q) => {
  const x = await setup(q), r = await order(q, x, x.b, "1", "250", { kind: "direct" }); await refused(q, "23514", (s) => s`update purchase_orders set status = 'closed', receipt_ref = null where id = ${r.o}`); await issue(q, r.o); assert.equal((await cost(q, x)).committed, "250.00");
}));
test("a closed project takes no new order, and an open order keeps a project open", () => as(who.admin, async (q) => {
  const x = await setup(q), r = await order(q, x, x.b, "10", "5"), draft = await order(q, x, x.b, "10", "5"), bill = await order(q, x, x.b, "1", "5", { kind: "direct" }); await issue(q, r.o);
  await refused(q, "23514", (s) => s`update projects set status = 'completed' where id = ${x.p}`);
  await got(q, x, r, "10"); await q`update purchase_orders set status = 'closed' where id = ${r.o}`; await q`update projects set status = 'completed' where id = ${x.p}`;
  await refused(q, "23514", (s) => issue(s, draft.o)); await refused(q, "23514", (s) => order(s, x, x.b, "1", "1")); await issue(q, bill.o);
}));
test("a reversed client change stops counting on both sides of the margin", () => as(who.admin, async (q) => {
  const x = await setup(q), [t] = await q`insert into project_tasks (project_id, category, title, change_state, change_amount, approved_by_client, approved_on, approval_evidence) values (${x.p}, 'change_request', 'Extra', 'approved', 5000, 'Mr A', app.today(), 'WhatsApp') returning id`;
  await q`insert into project_milestones (project_id, kind, title, amount_due, amount_received, change_id) values (${x.p}, 'payment', 'Change', 5000, 0, ${t.id})`;
  await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, change_id, change_reason, created_by) values (${x.p}, 'Other', 'Extra', 1, 'lot', 3000, ${t.id}, 'Change', ${who.admin})`;
  const a = await cost(q, x); assert.deepEqual([a.revenue, a.budget, a.margin], ["105000.00", "63000.00", "42000.00"]);
  await q`select app.reverse_change(${x.p}, ${t.id}, 'Client withdrew')`; const b = await cost(q, x); assert.deepEqual([b.revenue, b.budget, b.margin], ["100000.00", "60000.00", "40000.00"]);
}));
test("the late delivery notice goes when the goods arrive, and returns if that is undone", () => as(who.admin, async (q) => {
  const x = await setup(q), r = await order(q, x, x.b, "10", "5"), id = randomUUID(); await issue(q, r.o); await q`update purchase_orders set expected_on = app.today() - 2 where id = ${r.o}`;
  const live = async () => { await q`select app.refresh_my_notifications(), app.refresh_purchase_notices()`; return (await q`select 1 from notifications where project_id = ${x.p} and kind = 'purchase_overdue' and closed_at is null and read_at is null`).length; };
  assert.equal(await live(), 1); assert.equal(await live(), 1); await got(q, x, r, "10", { id }); assert.equal(await live(), 0); await q`update deliveries set voided_at = now(), voided_by = ${who.admin}, void_reason = 'wrong site' where id = ${id}`; assert.equal(await live(), 1);
}));
test("a reduction never makes a commitment negative, open or closed", () => as(who.admin, async (q) => {
  const x = await setup(q), adjust = (s: Q, o: string, amount: string, budget = x.b) => s`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, is_adjustment, reason) values (${o}, ${x.p}, ${budget}, 'Change', 1, 'lot', ${amount}, true, 'Agreed with supplier')`;
  const r = await order(q, x, x.b, "100", "100"); await issue(q, r.o); await got(q, x, r, "10"); await adjust(q, r.o, "-9000");
  await refused(q, "23514", (s) => s`update purchase_orders set status = 'closed' where id = ${r.o}`); await refused(q, "23514", (s) => adjust(s, r.o, "8000")); await more(q, x, r.o, "8000"); await q`update purchase_orders set status = 'closed' where id = ${r.o}`; assert.equal((await cost(q, x)).committed, "0.00");
  await refused(q, "23514", (s) => adjust(s, r.o, "-0.01")); const n = await order(q, x, x.b, "1", "500"); await issue(q, n.o); await refused(q, "23514", (s) => adjust(s, n.o, "-1", x.a));
}));
test("an adjustment over budget tells management", () => as(who.pm, async (q) => {
  const x = await setup(q, who.pm), r = await order(q, x, x.b, "1", "1", { me: who.pm }); await issue(q, r.o);
  const told = async () => { await q`select set_config('app.employee_id', ${who.boss}, true)`; const n = await q`select title from notifications where kind = 'purchase_over' and project_id = ${x.p}`; await q`select set_config('app.employee_id', ${who.pm}, true)`; return n; };
  await more(q, x, r.o, "19999"); assert.equal((await told()).length, 0); await more(q, x, r.o, "0.01"); const n = await told(); assert.equal(n.length, 1); assert.doesNotMatch(n[0].title, /19,?999|20,?000/);
}));
test("goods cannot be recorded on another order, project or workspace", () => as(who.admin, async (q) => {
  const x = await setup(q), y = await setup(q), a = await order(q, x, x.b, "10", "5"), b = await order(q, y, y.b, "10", "5"); await issue(q, a.o); await issue(q, b.o);
  await refused(q, "23514", (s) => got(s, x, { o: a.o, l: b.l }, "1")); await refused(q, "23514", (s) => got(s, y, { o: a.o, l: a.l }, "1"));
}));
test("locking leaves out a change the client has not approved", () => as(who.admin, async (q) => {
  const x = await setup(q, who.admin, false), [t] = await q`insert into project_tasks (project_id, category, title, change_state) values (${x.p}, 'change_request', 'Extra', 'requested') returning id`;
  await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, change_id, created_by) values (${x.p}, 'Other', 'Extra', 1, 'lot', 3000, ${t.id}, ${who.admin})`; await q`update projects set budget_locked_at = now(), budget_locked_by = ${who.admin} where id = ${x.p}`; assert.equal((await cost(q, x)).original, "60000.00");
}));
test("two orders issued at the same moment cannot both slip under the budget", async () => {
  let x!: S, r1!: { o: string; l: string }, r2!: { o: string; l: string };
  await sql.begin(async (q) => { await q`select set_config('app.employee_id', ${who.admin}, true)`; x = await setup(q); r1 = await order(q, x, x.b, "1", "15000"); r2 = await order(q, x, x.b, "1", "15000"); });
  const go = (id: string) => sql.begin(async (q) => { await q`select set_config('app.employee_id', ${who.admin}, true)`; await q`set local role id_cos_app`; await issue(q, id); await q`select pg_sleep(0.2)`; });
  const out = await Promise.allSettled([go(r1.o), go(r2.o)]); assert.deepEqual(out.map((o) => o.status).sort(), ["fulfilled", "rejected"]); assert.equal(((out.find((o) => o.status === "rejected") as PromiseRejectedResult).reason as { code: string }).code, "LP002");
  // These orders had to be saved for real, so the project is taken out again. The browser tests count the demo projects.
  await sql.begin(async (q) => { const tables = ["purchase_order_lines", "purchase_orders", "purchase_requests", "purchase_request_lines", "supplier_quotes", "supplier_quote_lines", "project_budget_lines", "projects"]; for (const t of tables) await q`alter table ${q(t)} disable trigger user`;
    await q`update purchase_requests set status = 'cancelled', quote_id = null where project_id = ${x.p}`;
    for (const t of ["purchase_order_lines", "purchase_orders", "purchase_decisions", "supplier_quote_lines", "supplier_quotes", "purchase_request_lines", "purchase_requests", "project_budget_lines", "notifications", "audit_log"]) await q`delete from ${q(t)} where project_id = ${x.p}`; await q`delete from projects where id = ${x.p}`; await q`delete from suppliers where id = ${x.s}`; for (const t of tables) await q`alter table ${q(t)} enable trigger user`; });
});
