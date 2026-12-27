// Invoices, SST, retention, supplier bills and actual cost: rules the database must hold whatever the interface does.
import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 4, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}; type Q = postgres.TransactionSql;
class Undo extends Error {}
const be = (q: Q, k: string) => q`select set_config('app.employee_id', ${who[k] ?? ""}, true)`;
async function as(k: string, run: (q: Q) => Promise<void>) { try { await sql.begin(async (q) => { await be(q, k); await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const refused = (q: Q, c: string, text: RegExp | null, run: (s: Q) => PromiseLike<unknown>) => assert.rejects(q.savepoint(async (s) => { await run(s); }), (e: unknown) => { const x = e as { code: string; message: string }; return (x.code === c && (!text || text.test(x.message))) || (console.error(e), false); });
before(async () => {
  const people: [string, string, string | null, boolean][] = [["admin", "admin", null, false], ["pm", "project_manager", null, false], ["designer", "designer", null, false], ["buyer", "procurement", null, false], ["finance", "finance", null, false], ["accounts", "designer", "Accounts", false], ["boss", "management", null, false], ["boss2", "management", null, false], ["sales", "client_contact", null, false], ["viewer", "viewer", "Accounts", false], ["demoFin", "finance", null, true]];
  for (const [k, r, d, demo] of people) who[k] = (await sql`insert into employees (full_name, email, role_code, department_id, is_demo) values (${"F " + k}, ${`f.${k.toLowerCase()}@test.local`}, ${r}, (select id from departments where name = ${d}), ${demo}) on conflict (email) do update set role_code = ${r}, department_id = excluded.department_id returning id`)[0].id;
});
after(() => sql.end());

const DEFAULTS = { sst_on: false, sst_rate: 0, sst_no: null, retention_pct: 0, retention_cap_pct: null, retention_first_pct: 50, supplier_retention_pct: 0, invoice_days: 14, bank_details: null, plan: [{ title: "Deposit", pct: 40 }, { title: "Middle", pct: 35.5 }, { title: "Final", pct: 24.5 }] };
const settings = async (q: Q, o = {}) => { await be(q, "finance"); await q`select app.save_billing_defaults(${q.json({ ...DEFAULTS, ...o })})`; };
/** Contract 100,000.01 with the company payment plan. */
async function setup(q: Q, { demo = true, set = {}, value = "100000.01" } = {}) {
  await settings(q, set); await be(q, "pm");
  const [c] = await q`insert into clients (client_code, name, is_demo) values (${randomUUID()}, 'Finance client', ${demo}) returning id`;
  const [p] = await q`insert into projects (project_code, client_id, name, site_location, region, contract_value, is_demo) values (${"F-" + randomUUID().slice(0, 8)}, ${c.id}, 'Finance test', 'Kajang', 'klang_valley', ${value}, ${demo}) returning id`;
  await q`select app.add_payment_plan(${p.id}, ${value}, null, null)`; await be(q, "finance"); return p.id as string;
}
const stages = async (q: Q, p: string) => (await q`select id, title, amount_due::float8 as due, amount_received::float8 as got, retention, due_date as on from project_milestones where project_id = ${p} and kind = 'payment' order by sort, amount_due desc, id`) as unknown as { id: string; title: string; due: number; got: number; retention: number | null; on: string | null }[];
const total = async (q: Q, p: string) => (await q`select sum(amount_due)::text as t from project_milestones where project_id = ${p} and kind = 'payment'`)[0].t;
const claim = async (q: Q, stage: string, o: { amount?: number | null; ret?: number | null; id?: string; due?: string } = {}) => { const id = o.id ?? randomUUID(); const [r] = await q`select app.issue_invoice(${id}, ${stage}, ${o.amount ?? null}, null, app.today(), app.today() + 14, ${o.ret ?? null}, null, null, null) as no`; return { id, no: r.no as string }; };
const inv = async (q: Q, id: string) => (await q`select claimed::float8 as claimed, retention::float8 as ret, retention_1::float8 as one, sst::float8 as sst, sst_rate::float8 as rate, total::float8 as total, status from client_invoices where id = ${id}`)[0];
const voided = (q: Q, id: string) => q`select app.void_invoice(${id}, 'Wrong amount')`;
const receive = (q: Q, p: string, m: string, amount: number) => q`insert into payment_receipts (id, project_id, milestone_id, amount, received_on, method, recorded_by) values (${randomUUID()}, ${p}, ${m}, ${amount}, app.today(), 'cheque', ${who.finance})`;

test("the plan follows the settings, to the sen, and only comes to 100%", () => as("finance", async (q) => {
  const p = await setup(q); assert.deepEqual((await stages(q, p)).map((s) => [s.title, s.due]), [["Deposit", 40000], ["Middle", 35500], ["Final", 24500.01]]);
  await refused(q, "23514", /exactly 100%/, (s) => settings(s, { plan: [{ title: "Half", pct: 50 }] })); await refused(q, "23514", null, (s) => settings(s, { sst_on: true, sst_rate: 0 }));
  for (const k of ["pm", "designer", "sales", "admin", "viewer", "buyer"]) { await be(q, k); await refused(q, "42501", null, (s) => s`select app.save_billing_defaults(${s.json(DEFAULTS)})`); }
}));

test("SST can be off or on, and is the part inside the total", () => as("finance", async (q) => {
  const off = await setup(q), a = await claim(q, (await stages(q, off))[0].id); assert.deepEqual([(await inv(q, a.id)).sst, (await inv(q, a.id)).total], [0, 40000]);
  const on = await setup(q, { set: { sst_on: true, sst_rate: 8 }, value: "108000" }), b = await claim(q, (await stages(q, on))[0].id), i = await inv(q, b.id); assert.deepEqual([i.total, i.sst, i.rate], [43200, 3200, 8]);
  // Changing the company setting afterwards leaves this project alone; the project itself can be switched.
  await settings(q, { sst_on: false }); const [, s2] = await stages(q, on), c = await claim(q, s2.id); assert.equal((await inv(q, c.id)).rate, 8); await voided(q, c.id);
  await q`select app.save_project_billing(${on}, false, 0, 0, null, 50)`; const d = await claim(q, s2.id); assert.equal((await inv(q, d.id)).sst, 0); assert.equal((await inv(q, b.id)).sst, 3200);
  const [cost] = await q`select client_sst::float8 as sst, revenue::float8 as revenue, invoiced::float8 as invoiced, sst_set from project_costs where id = ${on}`; assert.deepEqual([cost.sst, cost.revenue, cost.invoiced, cost.sst_set], [3200, 104800, 43200 + 38340, true]);
}));

test("part of a stage can be claimed, and the stages still come to the contract", () => as("finance", async (q) => {
  const p = await setup(q), [first] = await stages(q, p), a = await claim(q, first.id, { amount: 12345.67 }); assert.equal(await total(q, p), "100000.01");
  const now = await stages(q, p); assert.deepEqual(now.filter((s) => s.title === "Deposit").map((s) => s.due).sort((x, y) => x - y), [12345.67, 27654.33]);
  const [{ on }] = await q`select due_date = app.today() + 14 as on from project_milestones where id = ${first.id}`; assert.ok(on, "the stage is due when the invoice is");
  await refused(q, "23514", /already has an invoice/, (s) => claim(s, first.id)); await refused(q, "23514", /up to RM35,500.00/, async (s) => claim(s, now.find((x) => x.title === "Middle")!.id, { amount: 35500.01 }));
  assert.equal((await claim(q, first.id, { id: a.id })).no, a.no, "pressed twice"); await refused(q, "23514", /Void the invoice first/, (s) => s`update project_milestones set amount_due = 1 where id = ${first.id}`); await refused(q, "23514", /Void the invoice first/, async (s) => { await be(s, "pm"); await s`delete from project_milestones where id = ${first.id}`; });
  await receive(q, p, first.id, 2345.67); assert.equal((await stages(q, p)).find((s) => s.id === first.id)!.got, 2345.67);
}));

test("retention moves to its own stages, up to the cap, and comes back when the invoice is voided", () => as("finance", async (q) => {
  const p = await setup(q, { set: { retention_pct: 10, retention_cap_pct: 5, retention_first_pct: 50 }, value: "100000" }), [s1, s2, s3] = await stages(q, p);
  const a = await claim(q, s1.id); assert.deepEqual([(await inv(q, a.id)).claimed, (await inv(q, a.id)).ret, (await inv(q, a.id)).total], [40000, 4000, 36000]); assert.equal(await total(q, p), "100000.00");
  const b = await claim(q, s2.id); assert.equal((await inv(q, b.id)).ret, 1000, "the cap is 5% of the contract"); const c = await claim(q, s3.id); assert.equal((await inv(q, c.id)).ret, 0);
  assert.deepEqual((await stages(q, p)).filter((s) => s.retention).map((s) => [s.retention, s.due]), [[1, 2500], [2, 2500]]); assert.equal(await total(q, p), "100000.00");
  const held = (await stages(q, p)).filter((s) => s.retention); await refused(q, "23514", /held back/, (s) => s`update project_milestones set amount_due = 1 where id = ${held[0].id}`); await refused(q, "23514", /in full/, (s) => claim(s, held[0].id, { amount: 5 }));
  await voided(q, b.id); assert.deepEqual((await stages(q, p)).filter((s) => s.retention).map((s) => s.due), [2000, 2000]); assert.equal((await stages(q, p)).find((s) => s.id === s2.id)!.due, 35500);
  await claim(q, s2.id, { ret: 0 }); const r = await claim(q, held[0].id); assert.deepEqual([(await inv(q, r.id)).total, (await inv(q, r.id)).ret], [2000, 0]);
  await refused(q, "23514", /already been invoiced/, (s) => voided(s, a.id)); await voided(q, r.id); await voided(q, a.id); assert.equal((await stages(q, p)).filter((s) => s.retention).length, 0); assert.equal(await total(q, p), "100000.00"); await refused(q, "23514", /already void/, (s) => voided(s, a.id));
}));

test("a paid stage stays consistent when its invoice is voided and issued again", () => as("finance", async (q) => {
  const p = await setup(q, { set: { retention_pct: 10 }, value: "100000" }), [s1] = await stages(q, p); await receive(q, p, s1.id, 38000);
  await refused(q, "23514", /already received/, (s) => claim(s, s1.id)); const a = await claim(q, s1.id, { ret: 2000 }); await voided(q, a.id); const [m] = (await stages(q, p)).filter((s) => s.id === s1.id); assert.deepEqual([m.due, m.got], [40000, 38000]);
}));

test("a new plan replaces only what is not invoiced or paid", () => as("finance", async (q) => {
  const p = await setup(q, { value: "100000" }), [s1, s2] = await stages(q, p); await claim(q, s1.id, { amount: 10000 }); await receive(q, p, s2.id, 500); await be(q, "pm");
  const [{ n }] = await q`select app.replan_payments(${p}, ${q.json([{ title: "Contract balance", pct: 100 }])})::float8 as n`; assert.equal(n, 54500); assert.deepEqual((await stages(q, p)).map((s) => s.due).sort((x, y) => x - y), [10000, 35500, 54500]); assert.equal(await total(q, p), "100000.00");
  await be(q, "viewer"); await refused(q, "42501", null, (s) => s`select app.replan_payments(${p}, null)`);
}));

test("only Finance and the Boss invoice, a demo person never in live, and nobody writes the tables directly", () => as("finance", async (q) => {
  const p = await setup(q, { demo: false }), [s1, s2] = await stages(q, p);
  for (const k of ["pm", "designer", "sales", "admin", "viewer", "buyer", "demoFin"]) { await be(q, k); await refused(q, "42501", null, (s) => claim(s, s1.id)); }
  await be(q, "accounts"); const a = await claim(q, s1.id); assert.match(a.no, /^INV-\d{4}-\d{3,}$/); await be(q, "boss"); const b = await claim(q, s2.id); assert.notEqual(a.no, b.no); assert.equal(Number(b.no.split("-")[2]), Number(a.no.split("-")[2]) + 1);
  for (const t of ["client_invoices", "supplier_bills", "supplier_payments", "project_billing"]) { await refused(q, "42501", null, (s) => s`update ${s(t)} set project_id = project_id`); await refused(q, "42501", null, (s) => s`delete from ${s(t)}`); }
  await be(q, "pm"); await refused(q, "23514", /Invoices were already issued/, (s) => s`update projects set contract_value = null where id = ${p}`);
  await be(q, ""); assert.equal((await q`select 1 from client_invoices`).length, 0);
}));

test("a quotation works out its SST from the rate, and the project keeps it", () => as("finance", async (q) => {
  await settings(q, { sst_on: true, sst_rate: 8 }); await be(q, "sales"); const [c] = await q`insert into clients (client_code, name, is_demo) values (${randomUUID()}, 'SST client', true) returning id`;
  const [p] = await q`insert into projects (project_code, client_id, name, site_location, region, status, target_date, is_demo) values (${"F-" + randomUUID().slice(0, 8)}, ${c.id}, 'SST', 'Kajang', 'klang_valley', 'proposal', '2027-06-30', true) returning id`;
  const [d] = await q`insert into client_quotes (project_id, is_demo, valid_until, discount, prepared_by) values (${p.id}, true, app.today() + 30, 100, ${who.sales}) returning id, sst_rate::float8 as rate`; assert.equal(d.rate, 8);
  await q`insert into client_quote_lines (quote_id, project_id, sort, area, trade, description, qty, unit, rate) values (${d.id}, ${p.id}, 0, 'Kitchen', 'Carpentry', 'Cabinet', 3, 'nos', 1000.33)`;
  await q`select app.submit_client_quote(${d.id})`; assert.equal((await q`select sst::float8 as sst from client_quotes where id = ${d.id}`)[0].sst, 232.08); // 8% of 2,900.99
  await be(q, "boss"); await q`select app.decide_client_quote(${d.id}, true, null)`; await be(q, "sales"); await q`select app.send_client_quote(${d.id}, app.today())`; await q`select app.answer_client_quote(${d.id}, true, app.today(), 'Client', 'Signed', null, 'none', null, null)`;
  assert.deepEqual({ ...(await q`select sst_on, sst_rate::float8 as rate from project_billing where project_id = ${p.id}`)[0] }, { sst_on: true, rate: 8 }); await be(q, "boss");
  assert.deepEqual({ ...(await q`select contract_value::float8 as value, client_sst::float8 as sst from project_costs where id = ${p.id}`)[0] }, { value: 3133.07, sst: 232.08 });
}));

/** An issued order of 100 at 50 plus 200 of SST: 5,200, with a budget line of 6,000. */
async function order(q: Q, { demo = true, kind = "supply" } = {}) {
  const p = await setup(q, { demo }); await be(q, "buyer");
  const [b] = await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, created_by) values (${p}, 'Tiling', 'Tiles', 1, 'lot', 6000, ${who.buyer}) returning id`, [s] = await q`insert into suppliers (name, is_demo, created_by) values (${"S " + randomUUID()}, ${demo}, ${who.buyer}) returning id`;
  await be(q, "designer"); const [r] = await q`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${p}, ${demo}, ${kind}, 'Tiles', ${who.designer}) returning id`, [i] = await q`insert into purchase_request_lines (request_id, project_id, description, qty, unit) values (${r.id}, ${p}, 'Tiles', 100, 'box') returning id`;
  await be(q, "buyer"); const [x] = await q`insert into supplier_quotes (request_id, project_id, is_demo, supplier_id, ref, created_by) values (${r.id}, ${p}, ${demo}, ${s.id}, 'Q1', ${who.buyer}) returning id`; await q`insert into supplier_quote_lines (quote_id, request_id, project_id, line_id, unit_price, tax) values (${x.id}, ${r.id}, ${p}, ${i.id}, 50, 200)`;
  await q`select app.recommend_purchase(${r.id}, ${x.id}, 'Usual supplier', 'Known', ${q.json({ [i.id]: b.id })})`; await be(q, "finance"); await q`select app.review_purchase(${r.id}, true, null)`; await be(q, "boss"); await q`select app.decide_purchase(${r.id}, 'approve', null)`;
  await be(q, "buyer"); const [o] = await q`insert into purchase_orders (project_id, is_demo, supplier_id, kind, expected_on, receipt_ref, created_by, request_id) values (${p}, ${demo}, ${s.id}, ${kind}, app.today() + 5, ${kind === "direct" ? "R1" : null}, ${who.buyer}, ${r.id}) returning id`;
  const [l] = await q`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, tax, created_by) values (${o.id}, ${p}, ${b.id}, 'Tiles', 100, 'box', 50, 200, ${who.buyer}) returning id`;
  await q`update purchase_orders set status = ${kind === "direct" ? "closed" : "issued"} where id = ${o.id}`; return { p, o: o.id as string, l: l.id as string, s: s.id as string };
}
type O = Awaited<ReturnType<typeof order>>;
const arrive = async (q: Q, x: O, n: number) => { await be(q, "designer"); await q`insert into deliveries (id, line_id, po_id, project_id, received_on, accepted, rejected, received_by) values (${randomUUID()}, ${x.l}, ${x.o}, ${x.p}, app.today(), ${n}, 0, ${who.designer})`; };
const bill = async (q: Q, x: O, amount: number, o: { by?: string; no?: string; reason?: string | null; ret?: number; id?: string } = {}) => { await be(q, o.by ?? "finance"); const id = o.id ?? randomUUID(); const [r] = await q`select app.record_bill(${id}, ${x.o}, ${o.no ?? randomUUID()}, app.today(), app.today() + 30, ${q.json([{ line: x.l, amount }])}, ${o.ret ?? 0}, ${o.reason ?? null}, null) as s`; return { id, s: r.s as string }; };
const pay = (q: Q, b: string, amount: number, id: string = randomUUID()) => q`select app.pay_bill(${id}, ${b}, ${amount}, app.today(), 'bank_transfer', 'REF')`;
const cost = async (q: Q, p: string) => { await be(q, "boss"); const [c] = await q`select committed::float8 as committed, actual::float8 as actual, forecast::float8 as forecast, paid_out::float8 as paid, owed_out::float8 as owed from project_costs where id = ${p}`; return { ...c }; };

test("a bill inside the order and the delivery is accepted, and becomes actual cost without counting twice", () => as("finance", async (q) => {
  const x = await order(q); await arrive(q, x, 50); assert.equal((await bill(q, x, 2600, { no: " INV 1" })).s, "accepted"); assert.deepEqual(await cost(q, x.p), { committed: 5200, actual: 2600, forecast: 6000, paid: 0, owed: 2600 });
  await refused(q, "23514", /already recorded/, (s) => bill(s, x, 100, { no: "inv 1", reason: "Again" })); await refused(q, "LP005", /RM2,600.00 more than what has arrived/, (s) => bill(s, x, 2600)); await arrive(q, x, 50); assert.equal((await bill(q, x, 2600)).s, "accepted"); assert.deepEqual(await cost(q, x.p), { committed: 5200, actual: 5200, forecast: 6000, paid: 0, owed: 5200 });
}));

test("a bill above the order waits for the Boss, and nobody approves their own", () => as("finance", async (q) => {
  const x = await order(q, { demo: false }); await arrive(q, x, 100); await refused(q, "LP005", /RM300.00 more than the order/, (s) => bill(s, x, 5500));
  const b = await bill(q, x, 5500, { reason: "Transport" }); assert.equal(b.s, "waiting"); assert.equal((await cost(q, x.p)).actual, 0); await be(q, "finance"); await refused(q, "23514", /moved this bill on/, (s) => pay(s, b.id, 1)); await refused(q, "42501", null, (s) => s`select app.decide_bill(${b.id}, true, null)`);
  await be(q, "boss"); assert.equal((await q`select 1 from app.bill_inbox(false) i where i = ${b.id}`).length, 1); assert.ok((await q`select 1 from notifications where employee_id = ${who.boss} and kind = 'bill' and project_id = ${x.p}`).length); await q`select app.decide_bill(${b.id}, true, null)`; assert.deepEqual(await cost(q, x.p), { committed: 5500, actual: 5500, forecast: 6000, paid: 0, owed: 5500 });
  const y = await order(q), own = await bill(q, y, 100, { by: "boss", reason: "Not arrived yet" }); await refused(q, "23514", /someone else approves/, (s) => s`select app.decide_bill(${own.id}, true, null)`); await be(q, "boss2"); await refused(q, "23514", /Say why/, (s) => s`select app.decide_bill(${own.id}, false, null)`); await q`select app.decide_bill(${own.id}, false, 'Wait for delivery')`; assert.equal((await cost(q, y.p)).actual, 0);
}));

test("payments never exceed the bill, retention waits for release, and mistakes are voided in order", () => as("finance", async (q) => {
  const x = await order(q); await arrive(q, x, 100); const b = await bill(q, x, 5200, { ret: 260 }), id = randomUUID(); await refused(q, "23514", /RM4,940.00 is left/, (s) => pay(s, b.id, 4940.01)); await pay(q, b.id, 4940, id); await pay(q, b.id, 4940, id);
  assert.deepEqual(await cost(q, x.p), { committed: 5200, actual: 5200, forecast: 6000, paid: 4940, owed: 0 }); await be(q, "finance"); await q`select app.release_bill_retention(${b.id})`; await refused(q, "23514", /Nothing is held back/, (s) => s`select app.release_bill_retention(${b.id})`); await pay(q, b.id, 260);
  await refused(q, "23514", /Void the payments first/, (s) => s`select app.void_bill(${b.id}, 'Wrong order')`); for (const r of await q`select id from supplier_payments where bill_id = ${b.id}`) await q`select app.void_supplier_payment(${r.id}, 'Bounced')`; await q`select app.void_bill(${b.id}, 'Wrong order')`; assert.deepEqual(await cost(q, x.p), { committed: 5200, actual: 0, forecast: 6000, paid: 0, owed: 0 });
}));

test("a direct purchase is already actual and paid, and bills stay with the people who see cost", () => as("finance", async (q) => {
  const d = await order(q, { kind: "direct" }); assert.deepEqual(await cost(q, d.p), { committed: 5200, actual: 5200, forecast: 6000, paid: 5200, owed: 0 }); await refused(q, "23514", /has no bill/, (s) => bill(s, d, 1));
  const x = await order(q, { demo: false }); await arrive(q, x, 100); const b = await bill(q, x, 5200), seen = async (k: string) => { await be(q, k); return (await q`select 1 from supplier_bills where id = ${b.id}`).length + (await q`select 1 from supplier_bill_lines where bill_id = ${b.id}`).length + (await q`select 1 from audit_log where record_id = ${b.id}`).length; };
  for (const k of ["designer", "sales", "viewer"]) if (k !== "viewer") assert.equal(await seen(k), 0, k); assert.equal(await seen("finance"), 3); for (const k of ["designer", "sales", "buyer", "pm", "demoFin"]) await refused(q, "42501", null, async (s) => { await bill(s, x, 1, { by: k }); });
}));

test("a supplier bill reminds Finance before it is late, and stops when it is paid", () => as("finance", async (q) => {
  const x = await order(q); await arrive(q, x, 100); await be(q, "finance"); const id = randomUUID(); await q`select app.record_bill(${id}, ${x.o}, 'LATE', app.today() - 10, app.today() - 1, ${q.json([{ line: x.l, amount: 5200 }])}, 0, null, null)`; const open = async () => { await q`select app.refresh_purchase_notices()`; return (await q`select kind from notifications where employee_id = ${who.finance} and project_id = ${x.p} and closed_at is null and kind like 'bill_%'`).map((r) => r.kind); };
  assert.deepEqual(await open(), ["bill_overdue"]); await pay(q, id, 5200); assert.deepEqual(await open(), []);
}));
