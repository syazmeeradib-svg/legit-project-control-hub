// Sales: who may price, approve, send and answer a quotation, and what an accepted one changes on the project. Rules the database must hold whatever the interface does.
import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const { byArea, MAX_LINES, parseBoq, pipeAt, pipeNext, pipeValue, quoteMargin } = await import("../lib/sales.ts");
const sql = postgres(url, { max: 4, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}; type Q = postgres.TransactionSql;
class Undo extends Error {}
const be = (q: Q, k: string) => q`select set_config('app.employee_id', ${who[k] ?? ""}, true)`;
async function as(k: string, run: (q: Q) => Promise<void>) { try { await sql.begin(async (q) => { await be(q, k); await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const refused = (q: Q, c: string, text: RegExp | null, run: (s: Q) => PromiseLike<unknown>) => assert.rejects(q.savepoint(async (s) => { await run(s); }), (e: unknown) => { const x = e as { code: string; message: string }; return (x.code === c && (!text || text.test(x.message))) || (console.error(e), false); });
before(async () => {
  const people: [string, string, boolean][] = [["admin", "admin", false], ["sales", "client_contact", false], ["sales2", "client_contact", false], ["pm", "project_manager", false], ["designer", "designer", false], ["buyer", "procurement", false], ["finance", "finance", false], ["boss", "management", false], ["boss2", "management", false], ["cover", "coordinator", false], ["viewer", "viewer", false], ["demoSales", "client_contact", true], ["demoBoss", "management", true]];
  for (const [k, r, demo] of people) { const [e] = await sql`insert into employees (full_name, email, role_code, is_demo) values (${"S " + k}, ${`s.${k.toLowerCase()}@test.local`}, ${r}, ${demo}) on conflict (email) do update set role_code = ${r} returning id`; who[k] = e.id; }
});
after(() => sql.end());

/** An enquiry with a draft of 10,000: carpentry 6,000 + 2,000 at a cost of 4,000 + 1,500, and painting 2,000 without a cost. */
async function setup(q: Q, { demo = true, by = "sales", sst = 0 } = {}) {
  await be(q, by);
  const [c] = await q`insert into clients (client_code, name, is_demo) values (${randomUUID()}, 'Sales client', ${demo}) returning id`;
  const [p] = await q`insert into projects (project_code, client_id, name, site_location, region, status, client_budget, target_date, is_demo) values (${"S-" + randomUUID().slice(0, 8)}, ${c.id}, 'Sales test', 'Kajang', 'klang_valley', 'proposal', 12000, '2027-06-30', ${demo}) returning id, project_code as code`;
  const x = { p: p.id as string, code: p.code as string, q: "", l: [] as string[] }; return Object.assign(x, await draft(q, x.p, { demo, by, sst }));
}
async function draft(q: Q, p: string, { demo = true, by = "sales", sst = 0 } = {}) {
  await be(q, by); const [d] = await q`insert into client_quotes (project_id, is_demo, valid_until, sst, prepared_by) values (${p}, ${demo}, app.today() + 30, ${sst}, ${who[by]}) returning id`, l: string[] = [];
  for (const [i, [area, trade, qty, rate]] of ([["Kitchen", "Carpentry", 10, 600], ["Living", "Carpentry", 2, 1000], ["Whole unit", "Painting", 1, 2000]] as const).entries()) l.push((await q`insert into client_quote_lines (quote_id, project_id, sort, area, trade, description, qty, unit, rate) values (${d.id}, ${p}, ${i}, ${area}, ${trade}, 'Work', ${qty}, 'nos', ${rate}) returning id`)[0].id);
  await be(q, "buyer"); for (const [i, c] of [400, 750].entries()) await q`insert into client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) values (${l[i]}, ${d.id}, ${p}, ${c}, ${who.buyer})`;
  await be(q, by); return { q: d.id as string, l };
}
const submit = async (q: Q, id: string, by = "sales") => { await be(q, by); await q`select app.submit_client_quote(${id})`; };
const decide = async (q: Q, id: string, by = "boss", yes = true, note: string | null = null) => { await be(q, by); await q`select app.decide_client_quote(${id}, ${yes}, ${note})`; };
const send = async (q: Q, id: string, by = "sales") => { await be(q, by); await q`select app.send_client_quote(${id}, app.today())`; };
const answer = (q: Q, id: string, o: { yes?: boolean; budget?: string; reason?: string | null; target?: string | null; by?: string | null } = {}) => q`select app.answer_client_quote(${id}, ${o.yes ?? true}, app.today(), ${o.by === undefined ? "Client" : o.by}, 'Signed quotation', ${o.reason ?? null}, ${o.budget ?? "trade"}, null, ${o.target ?? null}) as n`;
const toSent = async (q: Q, o = {}) => { const x = await setup(q, o); await submit(q, x.q); await decide(q, x.q); await send(q, x.q); return x; };
const status = async (q: Q, id: string) => (await q`select status from client_quotes where id = ${id}`)[0]?.status, state = async (q: Q, p: string) => (await q`select status::text, contract_value::float8 as value, client_sst::float8 as sst, quotation_ref as ref, confirmed_on as on from projects where id = ${p}`)[0];

test("an enquiry has no contract value, cannot be paused, and leaves only by an answer, by hand or as lost", () => as("sales", async (q) => {
  const x = await setup(q);
  await refused(q, "23514", /no contract value yet/, (s) => s`update projects set contract_value = 1 where id = ${x.p}`);
  await refused(q, "23514", /not confirmed/, (s) => s`update projects set status = 'on_hold' where id = ${x.p}`);
  await refused(q, "23514", /say why/, (s) => s`update projects set status = 'cancelled' where id = ${x.p}`);
  await refused(q, "23514", /open quotation/, (s) => s`update projects set status = 'active' where id = ${x.p}`);
  await be(q, "designer"); await refused(q, "23514", /not confirmed this project/, (s) => s`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, true, 'supply', 'Tile', ${who.designer})`);
  await be(q, "sales"); await q`select app.withdraw_client_quote(${x.q}, true, 'Agreed by phone')`; await q`update projects set status = 'active', contract_value = 9000 where id = ${x.p}`;
  assert.ok((await state(q, x.p)).on, "the day it was confirmed is kept"); await refused(q, "23514", null, (s) => s`update projects set status = 'proposal' where id = ${x.p}`);
  await refused(q, "23514", /already has a contract value/, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, true, ${who.sales})`);
}));

test("prices are seen by Sales and cost roles only, costs never by Sales", () => as("sales", async (q) => {
  const x = await setup(q), count = async (t: string) => (await q`select count(*)::int as n from ${q(t)} where quote_id = ${x.q}`)[0].n;
  assert.equal(await count("client_quote_lines"), 3); assert.equal(await count("client_quote_costs"), 0);
  await refused(q, "42501", null, (s) => s`insert into client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) values (${x.l[2]}, ${x.q}, ${x.p}, 5, ${who.sales})`);
  for (const k of ["designer", "viewer"]) { await be(q, k); assert.deepEqual([await count("client_quote_lines"), await count("client_quote_costs"), (await q`select 1 from client_quotes where id = ${x.q}`).length], [0, 0, 0], k); }
  for (const k of ["buyer", "finance", "boss", "pm"]) { await be(q, k); assert.deepEqual([await count("client_quote_lines"), await count("client_quote_costs")], [3, 2], k); }
  for (const k of ["designer", "pm", "finance", "buyer"]) { await be(q, k); await refused(q, "42501", null, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, true, ${who[k]})`); await refused(q, "42501", null, (s) => s`select app.submit_client_quote(${x.q})`); }
  await be(q, "finance"); await refused(q, "42501", null, (s) => s`insert into client_quote_costs (line_id, quote_id, project_id, unit_cost, updated_by) values (${x.l[2]}, ${x.q}, ${x.p}, 5, ${who.finance})`);
}));

test("a quotation needs lines, a total and a date before it goes for approval", () => as("sales", async (q) => {
  const x = await setup(q), empty = async (set: (s: Q) => PromiseLike<unknown>, text: RegExp) => refused(q, "23514", text, async (s) => { await set(s); await s`select app.submit_client_quote(${x.q})`; });
  await empty((s) => s`delete from client_quote_lines where quote_id = ${x.q}`, /at least one line/); await empty((s) => s`update client_quotes set discount = 10000 where id = ${x.q}`, /above zero/); await empty((s) => s`update client_quotes set valid_until = null where id = ${x.q}`, /valid-until/);
  await refused(q, "42501", null, (s) => s`update client_quotes set status = 'accepted' where id = ${x.q}`); await refused(q, "42501", null, (s) => s`update client_quotes set approved_by = ${who.boss} where id = ${x.q}`);
  await refused(q, "23505", null, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, true, ${who.sales})`);
}));

test("the Boss approves, never the person who prepared it, and locked lines stay locked", () => as("sales", async (q) => {
  const x = await setup(q); await submit(q, x.q, "sales2");
  await refused(q, "23514", /moved on/, (s) => s`update client_quote_lines set rate = 1 where id = ${x.l[0]}`); await refused(q, "23514", /moved on/, (s) => s`update client_quotes set discount = 1 where id = ${x.q}`);
  for (const k of ["sales", "sales2", "pm", "finance", "admin", "cover"]) { await be(q, k); await refused(q, "42501", null, (s) => s`select app.decide_client_quote(${x.q}, true, null)`); }
  await be(q, "boss"); assert.equal((await q`select 1 from app.client_quote_inbox(true) i where i = ${x.q}`).length, 1); await refused(q, "23514", /what has to change/, (s) => s`select app.decide_client_quote(${x.q}, false, null)`);
  await decide(q, x.q, "boss", false, "Round it down"); assert.equal(await status(q, x.q), "draft"); await be(q, "sales"); assert.equal((await q`select 1 from app.client_quote_inbox(true) i where i = ${x.q}`).length, 1, "back with the person who prepared it");
  assert.ok((await q`select 1 from notifications where employee_id = ${who.sales} and project_id = ${x.p} and kind = 'quote' and closed_at is null`).length);
  await q`update client_quote_lines set rate = 590 where id = ${x.l[0]}`; await submit(q, x.q); await decide(q, x.q); assert.equal(await status(q, x.q), "approved");
  const own = await setup(q, { by: "boss" }); await submit(q, own.q, "boss"); await refused(q, "23514", /someone else approves/, (s) => s`select app.decide_client_quote(${own.q}, true, null)`); await decide(q, own.q, "boss2");
}));

test("the coordinator approves while covering, for a Boss who had no part in it", () => as("boss", async (q) => {
  await q`select app.save_cover(${who.cover}, app.today(), app.today() + 3)`;
  const x = await setup(q, { demo: false }); await submit(q, x.q); await decide(q, x.q, "cover"); assert.equal((await q`select approved_for from client_quotes where id = ${x.q}`)[0].approved_for, who.boss);
  const y = await setup(q, { demo: false, by: "boss" }); await submit(q, y.q, "boss"); await be(q, "cover"); await refused(q, "42501", null, (s) => s`select app.decide_client_quote(${y.q}, true, null)`);
}));

test("a revision copies lines and costs, and replaces the old one only when it is sent", () => as("sales", async (q) => {
  const x = await toSent(q), id = randomUUID(); await q`select app.revise_client_quote(${x.q}, ${id})`; await q`select app.revise_client_quote(${x.q}, ${id})`; // pressed twice
  assert.deepEqual([await status(q, x.q), await status(q, id)], ["sent", "draft"]); assert.equal((await q`select app.client_quote_no(${x.code}, revision) as no from client_quotes where id = ${id}`)[0].no, `Q-${x.code} Rev 1`);
  await be(q, "buyer"); const copy = await q`select l.description, l.rate::float8 as rate, c.unit_cost::float8 as cost from client_quote_lines l left join client_quote_costs c on c.line_id = l.id where l.quote_id = ${id} order by l.sort`; assert.deepEqual(copy.map((r) => [r.rate, r.cost]), [[600, 400], [1000, 750], [2000, null]]);
  await be(q, "sales"); await q`update client_quote_lines set rate = 500 where quote_id = ${id} and sort = 1`; assert.equal((await q`select sum(amount)::float8 as t from client_quote_lines where quote_id = ${x.q}`)[0].t, 10000, "the one the client has does not move");
  await submit(q, id); await decide(q, id); await send(q, id); assert.deepEqual([await status(q, x.q), await status(q, id)], ["replaced", "sent"]); await refused(q, "23514", /moved this quotation on/, (s) => answer(s, x.q));
}));

test("an accepted quotation sets the contract value and makes the budget from the costs, per trade", () => as("sales", async (q) => {
  const x = await toSent(q, { sst: 480 }); await refused(q, "23514", /who accepted/, (s) => answer(s, x.q, { by: null }));
  assert.equal((await answer(q, x.q))[0].n, 2); const p = await state(q, x.p); assert.deepEqual([p.status, p.value, p.sst, p.ref], ["active", 10480, 480, `Q-${x.code}`]); assert.ok(p.on);
  await be(q, "buyer"); const lines = await q`select trade, unit_cost::float8 as cost, provisional from project_budget_lines where project_id = ${x.p} order by sort`; assert.deepEqual(lines.map((l) => [l.trade, l.cost, l.provisional]), [["Carpentry", 5500, false], ["Painting", 0, true]]);
  await refused(q, "23514", /has answered/, (s) => s`update client_quote_costs set unit_cost = 1 where line_id = ${x.l[0]}`);
  await be(q, "sales"); await refused(q, "23514", /comes from the accepted quotation/, (s) => s`update projects set contract_value = 99999 where id = ${x.p}`); await refused(q, "42501", null, (s) => s`update projects set client_sst = 0 where id = ${x.p}`);
  await refused(q, "23514", /already has a contract value/, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, true, ${who.sales})`);
}));
test("the budget can follow each BOQ line, or be left out", () => as("sales", async (q) => {
  const x = await toSent(q); assert.equal((await answer(q, x.q, { budget: "item" }))[0].n, 3); await be(q, "buyer"); assert.deepEqual((await q`select qty::float8 as n, unit_cost::float8 as cost from project_budget_lines where project_id = ${x.p} order by sort`).map((l) => [l.n, l.cost]), [[10, 400], [2, 750], [1, 0]]);
  const y = await toSent(q); assert.equal((await answer(q, y.q, { budget: "none" }))[0].n, 0);
}));

test("a mistaken answer is taken back by the Boss, until money or orders follow it", () => as("sales", async (q) => {
  const x = await toSent(q); await answer(q, x.q); await q`insert into project_milestones (project_id, kind, title, sort, amount_due, amount_received, created_by, quote_id) values (${x.p}, 'payment', 'Deposit', 1, 4000, 0, ${who.sales}, ${x.q})`;
  await refused(q, "42501", null, (s) => s`select app.undo_client_answer(${x.q}, 'Wrong project')`);
  await be(q, "boss"); await refused(q, "23514", /Payments, purchases or locked/, async (s) => { await be(s, "designer"); await s`insert into purchase_requests (project_id, is_demo, kind, title, requested_by) values (${x.p}, true, 'supply', 'Tile', ${who.designer})`; await be(s, "boss"); await s`select app.undo_client_answer(${x.q}, 'Wrong project')`; });
  await q`select app.undo_client_answer(${x.q}, 'Wrong project')`; const p = await state(q, x.p); assert.deepEqual([p.status, p.value, p.ref, p.on, await status(q, x.q)], ["proposal", null, null, null, "sent"]);
  assert.equal((await q`select (select count(*) from project_budget_lines where project_id = ${x.p})::int + (select count(*) from project_milestones where project_id = ${x.p})::int as n`)[0].n, 0);
}));

test("a declined quotation can be revised, and a lost enquiry keeps its reason", () => as("sales", async (q) => {
  const x = await toSent(q); await refused(q, "23514", /why the client declined/, (s) => answer(s, x.q, { yes: false })); await answer(q, x.q, { yes: false, reason: "Over budget" }); assert.equal((await state(q, x.p)).status, "proposal");
  const id = randomUUID(); await q`select app.revise_client_quote(${x.q}, ${id})`; await q`select app.lose_enquiry(${x.p}, 'price', 'Too high')`; assert.deepEqual([(await state(q, x.p)).status, await status(q, id), await status(q, x.q)], ["cancelled", "withdrawn", "declined"]);
  await refused(q, "23514", /Reopen the project/, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, true, ${who.sales})`); await q`select app.reopen_enquiry(${x.p})`; assert.equal((await state(q, x.p)).status, "proposal");
  await be(q, "designer"); await refused(q, "42501", null, (s) => s`select app.lose_enquiry(${x.p}, 'price', null)`);
}));

test("demo people never touch live quotations", () => as("sales", async (q) => {
  const x = await setup(q, { demo: false }); await be(q, "demoSales"); await refused(q, "42501", null, (s) => s`insert into client_quotes (project_id, is_demo, prepared_by) values (${x.p}, false, ${who.demoSales})`); await refused(q, "42501", null, (s) => s`select app.submit_client_quote(${x.q})`);
  await submit(q, x.q); await be(q, "demoBoss"); await refused(q, "42501", null, (s) => s`select app.decide_client_quote(${x.q}, true, null)`);
  await be(q, ""); assert.equal((await q`select 1 from client_quotes`).length, 0);
}));

test("the pipeline step, the pasted BOQ and the margin", () => {
  const quote = (status: string, total = 10000, until = "2027-01-10") => ({ status, total, until, revision: 0, waits: false }), row = (o: object) => ({ status: "proposal", stage: "planning", designing: false, quotes: [], contractValue: null, clientBudget: null, lost: null, ...o }) as never;
  assert.deepEqual([row({}), row({ designing: true }), row({ quotes: [quote("draft")] }), row({ quotes: [quote("draft"), quote("sent")] }), row({ status: "active" }), row({ status: "active", stage: "handover" })].map(pipeAt), ["brief", "concept", "quotation", "client", "execution", "handover"]);
  assert.equal(pipeNext(row({ quotes: [quote("sent", 1, "2027-01-01")] }), "2027-01-05")[1], "critical"); assert.equal(pipeValue(row({ quotes: [quote("sent", 9000)] })), 9000);
  const { rows, bad } = parseBoq("Kitchen\tCarpentry\tCabinet\t10\tft run\t1,250.50\t800\n\t\tQuartz top\t4.5\tft run\t420"); assert.equal(bad.length, 0); assert.deepEqual([rows.length, rows[0].rate, rows[0].cost, rows[1].area, rows[1].trade], [2, "1250.50", "800", "Kitchen", "Carpentry"]);
  assert.equal(parseBoq("Kitchen\tCarpentry\tCabinet\tten\tft run\t5").bad.length, 1); assert.ok(MAX_LINES >= 200);
  const l = (id: string, area: string, qty: number, rate: number) => ({ id, area, trade: "T", description: "D", qty, unit: "nos", rate, amount: qty * rate }) as never, list = [l("a", "Kitchen", 2, 100), l("b", "Living", 1, 50), l("c", "Kitchen", 1, 10)];
  assert.deepEqual(byArea(list).map(([a, x]) => [a, x.length]), [["Kitchen", 2], ["Living", 1]]);
  const m = quoteMargin(list, { a: 60, b: 70 }, { discount: 10, sst: 20, total: 270 } as never); assert.deepEqual([m.cost, m.missing, m.below], [190, 1, 1]);
});
