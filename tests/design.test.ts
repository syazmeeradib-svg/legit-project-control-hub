// 0012: company profile, my profile, the design stages and the three department figures. Local database with demo data.
import assert from "node:assert/strict"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 1, ssl: false, onnotice: () => {} }); const who: Record<string, string> = {}; type Q = postgres.TransactionSql; class Undo extends Error {}
async function as(id: string, run: (q: Q) => Promise<unknown>) { try { await sql.begin(async (q) => { await q`select set_config('app.employee_id', ${id}, true)`; await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
const code = (c: string, msg = /./) => (e: unknown) => (e as { code: string }).code === c && msg.test((e as Error).message);
before(async () => { for (const r of ["admin", "designer", "viewer", "project_manager"]) { const [e] = await sql`insert into employees (full_name, email, role_code) values (${"T " + r}, ${`t.${r}@test.local`}, ${r}) on conflict (email) do update set role_code = ${r}, full_name = ${"T " + r} returning id`; who[r] = e.id; } for (const e of ["mei", "danial"]) [{ id: who[e] }] = await sql`select id from employees where email like ${`demo.${e}%`}`; });
after(() => sql.end());
const stage = (q: Q, c: string, s: string) => q`select s.* from design_project_stages s join design_projects d on d.id = s.design_project_id join projects p on p.id = d.project_id where p.project_code = ${c} and s.stage_code = ${s}`;
const signals = async (q: Q, c: string) => (await q`select s.* from app.project_signals(true) s join projects p on p.id = s.project_id where p.project_code = ${c}`)[0];

test("every programme milestone belongs to a department, and together they give the project's own progress", async () => {
  assert.equal((await sql`select 1 from project_milestones where kind = 'programme' and phase is null`).length, 0); assert.equal((await sql`select 1 from project_milestones where kind = 'payment' and phase is not null`).length, 0);
  await as(who.admin, async (q) => { for (const r of await q`select p.project_code, o.progress, (select round(100.0 * sum(m.weight * case when m.completed_on is not null then 1 else coalesce((select count(*) filter (where t.status = 'completed')::numeric / nullif(count(*), 0) from project_tasks t where t.milestone_id = m.id and t.status <> 'cancelled' and t.category::text not in ('site_issue','change_request','permit')), 0) end) / sum(m.weight)) from project_milestones m where m.project_id = p.id and m.kind = 'programme') as parts from projects p join project_overview o on o.id = p.id where p.is_demo`) if (r.parts !== null) assert.ok(Math.abs(Number(r.progress) - Number(r.parts)) <= 1, `${r.project_code}: ${r.progress} against ${r.parts}`); });
});
test("department figures carry no price, and nobody signed out can read them", async () => {
  await as(who.designer, async (q) => { const s = await signals(q, "DEMO-001"); assert.deepEqual(Object.keys(s).sort(), ["design", "design_tracked", "late_deliveries", "payment_overdue", "procurement", "procurement_tracked", "project_id", "site"]); assert.ok(s.design_tracked && s.procurement_tracked && s.late_deliveries === 1); });
  await as("", async (q) => { assert.equal((await q`select * from app.project_signals(true)`).length, 0); });
  await as(who.admin, async (q) => { assert.equal((await q`select 1 from app.project_signals(false) s join projects p on p.id = s.project_id where p.is_demo`).length, 0); });
});
test("procurement moves when goods arrive, not only when they are ordered", () => as(who.admin, async (q) => {
  const [l] = await q`select l.id, l.qty - coalesce((select sum(accepted) from deliveries x where x.line_id = l.id and x.voided_at is null), 0) as qty, o.id as po, o.project_id, o.issued_at from purchase_order_lines l join purchase_orders o on o.id = l.po_id join projects p on p.id = o.project_id where p.project_code = 'DEMO-001' and o.kind = 'supply' and o.status = 'issued' and not l.is_adjustment limit 1`, before = (await signals(q, "DEMO-001"));
  await q`insert into deliveries (id, line_id, po_id, project_id, received_on, accepted, received_by) values (gen_random_uuid(), ${l.id}, ${l.po}, ${l.project_id}, app.today(), ${l.qty}, ${who.admin})`; const now = await signals(q, "DEMO-001"); assert.ok(now.procurement > before.procurement, `${before.procurement} to ${now.procurement}`); assert.equal(now.late_deliveries, 0);
}));
test("the design is signed off last, and a signed-off design does not change by itself", async () => {
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`update design_project_stages set status = 'completed' where id = ${(await stage(q, "DEMO-003", "sign_off"))[0].id}`; }, code("23514", /earlier design stages/)); });
  await as(who.admin, async (q) => { const [d] = await q`select d.id from design_projects d join projects p on p.id = d.project_id where p.project_code = 'DEMO-003'`; await q`update design_project_stages set in_scope = false where design_project_id = ${d.id} and stage_code = 'development'`; await q`update design_project_stages set status = 'completed' where design_project_id = ${d.id} and stage_code not in ('sign_off', 'development')`; await q`update design_project_stages set status = 'completed' where design_project_id = ${d.id} and stage_code = 'sign_off'`;
    const [o] = await q`select status, progress from design_project_overview where id = ${d.id}`; assert.deepEqual([o.status, Number(o.progress)], ["completed", 100]); assert.equal((await signals(q, "DEMO-003")).design, 100);
    await assert.rejects(async () => { await q`update design_project_stages set status = 'in_progress' where design_project_id = ${d.id} and stage_code = 'concept'`; }, code("23514", /Reopen the sign-off/)); });
});
test("only the lead designer, the design lead or a project manager moves a stage", async () => {
  const move = async (id: string) => { let n = 0; await as(id, async (q) => { n = (await q`update design_project_stages set status = 'completed' where id = ${(await stage(q, "DEMO-003", "working_drawing"))[0].id} returning id`).length; }); return n; };
  assert.deepEqual([await move(who.mei), await move(who.danial), await move(who.designer), await move(who.viewer), await move(who.project_manager)], [1, 0, 0, 0, 1]);
});
test("a designer is told when given a design, and a demo project cannot take a live designer", async () => {
  const mine = "DEMO-003"; await as(who.admin, async (q) => { await q`update design_projects set lead_designer_id = ${who.danial} where project_id = (select id from projects where project_code = 'DEMO-003')`; await q`select set_config('app.employee_id', ${who.danial}, true)`; assert.equal((await q`select 1 from notifications n join projects p on p.id = n.project_id where n.kind = 'design_assigned' and n.closed_at is null and p.project_code = ${mine}`).length, 1); assert.equal((await q`select 1 from project_members where employee_id = ${who.danial} and project_id = (select id from projects where project_code = 'DEMO-003')`).length, 1); });
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`update design_projects set lead_designer_id = ${who.designer} where project_id = (select id from projects where project_code = 'DEMO-003')`; }, code("23514")); });
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`update projects set client_contact_id = ${who.designer} where project_code = 'DEMO-003'`; }, code("23514")); });
});
test("anyone signed in can change their own profile, and nothing else about themselves", async () => {
  await as(who.designer, async (q) => { await q`select app.save_my_profile('T Renamed', '012-3456789', 'b03')`; const rows = await q`select id, full_name, phone, avatar, role_code from employees where full_name = 'T Renamed'`; assert.deepEqual([...rows], [{ id: who.designer, full_name: "T Renamed", phone: "012-3456789", avatar: "b03", role_code: "designer" }]); assert.equal((await q`update employees set role_code = 'admin' where id = ${who.designer} returning id`).length, 0); });
  await as(who.designer, async (q) => { await assert.rejects(async () => { await q`select app.save_my_profile('T Renamed', '', 'x99')`; }); }); await as("", async (q) => { await q`select app.save_my_profile('Nobody', '', null)`; await q`reset role`; assert.equal((await q`select 1 from employees where full_name = 'Nobody'`).length, 0); });
});
test("the company profile is one row that only an admin changes, and its prefix names new projects", async () => {
  await as(who.designer, async (q) => { assert.equal((await q`select * from company_profile`).length, 1); assert.equal((await q`update company_profile set display_name = 'Other' returning id`).length, 0); });
  await as(who.admin, async (q) => { await q`update company_profile set project_prefix = 'ACME'`; const [r] = await q`select app.next_project_code() c`; assert.match(r.c, /^ACME-\d{4}-\d{3}$/); assert.ok((await q`select 1 from audit_log where record_type = 'company_profile'`).length > 0); });
  await as(who.admin, async (q) => { await assert.rejects(async () => { await q`update company_profile set project_prefix = 'DEMO'`; }, code("23514")); }); await as(who.admin, async (q) => { await assert.rejects(async () => { await q`insert into company_profile (display_name) values ('Second')`; }); });
});
