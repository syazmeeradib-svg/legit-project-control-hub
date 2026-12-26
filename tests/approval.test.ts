// Purchase approval: who may do what, in which order, and what an order may contain. Rules the database must hold whatever the interface does.
import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 4, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}; type Q = postgres.TransactionSql;
class Undo extends Error {}
const be = (q: Q, k: string) => q`select set_config('app.employee_id', ${who[k] ?? ""}, true)`;
async function as(k: string, run: (q: Q) => Promise<void>) { try { await sql.begin(async (q) => { await be(q, k); await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const refused = (q: Q, c: string, text: RegExp | null, run: (s: Q) => PromiseLike<unknown>) => assert.rejects(q.savepoint(async (s) => { await run(s); }), (e: unknown) => { const x = e as { code: string; message: string }; return (x.code === c && (!text || text.test(x.message))) || (console.error(e), false); });
before(async () => {
  const people: [string, string, string | null, boolean][] = [["admin", "admin", null, false], ["designer", "designer", null, false], ["pm", "project_manager", null, false], ["buyer", "procurement", null, false], ["buyer2", "procurement", null, false], ["finance", "finance", null, false], ["boss", "management", null, false], ["boss2", "management", null, false],
    ["cover", "coordinator", null, false], ["bossAccounts", "management", "Accounts", false], ["viewer", "viewer", null, false], ["demoBoss", "management", null, true], ["demoCover", "coordinator", null, true], ["demoBuyer", "procurement", null, true]];
  for (const [k, r, d, demo] of people) { const [e] = await sql`insert into employees (full_name, email, role_code, department_id, is_demo) values (${"A " + k}, ${`a.${k.toLowerCase()}@test.local`}, ${r}, (select id from departments where name = ${d}), ${demo}) on conflict (email) do update set role_code = ${r}, department_id = excluded.department_id returning id`; who[k] = e.id; }
});
after(() => sql.end());

/** A fresh project with a locked budget of 20,000, two suppliers and one request by the designer with two quotations: 9,000 and 9,500. */
async function setup(q: Q, { demo = true, by = "designer", kind = "supply", prices = ["90", "95"], ref = "QT-1" } = {}) {
  const [b] = await q`select current_setting('app.employee_id', true) as id`; await be(q, "admin");
  const [c] = await q`insert into clients (client_code, name, is_demo) values (${randomUUID()}, 'Approval client', ${demo}) returning id`;
  const [p] = await q`insert into projects (project_code, client_id, name, site_location, region, contract_value, is_demo) values (${"A-" + randomUUID().slice(0, 8)}, ${c.id}, 'Approval test', 'Kajang', 'klang_valley', 100000, ${demo}) returning id`;
  const [l] = await q`insert into project_budget_lines (project_id, trade, description, qty, unit, unit_cost, created_by) values (${p.id}, 'Tiling', 'Tile', 1000, 'nos', 20, ${who.admin}) returning id`;
  await q`update projects set budget_locked_at = now(), budget_locked_by = ${who.admin} where id = ${p.id}`;
  const s = [] as string[]; for (const n of ["One", "Two"]) s.push((await q`insert into suppliers (name, is_demo, created_by) values (${n + randomUUID()}, ${demo}, ${who.admin}) returning id`)[0].id);
  const x = { p: p.id as string, b: l.id as string, s, demo, r: "", i: "", q: [] as string[] }; Object.assign(x, await ask(q, x, { by, kind, prices, ref })); await q`select set_config('app.employee_id', ${b.id}, true)`; return x;
}
type S = { p: string; b: string; s: string[]; demo: boolean; r: string; i: string; q: string[] };
async function ask(q: Q, x: S, { by = "designer", kind = "supply", prices = ["90", "95"], ref = "QT-1", buyer = "buyer" } = {}) {
  await be(q, by); const [r] = await q`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, ${x.demo}, ${kind}, 'Floor tile', ${who[by]}) returning id`;
  const [i] = await q`insert into purchase_request_lines (request_id, project_id, description, qty, unit) values (${r.id}, ${x.p}, 'Tile 600', 100, 'nos') returning id`;
  await be(q, buyer); const ids = [] as string[];
  for (const [n, price] of prices.entries()) { const [b] = await q`insert into supplier_quotes (request_id, project_id, is_demo, supplier_id, ref, created_by) values (${r.id}, ${x.p}, ${x.demo}, ${x.s[n]}, ${ref || null}, ${who[buyer]}) returning id`; ids.push(b.id); await q`insert into supplier_quote_lines (quote_id, request_id, project_id, line_id, unit_price) values (${b.id}, ${r.id}, ${x.p}, ${i.id}, ${price})`; }
  return { r: r.id as string, i: i.id as string, q: ids };
}
const recommend = (q: Q, x: S, { quote = 0, why = "In stock", over = null as string | null } = {}) => q`select app.recommend_purchase(${x.r}, ${x.q[quote]}, ${why}, ${over}, ${q.json({ [x.i]: x.b })})`;
const review = (q: Q, x: S, pass = true, note: string | null = null) => q`select app.review_purchase(${x.r}, ${pass}, ${note})`;
const decide = (q: Q, x: S, what = "approve", note: string | null = null) => q`select app.decide_purchase(${x.r}, ${what}, ${note})`;
const place = (q: Q, x: S) => q`select app.order_purchase(${x.r}, app.today() + 7, null, null) as id`;
const state = async (q: Q, x: S) => (await q`select status, approved_how, approved_by, approved_for, reviewed_by, quote_id from purchase_requests where id = ${x.r}`)[0];
const step = async (q: Q, k: string, run: () => PromiseLike<unknown>) => { await be(q, k); await run(); };
const approved = async (q: Q, x: S) => { await step(q, "buyer", () => recommend(q, x)); await step(q, "finance", () => review(q, x)); await step(q, "boss", () => decide(q, x)); };
const told = async (q: Q, k: string, x: S) => { await be(q, k); return (await q`select title from notifications where project_id = ${x.p} and kind = 'purchase_request' and closed_at is null order by id desc`).map((n) => n.title as string); };
const inbox = async (q: Q, k: string, x: S) => { await be(q, k); return (await q`select 1 from app.purchase_inbox(${x.demo}) i where i = ${x.r}`).length === 1; };

test("the whole chain: each person in turn, the order holds what was approved, and the budget follows", () => as("designer", async (q) => {
  const x = await setup(q); assert.equal((await state(q, x)).status, "open"); assert.ok(await inbox(q, "buyer", x)); assert.ok(!await inbox(q, "finance", x)); assert.match((await told(q, "buyer", x))[0], /^Purchase request: Floor tile/);
  await step(q, "buyer", () => recommend(q, x)); assert.equal((await state(q, x)).status, "review"); assert.ok(await inbox(q, "finance", x)); assert.ok(!await inbox(q, "boss", x)); assert.match((await told(q, "finance", x))[0], /^For Finance to review/); assert.equal((await told(q, "buyer2", x)).length, 0, "the earlier notice is closed");
  await step(q, "finance", () => review(q, x, true, "Within budget")); assert.ok(await inbox(q, "boss", x)); assert.ok(!await inbox(q, "cover", x)); assert.match((await told(q, "boss", x))[0], /^For your approval/); assert.equal((await told(q, "cover", x)).length, 0);
  await step(q, "boss", () => decide(q, x)); const a = await state(q, x); assert.deepEqual([a.status, a.approved_how, a.approved_by, a.approved_for], ["approved", "boss", who.boss, null]); assert.ok(await inbox(q, "buyer", x)); for (const k of ["designer", "buyer"]) assert.match((await told(q, k, x))[0], /^Approved, ready to order/);
  await be(q, "buyer"); const [o] = await place(q, x), [po] = await q`select po_no, status, supplier_id, request_id, issued_by from purchase_orders where id = ${o.id}`; assert.deepEqual([po.status, po.supplier_id, po.request_id, po.issued_by], ["issued", x.s[0], x.r, who.buyer]); assert.match(po.po_no, /^DPO-/);
  assert.equal((await q`select committed::text c from project_costs where id = ${x.p}`)[0].c, "9000.00"); assert.equal((await state(q, x)).status, "ordered"); assert.equal((await told(q, "designer", x))[0].startsWith("Ordered"), true);
  await be(q, "finance"); const log = await q`select action, by_id, amount::text from purchase_decisions where request_id = ${x.r} order by id`; assert.deepEqual(log.map((d) => [d.action, d.by_id, d.amount]), [["recommended", who.buyer, "9000.00"], ["reviewed", who.finance, "9000.00"], ["approved", who.boss, "9000.00"], ["ordered", who.buyer, "9000.00"]]);
}));
test("each step belongs to its role", () => as("designer", async (q) => {
  const x = await setup(q); for (const k of ["designer", "finance", "cover", "viewer"]) { await be(q, k); await refused(q, "42501", null, (s) => recommend(s, x)); }
  await step(q, "buyer", () => recommend(q, x)); for (const k of ["designer", "buyer2", "pm", "cover", "viewer", "boss", "admin"]) { await be(q, k); await refused(q, "42501", null, (s) => review(s, x)); assert.ok(!await inbox(q, k, x), k); }
  await step(q, "finance", () => review(q, x)); for (const k of ["designer", "buyer", "buyer2", "pm", "cover", "finance", "viewer", "admin"]) { await be(q, k); await refused(q, "42501", null, (s) => decide(s, x)); assert.ok(!await inbox(q, k, x), k); }
  await step(q, "boss", () => decide(q, x)); for (const k of ["designer", "finance", "cover", "viewer"]) { await be(q, k); await refused(q, "42501", null, (s) => place(s, x)); }
}));
test("nobody reviews or approves what they raised, recommended or reviewed", () => as("designer", async (q) => {
  const x = await setup(q, { by: "boss" }); await step(q, "buyer", () => recommend(q, x)); await step(q, "finance", () => review(q, x)); await be(q, "boss"); await refused(q, "23514", /raised, recommended or reviewed/, (s) => decide(s, x)); assert.ok(!await inbox(q, "boss", x)); await step(q, "boss2", () => decide(q, x));
  const y = await setup(q); await step(q, "boss", () => recommend(q, y)); await step(q, "bossAccounts", () => review(q, y)); for (const k of ["boss", "bossAccounts"]) { await be(q, k); await refused(q, "23514", /raised, recommended or reviewed/, (s) => decide(s, y)); }
  const z = await setup(q, { by: "finance" }); await step(q, "buyer", () => recommend(q, z)); await be(q, "finance"); await refused(q, "23514", /someone else reviews/, (s) => review(s, z)); await step(q, "bossAccounts", () => review(q, z));
}));
test("no step can be skipped or written by hand", () => as("designer", async (q) => {
  const x = await setup(q); await be(q, "boss"); await refused(q, "23514", /moved this request on/, (s) => decide(s, x)); await be(q, "finance"); await refused(q, "23514", /moved this request on/, (s) => review(s, x)); await be(q, "buyer"); await refused(q, "23514", /moved this request on/, (s) => place(s, x));
  for (const k of ["buyer", "boss", "admin"]) { await be(q, k);
    for (const set of ["status = 'approved'", "approved_by = requested_by", "quote_id = null", "reviewed_by = null"]) await refused(q, "42501", null, (s) => s.unsafe(`update purchase_requests set ${set} where id = '${x.r}'`));
    await refused(q, "42501", null, (s) => s`insert into purchase_decisions (request_id, project_id, action, by_id) values (${x.r}, ${x.p}, 'approved', ${who.boss})`); await refused(q, "42501", null, (s) => s`insert into approval_cover (boss_id, cover_id, from_on, to_on) values (${who.boss}, ${who.cover}, app.today(), app.today())`);
    await refused(q, "42501", null, (s) => s`update purchase_request_lines set budget_line_id = ${x.b} where id = ${x.i}`); await refused(q, "42501", null, (s) => s`delete from purchase_requests where id = ${x.r}`); await refused(q, "42501", null, (s) => s`select app.reopen_request(r, 'approved', 'x') from purchase_requests r`); }
  await be(q, "designer"); await refused(q, "42501", null, (s) => s`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, true, 'supply', 'As someone else', ${who.boss})`);
}));
test("once recommended, items, prices and supplier are fixed; taking it back cancels the approvals", () => as("designer", async (q) => {
  const x = await setup(q); await approved(q, x); await be(q, "buyer");
  for (const run of [(s: Q) => s`update supplier_quote_lines set unit_price = 1 where quote_id = ${x.q[0]}`, (s: Q) => s`update supplier_quotes set supplier_id = ${x.s[1]} where id = ${x.q[0]}`, (s: Q) => s`update purchase_request_lines set qty = 500 where id = ${x.i}`, (s: Q) => s`delete from supplier_quotes where id = ${x.q[1]}`, (s: Q) => s`update purchase_requests set title = 'Other goods' where id = ${x.r}`]) await refused(q, "23514", /Take it back/, run);
  await refused(q, "23514", /Say why/, (s) => s`select app.withdraw_purchase(${x.r}, false, ' ')`); await be(q, "viewer"); await refused(q, "42501", null, (s) => s`select app.withdraw_purchase(${x.r}, false, 'not mine')`);
  await be(q, "buyer"); await q`select app.withdraw_purchase(${x.r}, false, 'Supplier changed the price')`; const a = await state(q, x); assert.deepEqual([a.status, a.approved_by, a.reviewed_by, a.quote_id], ["open", null, null, null]);
  await q`update supplier_quote_lines set unit_price = 99 where quote_id = ${x.q[0]}`; await refused(q, "23514", null, (s) => place(s, x)); await approved(q, x); await be(q, "buyer"); await place(q, x);
}));
test("sent back and rejected both need a reason, and rejected is final", () => as("designer", async (q) => {
  const x = await setup(q); await step(q, "buyer", () => recommend(q, x)); await be(q, "finance"); await refused(q, "23514", /Say why/, (s) => review(s, x, false)); await review(q, x, false, "Get one more quotation"); assert.equal((await state(q, x)).status, "open"); assert.match((await told(q, "designer", x))[0], /^Sent back/);
  await step(q, "buyer", () => recommend(q, x, { quote: 1 })); await step(q, "finance", () => review(q, x)); await be(q, "boss"); await refused(q, "23514", /Say why/, (s) => decide(s, x, "reject")); await decide(q, x, "reject", "Client is paying for this"); assert.equal((await state(q, x)).status, "rejected"); await be(q, "buyer"); await refused(q, "23514", null, (s) => recommend(s, x)); await refused(q, "23514", null, (s) => place(s, x));
}));
test("the coordinator approves only for the days the Boss set, and it is recorded so", () => as("designer", async (q) => {
  const x = await setup(q); await step(q, "buyer", () => recommend(q, x)); await step(q, "finance", () => review(q, x)); const set = (s: Q, c = "cover", from = 0, to = 3) => s`select app.save_cover(${who[c]}, app.today() + ${from}::int, app.today() + ${to}::int)`;
  for (const k of ["cover", "admin", "finance", "pm"]) { await be(q, k); await refused(q, "42501", null, (s) => set(s)); }
  await be(q, "boss"); await refused(q, "23514", /Project coordinator/, (s) => set(s, "pm")); await refused(q, "23514", /past/, (s) => set(s, "cover", -1)); await refused(q, "23514", /90 days/, (s) => set(s, "cover", 0, 91)); await set(q, "cover", 2, 4); await be(q, "cover"); await refused(q, "42501", null, (s) => decide(s, x)); assert.ok(!await inbox(q, "cover", x), "not before the first day");
  await be(q, "boss"); await refused(q, "23514", /already set/, (s) => set(s, "cover", 0, 2)); await set(q, "cover", 0, 1); assert.ok(await inbox(q, "cover", x)); await step(q, "cover", () => decide(q, x)); const a = await state(q, x); assert.deepEqual([a.approved_how, a.approved_by, a.approved_for], ["cover", who.cover, who.boss]);
  // The Boss's own request waits for a Boss, and ending the cover works at once.
  const y = await setup(q, { by: "boss" }); await step(q, "buyer", () => recommend(q, y)); await step(q, "finance", () => review(q, y)); await be(q, "cover"); await refused(q, "42501", null, (s) => decide(s, y));
  const z = await setup(q); await step(q, "buyer", () => recommend(q, z)); await step(q, "finance", () => review(q, z)); const [c] = await q`select id from approval_cover where boss_id = ${who.boss} and from_on = app.today()`; await be(q, "boss2"); await refused(q, "42501", null, (s) => s`select app.end_cover(${c.id})`); await be(q, "boss"); await q`select app.end_cover(${c.id})`; await be(q, "cover"); await refused(q, "42501", null, (s) => decide(s, z));
}));
test("only the approver sets the small purchase limit, and it only shortens the last step", () => as("designer", async (q) => {
  const set = (s: Q, n: number) => s`update company_profile set small_purchase_limit = ${n} returning 1`; await be(q, "admin"); await refused(q, "42501", null, (s) => set(s, 9000)); for (const k of ["finance", "buyer", "pm", "cover", "demoBoss"]) { await be(q, k); try { assert.equal((await q.savepoint((s) => set(s, 9000))).length, 0, k); } catch (e) { assert.equal((e as { code: string }).code, "42501", k); } }
  await be(q, "boss"); assert.equal((await set(q, 9000)).length, 1); const x = await setup(q); await step(q, "buyer", () => recommend(q, x)); await be(q, "buyer"); await refused(q, "42501", null, (s) => review(s, x)); await step(q, "finance", () => review(q, x)); const a = await state(q, x); assert.deepEqual([a.status, a.approved_how, a.approved_by], ["approved", "limit", who.finance]); await be(q, "buyer"); await place(q, x);
  const y = await setup(q, { prices: ["90.01"] }); await step(q, "buyer", () => recommend(q, y)); await step(q, "finance", () => review(q, y)); assert.equal((await state(q, y)).status, "approval", "one ringgit over the limit goes to the Boss");
}));
test("requests on their way count when the next one is checked against the budget", () => as("designer", async (q) => {
  const x = await setup(q, { prices: ["110"] }); await step(q, "buyer", () => recommend(q, x)); const y = { ...x, ...(await ask(q, x, { prices: ["110"] })) }; await be(q, "buyer"); await refused(q, "LP002", /Tile/, (s) => recommend(s, y)); await recommend(q, y, { over: "Client added a room" });
  await q`select app.withdraw_purchase(${x.r}, true, 'Not needed')`; await q`select app.withdraw_purchase(${y.r}, false, 'Check again')`; await recommend(q, y);
}));
test("a recommendation needs a reason, a price for every item and a budget line", () => as("buyer", async (q) => {
  const x = await setup(q); await refused(q, "23514", /why this supplier/, (s) => recommend(s, x, { why: "" })); await refused(q, "23514", /budget line/, (s) => s`select app.recommend_purchase(${x.r}, ${x.q[0]}, 'In stock', null, '{}')`); await refused(q, "23514", /one of the quotations/, (s) => s`select app.recommend_purchase(${x.r}, ${randomUUID()}, 'In stock', null, '{}')`);
  await q`insert into purchase_request_lines (request_id, project_id, description, qty, unit) values (${x.r}, ${x.p}, 'Grout', 2, 'bag')`; await refused(q, "23514", /no price for one/, (s) => recommend(s, x));
  const y = await setup(q, { kind: "direct", ref: "" }); await refused(q, "23514", /receipt/, (s) => recommend(s, y)); await q`update supplier_quotes set ref = 'INV-9' where request_id = ${y.r}`; await approved(q, y); await be(q, "buyer"); const [o] = await place(q, y); assert.deepEqual((await q`select status, receipt_ref from purchase_orders where id = ${o.id}`)[0], { status: "closed", receipt_ref: "INV-9" });
}));
test("no order without approval, none that differs from it, and only one", () => as("designer", async (q) => {
  const x = await setup(q); await approved(q, x); await be(q, "buyer"); const make = async (s: Q, price: string, supplier = x.s[0], request: string | null = x.r) => { const [o] = await s`insert into purchase_orders (project_id, is_demo, supplier_id, kind, expected_on, created_by, request_id) values (${x.p}, true, ${supplier}, 'supply', app.today(), ${who.buyer}, ${request}) returning id`; await s`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, created_by) values (${o.id}, ${x.p}, ${x.b}, 'Tile', 100, 'nos', ${price}, ${who.buyer})`; await s`update purchase_orders set status = 'issued' where id = ${o.id}`; return o.id as string; };
  await refused(q, "23514", /approved request/, (s) => make(s, "90", x.s[0], null)); await refused(q, "23514", /differs/, (s) => make(s, "91")); await refused(q, "23514", /differs/, (s) => make(s, "90", x.s[1])); const y = await setup(q); await be(q, "buyer"); await refused(q, "23503", null, (s) => make(s, "90", x.s[0], y.r));
  await place(q, x); await refused(q, "23514", /moved this request on/, (s) => place(s, x)); await refused(q, "23505", null, (s) => make(s, "90"));
}));
test("a higher price needs its own approval, a lower one does not", () => as("designer", async (q) => {
  const x = await setup(q); await approved(q, x); await be(q, "buyer"); const [o] = await place(q, x), add = (s: Q, n: string, request: string | null = null) => s`insert into purchase_order_lines (po_id, project_id, budget_line_id, description, qty, unit, unit_price, is_adjustment, reason, created_by, request_id) values (${o.id}, ${x.p}, ${x.b}, 'Change', 1, 'lot', ${n}, true, 'Bill', ${who.buyer}, ${request})`;
  await refused(q, "23514", /approved request/, (s) => add(s, "500")); await refused(q, "23514", /approved request/, (s) => add(s, "500", x.r)); await add(q, "-100"); const r = randomUUID(); await q`select app.request_increase(${r}, ${o.id}, ${x.b}, 500, 'Lorry crane', null)`; const y = { ...x, r }; assert.equal((await state(q, y)).status, "review");
  await refused(q, "23514", null, (s) => place(s, y)); await step(q, "finance", () => review(q, y)); await step(q, "boss", () => decide(q, y)); await be(q, "buyer"); await refused(q, "23514", /approved request/, (s) => add(s, "501", r)); await place(q, y); assert.equal((await q`select committed::text c from project_costs where id = ${x.p}`)[0].c, "9400.00");
  const r2 = randomUUID(); await q`select app.request_increase(${r2}, ${o.id}, ${x.b}, 700, 'Second trip', null)`; await step(q, "finance", () => review(q, { ...x, r: r2 }, false, "Not on the DO")); assert.equal((await state(q, { ...x, r: r2 })).status, "cancelled", "an increase that is sent back ends there");
}));
test("whoever asked can follow the request, without any price", () => as("designer", async (q) => {
  const x = await setup(q); await approved(q, x); for (const k of ["designer", "viewer"]) { await be(q, k); assert.equal((await q`select 1 from purchase_requests where id = ${x.r}`).length, 1); for (const t of ["supplier_quotes", "supplier_quote_lines", "purchase_decisions"]) assert.equal((await q`select 1 from ${q(t)}`).length, 0, `${k} ${t}`); assert.equal((await q`select 1 from audit_log where record_type in ('supplier_quotes','supplier_quote_lines')`).length, 0); assert.ok((await told(q, k, x)).every((t) => !/\d{2,}[.,]\d/.test(t))); }
  await be(q, ""); for (const t of ["purchase_requests", "purchase_request_lines", "approval_cover", "supplier_returns", "supplier_quotes"]) assert.equal((await q`select 1 from ${q(t)}`).length, 0, t); assert.equal((await q`select * from app.purchase_inbox(true)`).length, 0); await refused(q, "42501", null, (s) => decide(s, x));
}));
test("a demo person never acts on real records", () => as("designer", async (q) => {
  const x = await setup(q, { demo: false }); await step(q, "buyer", () => recommend(q, x)); await step(q, "finance", () => review(q, x)); await be(q, "demoBoss"); await refused(q, "42501", null, (s) => decide(s, x)); assert.ok(!await inbox(q, "demoBoss", x)); await refused(q, "42501", null, (s) => s`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, false, 'supply', 'Mine', ${who.demoBoss})`);
  await refused(q, "42501", null, (s) => s`update company_profile set display_name = 'X'`); await refused(q, "42501", null, (s) => s`insert into employees (full_name, email, role_code) values ('X Y', 'x@y.my', 'designer')`); await refused(q, "42501", null, (s) => s`update employees set role_code = 'viewer' where id = ${who.finance}`); await refused(q, "23514", /Project coordinator/, (s) => s`select app.save_cover(${who.cover}, app.today(), app.today())`);
  await be(q, "boss"); await refused(q, "23514", /Project coordinator/, (s) => s`select app.save_cover(${who.demoCover}, app.today(), app.today())`); await decide(q, x); assert.match((await q`select req_no from purchase_requests where id = ${x.r}`)[0].req_no, /^PR-\d{4}-\d{3}$/);
}));
test("rejected goods open a return, and it follows the replacement", () => as("designer", async (q) => {
  const x = await setup(q); await approved(q, x); await be(q, "buyer"); const [o] = await place(q, x), [l] = await q`select id from purchase_order_lines where po_id = ${o.id}`;
  const got = (s: Q, ok: number, no = 0, id = randomUUID() as string) => s`insert into deliveries (id, line_id, po_id, project_id, received_on, accepted, rejected, remark, received_by) values (${id}, ${l.id}, ${o.id}, ${x.p}, app.today(), ${ok}, ${no}, ${no ? "Chipped" : null}, ${who.buyer})`, returns = () => q`select id, status, qty::text, problem from supplier_returns where po_id = ${o.id} and status <> 'void' order by created_at, id`, accepted = async () => (await q`select accepted::text a from app.purchase_items(true, ${x.p})`)[0].a;
  const d = randomUUID(); await got(q, 60, 10, d); let [r] = await returns(); assert.deepEqual([r.status, r.qty, r.problem], ["reported", "10.00", "Chipped"]); const move = (s: Q, to: string, outcome: string | null = null, on = 0) => s`select app.move_return(${r.id}, ${to}, app.today() + ${on}::int, 'DN-1', ${outcome}, null)`;
  await be(q, "viewer"); await refused(q, "42501", null, (s) => move(s, "returned")); await be(q, "designer"); await refused(q, "23514", /day the goods/, (s) => move(s, "returned", null, 1)); await move(q, "returned"); await refused(q, "42501", null, (s) => move(s, "closed", "replaced")); await be(q, "buyer"); await refused(q, "23514", /replacement/, (s) => move(s, "closed", "replaced"));
  await got(q, 40); await move(q, "closed", "replaced"); [r] = await returns(); assert.equal(r.status, "closed"); assert.equal(await accepted(), "100.00");
  // Damage found later: 5 of the first 60 go back, the closed return stays closed, and the total to come is right.
  const n = randomUUID(), damage = (s: Q, qty: number, id: string = n) => s`select app.report_damage(${id}, ${d}, ${l.id}, ${qty}, 'Cracked after unpacking')`; await refused(q, "23514", /up to what was accepted/, (s) => damage(s, 61)); await damage(q, 5); await damage(q, 5); assert.equal(await accepted(), "95.00"); const all = await returns(); assert.deepEqual(all.map((a) => [a.status, a.qty]).sort(), [["closed", "10.00"], ["reported", "5.00"]]);
  await q`update deliveries set voided_at = now(), voided_by = ${who.buyer}, void_reason = 'typed wrong' where id = ${n}`; assert.equal((await returns()).length, 1, "undoing the record takes its return away");
}));
