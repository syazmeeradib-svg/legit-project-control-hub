// Rules the database itself must hold, whatever the interface does. Local database with demo data.
import assert from "node:assert/strict"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 1, ssl: false, onnotice: () => {} }); const who: Record<string, string> = {};
class Undo extends Error {}
/** Runs as one person through the restricted role, then rolls back. */
async function as(id: string, run: (q: postgres.TransactionSql) => Promise<void>) { try { await sql.begin(async (q) => { await q`select set_config('app.employee_id', ${id}, true)`; await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const code = (c: string) => (e: unknown) => (e as { code: string }).code === c;
before(async () => { for (const r of ["admin", "designer", "viewer", "project_manager"]) { const [e] = await sql`insert into employees (full_name, email, role_code) values (${"T " + r}, ${`t.${r}@test.local`}, ${r}) on conflict (email) do update set role_code = ${r} returning id`; who[r] = e.id; } });
after(() => sql.end());
test("existing schema objects are untouched", async () => { const [r] = await sql`select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and proname in ('keep_code','next_code','today','has_permission')`; assert.equal(r.n, 4); });
test("designer can update projects, viewer cannot, nobody signed out can read", async () => {
  await as(who.designer, async (q) => { assert.equal((await q`update projects set stage = 'procurement' where project_code = 'DEMO-006' returning id`).length, 1); });
  await as(who.viewer, async (q) => { assert.ok((await q`select 1 from project_overview`).length > 0); assert.equal((await q`update projects set stage = 'procurement' returning id`).length, 0); });
  await as("", async (q) => { assert.equal((await q`select 1 from projects`).length, 0); assert.equal((await q`select 1 from project_tasks`).length, 0); });
});
test("sessions and passwords are out of reach of the app role", () => as(who.admin, async (q) => { await assert.rejects(async () => { await q`select * from app_private.credentials`; }, code("42501")); }));
test("audit history cannot be written or erased by a user", async () => {
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`insert into audit_log (record_type, record_id, action) values ('x','x','update')`; }, code("42501")); });
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`delete from audit_log`; }, code("42501")); });
  await as(who.admin, async (q) => { await q`update projects set contract_value = 12345.67 where project_code = 'DEMO-001'`; const [a] = await q`select * from audit_log order by id desc limit 1`; assert.equal(a.actor_id, who.admin); assert.deepEqual([a.old_values, a.new_values], [{ contract_value: 485000 }, { contract_value: 12345.67 }]); });
});
test("a demo project cannot use a live client", () => as(who.admin, async (q) => { const [c] = await q`insert into clients (client_code, name) values ('T1', 'Live client') returning id`; await assert.rejects(async () => { await q`insert into projects (project_code, client_id, name, site_location, region, is_demo) values ('T-1', ${c.id}, 'Mix', 'X', 'southern', true)`; }, code("23503")); }));
const STAGE = (q: postgres.TransactionSql) => q`select m.id, m.project_id, m.amount_due::text due, m.amount_received::text got from project_milestones m join projects p on p.id = m.project_id where p.project_code = 'DEMO-001' and m.kind = 'payment' order by m.sort`;
const pay = (q: postgres.TransactionSql, m: postgres.Row, amount: string, on = "2020-01-01", by = who.admin) => q`insert into payment_receipts (id, project_id, milestone_id, amount, received_on, method, recorded_by) values (gen_random_uuid(), ${m.project_id}, ${m.id}, ${amount}, ${on}, 'cash', ${by}) returning id`;
const fails = (id: string, c: string, run: (q: postgres.TransactionSql) => PromiseLike<unknown>) => as(id, async (q) => { await assert.rejects(async () => { await run(q); }, code(c)); });
test("the balance is the sum of receipts that are not void", () => as(who.admin, async (q) => {
  const m = (await STAGE(q))[1], got = async () => (await STAGE(q))[1].got; await pay(q, m, "1000.10"); const [r] = await pay(q, m, "500.20"); assert.equal(await got(), "1500.30");
  await q`update payment_receipts set voided_at = now(), voided_by = ${who.admin}, void_reason = 'wrong project' where id = ${r.id}`; assert.equal(await got(), "1000.10");
}));
test("receipts: no over-collection, future date, edit, un-void, delete, or signing for someone else", async () => {
  await fails(who.admin, "23514", async (q) => { const m = (await STAGE(q))[1]; await pay(q, m, String(Number(m.due) + 0.01)); });
  await fails(who.admin, "23514", async (q) => pay(q, (await STAGE(q))[1], "1", "2999-01-01"));
  await fails(who.admin, "42501", async (q) => pay(q, (await STAGE(q))[1], "1", "2020-01-01", who.designer));
  await fails(who.viewer, "42501", async (q) => pay(q, (await STAGE(q))[1], "1", "2020-01-01", who.viewer));
  await fails(who.admin, "23514", async (q) => { const [r] = await pay(q, (await STAGE(q))[1], "5"); await q`update payment_receipts set amount = 6, voided_by = ${who.admin}, voided_at = now(), void_reason = 'typo' where id = ${r.id}`; });
  await fails(who.admin, "23514", async (q) => { const [r] = await pay(q, (await STAGE(q))[1], "5"); await q`update payment_receipts set voided_at = now(), voided_by = ${who.admin}, void_reason = 'typo' where id = ${r.id}`; await q`update payment_receipts set voided_by = ${who.admin}, voided_at = now() + interval '1 day' where id = ${r.id}`; });
  await fails(who.admin, "42501", (q) => q`delete from payment_receipts`);
  await fails(who.admin, "23514", (q) => q`update project_milestones set amount_received = 1 where kind = 'payment' and amount_received = 0`);
});
test("a locked programme needs a reason for every move and keeps the agreed date", async () => {
  const mile = (q: postgres.TransactionSql) => q`select m.* from project_milestones m join projects p on p.id = m.project_id where p.project_code = 'DEMO-001' and m.kind = 'programme' order by m.sort desc limit 1`;
  await fails(who.admin, "LP001", async (q) => { const [m] = await mile(q); await q`update project_milestones set due_date = due_date + 3 where id = ${m.id}`; });
  await fails(who.admin, "23514", async (q) => { const [m] = await mile(q); await q`update project_milestones set baseline_due = null where id = ${m.id}`; });
  await fails(who.admin, "23514", (q) => q`update projects set programme_locked_at = null, programme_locked_by = null where project_code = 'DEMO-001'`);
  await as(who.admin, async (q) => { const [m] = await mile(q); await q`select set_config('app.delay_cause', 'client', true), set_config('app.delay_note', 'late tile choice', true)`; await q`update project_milestones set due_date = due_date + 3 where id = ${m.id}`;
    const [v] = await q`select * from milestone_moves order by id desc limit 1`; assert.deepEqual([v.cause, v.note, v.moved_by, (await mile(q))[0].baseline_due], ["client", "late tile choice", who.admin, m.baseline_due]);
    assert.ok((await q`select moved_days n from project_overview where project_code = 'DEMO-001'`)[0].n >= 3); });
  await as(who.admin, async (q) => { assert.equal((await q`delete from project_milestones where kind = 'programme' and project_id = (select id from projects where project_code = 'DEMO-001') and completed_on is null returning id`).length, 0); });
});
test("a programme with a missing date cannot be locked and has no planned figure", async () => {
  const blank = async (q: postgres.TransactionSql) => { const [p] = await q`select id from projects where project_code = 'DEMO-006'`; await q`update project_milestones set due_date = null, start_date = null where project_id = ${p.id} and kind = 'programme' and sort = 1`; return p.id; };
  await fails(who.admin, "23514", async (q) => { const id = await blank(q); await q`update projects set programme_locked_at = now(), programme_locked_by = ${who.admin} where id = ${id}`; });
  await as(who.admin, async (q) => { await blank(q); const [o] = await q`select undated, planned_progress from project_overview where project_code = 'DEMO-006'`; assert.deepEqual([o.undated, o.planned_progress], [1, null]); });
});
test("logging a site issue does not lower progress", () => as(who.admin, async (q) => { const now = async () => (await q`select progress from project_overview where project_code = 'DEMO-006'`)[0].progress, before = await now(); await q`insert into project_tasks (project_id, milestone_id, category, title) select p.id, m.id, 'site_issue', 'Snag' from projects p join project_milestones m on m.project_id = p.id and m.kind = 'programme' and m.sort = 0 where p.project_code = 'DEMO-006'`; assert.equal(await now(), before); }));
test("an approved client change needs a name, date, price and proof; on hold needs a cause", async () => {
  await fails(who.admin, "23514", (q) => q`insert into project_tasks (project_id, category, title, change_state, change_amount) select id, 'change_request', 'No proof', 'approved', 100 from projects where project_code = 'DEMO-001'`);
  await fails(who.admin, "23514", (q) => q`update projects set status = 'on_hold' where project_code = 'DEMO-001'`);
});
test("accounts department gets payment reminders, a designer does not", async () => {
  const count = async (dept: string | null) => { let n = 0; await sql`update employees set department_id = (select id from departments where name = ${dept}) where id = ${who.designer}`; await as(who.designer, async (q) => { await q`select app.refresh_my_notifications()`; n = (await q`select count(*)::int n from notifications where kind in ('payment_overdue','payment_due')`)[0].n; }); return n; };
  assert.equal(await count(null), 0); assert.ok((await count("Accounts")) > 0); await sql`update employees set department_id = null where id = ${who.designer}`;
});
test("only an admin can touch an admin, one admin always stays, and account history is private", async () => {
  const [m] = await sql`insert into employees (full_name, email, role_code) values ('T management', 't.management@test.local', 'management') on conflict (email) do update set role_code = 'management' returning id`;
  await fails(m.id, "42501", (q) => q`update employees set is_active = false where id = ${who.admin}`); await fails(m.id, "42501", (q) => q`insert into employees (full_name, email, role_code) values ('X Y', 'x@test.local', 'admin')`);
  await fails(who.admin, "23514", (q) => q`update employees set is_active = false where role_code = 'admin' and not is_demo and id <> ${who.admin}`.then(() => q`update employees set role_code = 'designer' where id = ${who.admin}`));
  await as(who.admin, async (q) => { assert.ok((await q`select 1 from audit_log where record_type = 'password'`).length > 0); }); await as(who.designer, async (q) => { assert.equal((await q`select 1 from audit_log where record_type in ('employees','password')`).length, 0); });
  assert.equal((await sql`select count(*)::int n from audit_log where new_values::text ~ 'scrypt|password_hash'`)[0].n, 0);
});
test("a task cannot point at another project's milestone", () => as(who.admin, async (q) => { const [m] = await q`select m.id from project_milestones m join projects p on p.id = m.project_id where p.project_code = 'DEMO-001' limit 1`, [p] = await q`select id from projects where project_code = 'DEMO-002'`; await assert.rejects(async () => { await q`insert into project_tasks (project_id, milestone_id, title) values (${p.id}, ${m.id}, 'Wrong')`; }, code("23503")); }));
test("project IDs run in sequence", () => as(who.project_manager, async (q) => { const [r] = await q`select app.next_project_code() a, app.next_project_code() b`; const n = (s: string) => Number(s.split("-")[2]); assert.match(r.a, /^LI-\d{4}-\d{3}$/); assert.equal(n(r.b), n(r.a) + 1); }));
test("notifications are private and do not repeat", async () => { const [d] = await sql`select id from employees where email = 'demo.zul@demo.invalid'`; await as(d.id, async (q) => { await q`select app.refresh_my_notifications()`; const [a] = await q`select count(*)::int n from notifications`; await q`select app.refresh_my_notifications()`; const [b] = await q`select count(*)::int n from notifications`; assert.ok(a.n > 0); assert.equal(a.n, b.n); assert.equal((await q`select 1 from notifications where employee_id <> ${d.id}`).length, 0); }); });
