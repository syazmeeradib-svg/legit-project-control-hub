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
test("project IDs run in sequence", () => as(who.project_manager, async (q) => { const [r] = await q`select app.next_project_code() a, app.next_project_code() b`; const n = (s: string) => Number(s.split("-")[2]); assert.match(r.a, /^LEGIT-\d{4}-\d{3}$/); assert.equal(n(r.b), n(r.a) + 1); }));
test("notifications are private and do not repeat", async () => { const [d] = await sql`select id from employees where email = 'demo.zul@demo.invalid'`; await as(d.id, async (q) => { await q`select app.refresh_my_notifications()`; const [a] = await q`select count(*)::int n from notifications`; await q`select app.refresh_my_notifications()`; const [b] = await q`select count(*)::int n from notifications`; assert.ok(a.n > 0); assert.equal(a.n, b.n); assert.equal((await q`select 1 from notifications where employee_id <> ${d.id}`).length, 0); }); });

// 0009: rules that hold whatever the interface, a script or a second tab does.
type Q = postgres.TransactionSql;
const proj = async (q: Q, c = "DEMO-001") => (await q`select * from projects where project_code = ${c}`)[0];
const person = async (q: Q, e: string) => (await q`select id from employees where email = ${`demo.${e}@demo.invalid`}`)[0].id as string;
const says = (id: string, msg: RegExp, run: (q: Q) => PromiseLike<unknown>) => as(id, async (q) => { await assert.rejects(async () => { await run(q); }, (e: Error & { code: string; constraint_name?: string }) => e.code === "23514" && !e.constraint_name && msg.test(e.message)); });
const change = async (q: Q, amount = "5000") => { const p = await proj(q); const [t] = await q`insert into project_tasks (project_id, category, title, change_state, change_amount, approved_by_client, approved_on, approval_evidence) values (${p.id}, 'change_request', 'Extra cabinet', 'approved', ${amount}, 'Client', '2020-01-01', 'WhatsApp') returning *`;
  const [m] = await q`insert into project_milestones (project_id, kind, title, sort, amount_due, amount_received, change_id) values (${p.id}, 'payment', 'Change: Extra cabinet', 100, ${amount}, 0, ${t.id}) returning *`; return { p, t, m }; };
test("moving the target of a locked programme is always recorded", () => as(who.admin, async (q) => {
  await q`update projects set target_date = target_date + 5 where project_code = 'DEMO-001'`; const last = async () => (await q`select * from target_moves order by id desc limit 1`)[0]; assert.deepEqual([(await last()).cause, (await last()).note, (await last()).moved_by], ["other", "No reason given", who.admin]);
  await q`select set_config('app.delay_cause', 'client', true), set_config('app.delay_note', 'late keys', true)`; await q`update projects set target_date = target_date + 5 where project_code = 'DEMO-001'`; assert.deepEqual([(await last()).cause, (await last()).note], ["client", "late keys"]);
}));
test("target history cannot be written by a user", () => fails(who.admin, "42501", async (q) => q`insert into target_moves (project_id, cause) values (${(await proj(q)).id}, 'other')`));
test("a billed change cannot be cancelled, repriced or un-approved", async () => {
  await says(who.admin, /billed as a payment stage of RM5,000\.00/, async (q) => { const { t } = await change(q); await q`update project_tasks set status = 'cancelled' where id = ${t.id}`; });
  await says(who.admin, /Reverse the change first/, async (q) => { const { t } = await change(q); await q`update project_tasks set change_state = 'rejected', status = 'cancelled' where id = ${t.id}`; });
  await says(who.admin, /Reverse the change first/, async (q) => { const { t } = await change(q); await q`update project_tasks set change_amount = 1 where id = ${t.id}`; });
  await as(who.admin, async (q) => { const { t } = await change(q); await q`update project_tasks set status = 'completed', completed_at = now() where id = ${t.id}`; });
  await says(who.admin, /Only an approved client change/, async (q) => { const p = await proj(q); const [t] = await q`insert into project_tasks (project_id, category, title, change_state) values (${p.id}, 'change_request', 'Asked', 'requested') returning id`; await q`insert into project_milestones (project_id, kind, title, amount_due, amount_received, change_id) values (${p.id}, 'payment', 'Change', 5, 0, ${t.id})`; });
});
test("reversing a change removes the unpaid stage, says why, and is final", async () => {
  const billed = async (q: Q) => (await q`select payments_scheduled::text s, payments_changes::text c from project_overview where project_code = 'DEMO-001'`)[0];
  await as(who.admin, async (q) => { const before = await billed(q), { p, t, m } = await change(q); assert.notDeepEqual(await billed(q), before); assert.equal((await q`select app.reverse_change(${p.id}, ${t.id}, 'Client withdrew')::text a`)[0].a, "5000.00"); assert.deepEqual(await billed(q), before);
    assert.equal((await q`select 1 from project_milestones where id = ${m.id}`).length, 0); const [r] = await q`select * from project_tasks where id = ${t.id}`; assert.deepEqual([r.change_state, r.status, r.reverse_reason, r.reversed_by, r.approval_evidence], ["rejected", "cancelled", "Client withdrew", who.admin, "WhatsApp"]);
    await assert.rejects(async () => { await q`update project_tasks set change_state = 'requested', status = 'not_started' where id = ${t.id}`; }, /was reversed/); });
  await says(who.admin, /already paid towards this change/, async (q) => { const { p, t, m } = await change(q); await pay(q, m, "10"); await q`select app.reverse_change(${p.id}, ${t.id}, 'Client withdrew')`; });
  await as(who.admin, async (q) => { const before = await billed(q), { p, t, m } = await change(q); const [r] = await pay(q, m, "10"); await q`update payment_receipts set voided_at = now(), voided_by = ${who.admin}, void_reason = 'wrong project' where id = ${r.id}`; await q`select app.reverse_change(${p.id}, ${t.id}, 'Client withdrew')`;
    assert.deepEqual(await billed(q), before); assert.equal((await q`select 1 from payment_receipts where id = ${r.id}`).length, 1); assert.ok((await q`select reversed_at from project_milestones where id = ${m.id}`)[0].reversed_at); await assert.rejects(async () => { await pay(q, m, "5"); }, /stage was reversed/); });
  await says(who.admin, /Say why/, async (q) => { const { p, t } = await change(q); await q`select app.reverse_change(${p.id}, ${t.id}, ' ')`; });
  await fails(who.viewer, "42501", async (q) => q`select app.reverse_change(${(await proj(q)).id}, gen_random_uuid(), 'because')`);
});
test("a rejected change must be reopened before it moves, and an approval cannot be dated ahead", async () => {
  const no = async (q: Q) => (await q`insert into project_tasks (project_id, category, title, change_state, status) values (${(await proj(q)).id}, 'change_request', 'No', 'rejected', 'cancelled') returning id`)[0].id;
  await says(who.admin, /rejected this change/, async (q) => q`update project_tasks set status = 'completed', completed_at = now() where id = ${await no(q)}`); await says(who.admin, /rejected this change/, async (q) => q`update project_tasks set status = 'in_progress' where id = ${await no(q)}`);
  await as(who.admin, async (q) => { await q`update project_tasks set change_state = 'requested', status = 'not_started' where id = ${await no(q)}`; });
  await says(who.admin, /date is in the future/, async (q) => q`insert into project_tasks (project_id, category, title, change_state, change_amount, approved_by_client, approved_on, approval_evidence) values (${(await proj(q)).id}, 'change_request', 'Later', 'approved', 0, 'Client', '2999-01-01', 'WhatsApp')`);
});
test("a project cannot be completed over open work, and a closed one takes no new work but still takes money", async () => {
  await says(who.admin, /still open/, (q) => q`update projects set status = 'completed', completed_on = app.today() where project_code = 'DEMO-001'`);
  await says(who.admin, /Reopen the project first/, async (q) => q`insert into project_tasks (project_id, title) values (${(await proj(q, "DEMO-009")).id}, 'Snag')`);
  await says(who.admin, /Reopen the project first/, async (q) => q`insert into project_milestones (project_id, title, weight) values (${(await proj(q, "DEMO-009")).id}, 'Late', 10)`);
  await says(who.admin, /Reopen the project first/, async (q) => q`update project_milestones set completed_on = null, verified_by = null where kind = 'programme' and project_id = ${(await proj(q, "DEMO-009")).id}`);
  await says(who.admin, /cancelled. Reopen the project first/, async (q) => { await q`update projects set status = 'cancelled' where project_code = 'DEMO-006'`; await q`insert into project_tasks (project_id, title) values (${(await proj(q, "DEMO-006")).id}, 'Snag')`; });
  await as(who.admin, async (q) => { const [m] = await q`insert into project_milestones (project_id, kind, title, amount_due, amount_received) values (${(await proj(q, "DEMO-009")).id}, 'payment', 'Retention', 100, 0) returning *`; assert.equal((await pay(q, m, "100")).length, 1); });
});
test("a verification keeps its name and date, needs finished work, and the milestone then takes no open work", async () => {
  const mile = async (q: Q, done: boolean) => (await q`select * from project_milestones where project_id = ${(await proj(q)).id} and kind = 'programme' and (completed_on is not null) = ${done} order by sort limit 1`)[0];
  await says(who.admin, /already verified/, async (q) => q`update project_milestones set completed_on = app.today() - 400, verified_by = ${who.admin} where id = ${(await mile(q, true)).id}`);
  await says(who.admin, /still open/, async (q) => { const m = await mile(q, false); await q`insert into project_tasks (project_id, milestone_id, title) values (${m.project_id}, ${m.id}, 'Open')`; await q`update project_milestones set completed_on = app.today(), verified_by = ${who.admin} where id = ${m.id}`; });
  await says(who.admin, /Reopen the milestone first/, async (q) => { const m = await mile(q, true); await q`insert into project_tasks (project_id, milestone_id, title) values (${m.project_id}, ${m.id}, 'Late')`; });
  await says(who.admin, /Reopen the milestone first/, async (q) => { const m = await mile(q, true); const [t] = await q`insert into project_tasks (project_id, milestone_id, title, status, completed_at) values (${m.project_id}, ${m.id}, 'Done', 'completed', now()) returning id`; await q`update project_tasks set description = 'still editable' where id = ${t.id}`; await q`update project_tasks set status = 'in_progress', completed_at = null where id = ${t.id}`; });
});
test("work goes only to active people in the same workspace, and people who left stay on old items", async () => {
  await says(who.admin, /active person from this workspace/, async (q) => q`update projects set project_manager_id = ${who.designer} where project_code = 'DEMO-001'`);
  await says(who.admin, /active person from this workspace/, async (q) => q`insert into project_tasks (project_id, title, assignee_id) values (${(await proj(q)).id}, 'Mixed', ${who.designer})`);
  await says(who.admin, /active person from this workspace/, async (q) => q`insert into project_members (project_id, employee_id, responsibility) values (${(await proj(q)).id}, ${who.designer}, 'Designer')`);
  await as(who.admin, async (q) => { const id = await person(q, "hana"); await q`update employees set is_active = false where id = ${id}`; await q`update projects set scope_summary = 'edited' where project_manager_id = ${id}`; await q`update project_tasks set description = 'edited' where assignee_id = ${id}`;
    await assert.rejects(async () => { await q`update projects set project_manager_id = ${id} where project_code = 'DEMO-002'`; }, /active person/); });
});
test("the team list follows the project manager", () => as(who.admin, async (q) => { const ravi = await person(q, "ravi"), p = await proj(q, "DEMO-006"); await q`update projects set project_manager_id = ${ravi} where id = ${p.id}`;
  assert.deepEqual((await q`select employee_id id from project_members where project_id = ${p.id} and lower(responsibility) = 'project manager'`).map((r) => r.id), [ravi]); }));
test("one live notice per item: re-dated, done, cancelled and reassigned", async () => {
  const mei = (await sql`select id from employees where email = 'demo.mei@demo.invalid'`)[0].id, danial = (await sql`select id from employees where email = 'demo.danial@demo.invalid'`)[0].id;
  await as(mei, async (q) => {
    const be = (id: string) => q`select set_config('app.employee_id', ${id}, true)`, live = async (id: string) => { await be(id); await q`select app.refresh_my_notifications()`; const r = await q`select kind from notifications where title like '%Notice test' and closed_at is null and read_at is null`; await be(who.admin); return r.map((x) => x.kind); };
    await be(who.admin); const p = await proj(q), [t] = await q`insert into project_tasks (project_id, title, assignee_id, due_date) values (${p.id}, 'Notice test', ${mei}, app.today() + 30) returning id`;
    assert.deepEqual(await live(mei), ["task_assigned"]); await q`update project_tasks set assignee_id = ${danial} where id = ${t.id}`; assert.deepEqual([await live(mei), await live(danial)], [[], ["task_assigned"]]);
    await q`update project_tasks set assignee_id = ${mei} where id = ${t.id}`; assert.deepEqual([await live(mei), await live(danial)], [["task_assigned"], []]);
    await q`update project_tasks set due_date = app.today() - 2 where id = ${t.id}`; assert.deepEqual(await live(mei), ["task_overdue"]); await q`update project_tasks set due_date = app.today() - 1 where id = ${t.id}`; assert.deepEqual(await live(mei), ["task_overdue"]);
    await q`update project_tasks set status = 'completed', completed_at = now() where id = ${t.id}`; assert.deepEqual(await live(mei), []); await q`update project_tasks set status = 'in_progress', completed_at = null where id = ${t.id}`; assert.deepEqual(await live(mei), ["task_overdue"]);
    await q`update projects set status = 'cancelled' where id = ${p.id}`; assert.deepEqual(await live(mei), []);
  });
});
test("read notices older than 90 days go, a standing one stays", async () => { try { await sql.begin(async (q) => {
  const id = (await q`select id from employees where email = 'demo.zul@demo.invalid'`)[0].id; await q`select set_config('app.employee_id', ${id}, true)`; await q`select app.refresh_my_notifications()`; await q`update notifications set read_at = now() - interval '100 days' where employee_id = ${id}`; const [a] = await q`select count(*)::int n from notifications where employee_id = ${id} and closed_at is null`;
  await q`insert into notifications (employee_id, kind, title, dedupe_key, read_at, closed_at) values (${id}, 'task_due', 'Old', 'due:x', now() - interval '100 days', now() - interval '100 days')`; await q`select app.refresh_my_notifications()`;
  assert.equal((await q`select 1 from notifications where dedupe_key = 'due:x'`).length, 0); assert.ok(a.n > 0); assert.equal((await q`select count(*)::int n from notifications where employee_id = ${id} and closed_at is null`)[0].n, a.n); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } });
test("texts have a limit", async () => { await fails(who.admin, "23514", (q) => q`update projects set scope_summary = repeat('x', 5001) where project_code = 'DEMO-001'`); await fails(who.admin, "23514", (q) => q`update project_tasks set description = repeat('x', 5001)`); });
test("every security definer function has an empty search path and is closed to the public", async () => {
  assert.deepEqual((await sql`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)`).map((r) => r.proname), []);
  const fresh = ["track_target", "sync_manager", "check_person", "check_manager", "check_member", "check_project_close", "check_open_project", "check_task", "check_stage", "check_receipt_stage", "reverse_change"];
  const rows = await sql`select p.proname as name, has_function_privilege('id_cos_app', p.oid, 'execute') as app, exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as everyone from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = any(${fresh})`;
  assert.equal(rows.length, fresh.length); assert.deepEqual(rows.filter((r) => r.app || r.everyone).map((r) => r.name), ["reverse_change"]);
});
test("two tabs: completing a project and adding work take turns", async () => {
  const other = postgres(url, { max: 1, ssl: false, onnotice: () => {} }); const id = (await sql`select id from projects where project_code = 'DEMO-009'`)[0].id;
  await sql`update projects set status = 'active' where id = ${id}`;
  try { let add: Promise<unknown> | undefined;
    await sql.begin(async (q) => { await q`update projects set status = 'completed' where id = ${id}`; add = other`insert into project_tasks (project_id, title) values (${id}, 'Raced')`.then(() => "added", (e) => e.message); await new Promise((r) => setTimeout(r, 300)); });
    assert.match(String(await add), /Reopen the project first/);
  } finally { await sql`update projects set status = 'completed' where id = ${id}`; await other.end(); }
});
