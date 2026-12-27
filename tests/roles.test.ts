// What a role may do, own photos, the figures in the reports and the Excel file. Local database only.
import assert from "node:assert/strict"; import { after, before, test } from "node:test"; import postgres from "postgres";
import { headline, lostDays, months, pace, span } from "../lib/report.ts"; import { cell, crc32, heading, workbook } from "../lib/xlsx.ts"; import type { ProjectRow } from "../lib/domain.ts";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 4, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}; type Q = postgres.TransactionSql;
const as = <T>(tag: string, run: (q: Q) => Promise<T>) => sql.begin(async (q) => { await q`select set_config('app.employee_id', ${who[tag]}, true)`; await q`set local role id_cos_app`; return run(q); }) as Promise<T>;
const no = (run: Promise<unknown>, re: RegExp) => assert.rejects(run, (e: Error) => re.test(e.message) || (console.error(e.message), false));
const may = async (code: string) => (await sql`select permission_code as c from role_permissions where role_code = ${code} order by 1`).map((r) => r.c as string);
const stamp = async (code: string) => (await sql`select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as v from roles where code = ${code}`)[0].v as string;
const save = (tag: string, code: string | null, name: string, codes: string[], v?: string) => as(tag, async (q) => (await q`select app.save_role(${code}, ${name}, ${codes}, ${v ?? (code ? await stamp(code) : null)}) as code`)[0].code as string);
const jpg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(n - 3, 7)]);
before(async () => {
  for (const [tag, role] of [["boss", "management"], ["admin", "admin"], ["fin", "finance"], ["look", "viewer"], ["des", "designer"]]) { const [e] = await sql`insert into employees (full_name, email, role_code) values (${"R " + tag}, ${`r.${tag}@test.local`}, ${role}) on conflict (email) do update set role_code = ${role}, is_active = true returning id`; who[tag] = e.id; }
  who.razak = (await sql`select id from employees where email = 'demo.razak@demo.invalid'`)[0].id;
});
after(async () => { await sql`update employees set role_code = 'viewer', is_active = false where id in ${sql(["boss", "admin", "fin", "look", "des"].map((t) => who[t]))}`; await sql.end(); });

test("only a real Boss changes roles: not an admin, not Finance, not the demo Boss", async () => {
  for (const t of ["admin", "fin", "look", "razak"]) await no(save(t, "designer", "Designer", ["cost.view"]), /do not have permission/);
  await no(as("admin", (q) => q`insert into role_permissions values ('admin', 'purchase.approve')`), /permission denied/); await no(as("boss", (q) => q`update roles set name = 'X' where code = 'viewer'`), /permission denied/);
});
test("saving a role adds what it needs, keeps what is fixed, and is written down", async () => {
  await save("boss", "coordinator", "Project coordinator", ["core.projects.manage", "purchase.cover", "purchase.source", "purchase.approve", "core.team.manage", "nonsense"]);
  assert.deepEqual(await may("coordinator"), ["core.projects.manage", "core.projects.view", "cost.manage", "cost.view", "design.view", "purchase.cover", "purchase.source"]);
  const [a] = await sql`select actor_id, old_values as o, new_values as n from audit_log where record_type = 'roles' order by id desc limit 1`; assert.equal(a.actor_id, who.boss); assert.ok(!a.o.may.includes("purchase.source") && a.n.may.includes("purchase.source"));
  assert.equal((await as("des", (q) => q`select id from audit_log where record_type = 'roles'`)).length, 0); assert.ok((await as("admin", (q) => q`select id from audit_log where record_type = 'roles'`)).length > 0);
  await save("boss", "coordinator", "Project coordinator", ["core.projects.manage", "purchase.cover"]); assert.deepEqual(await may("coordinator"), ["core.projects.manage", "core.projects.view", "cost.view", "design.view", "purchase.cover"]);
});
test("the change works at once in the rules of the database", async () => {
  const sees = () => as("des", async (q) => (await q`select app.can_see_cost() as v`)[0].v); assert.equal(await sees(), false); const was = await may("designer");
  await save("boss", "designer", "Designer", [...was, "cost.view"]); assert.equal(await sees(), true); await save("boss", "designer", "Designer", was); assert.equal(await sees(), false); assert.deepEqual(await may("designer"), was);
});
test("the Boss and the viewer keep their access, Admin never gets money rights", async () => {
  const boss = await may("management"), look = await may("viewer"); await save("boss", "management", "Boss", []); await save("boss", "viewer", "Viewer", ["cost.view", "core.projects.manage"]); assert.deepEqual(await may("management"), boss); assert.deepEqual(await may("viewer"), look); await save("boss", "management", "Management / COO", []);
  for (const c of ["finance.manage", "purchase.review", "sales.approve", "purchase.cover"]) await no(save("boss", "admin", "Admin", [c]), /hands out accounts/);
  await no(save("boss", "designer", "finance", []), /already has this name/); await no(save("boss", "designer", "D", []), /2 to 40/); await no(save("boss", "designer", "Designer", [], "2020-01-01T00:00:00.000000"), /a moment ago/);
});
test("a new role works, and goes only when nobody has it", async () => {
  const code = await save("boss", null, "Site  supervisor ", ["core.projects.manage"]); assert.deepEqual(await may(code), ["core.projects.manage", "core.projects.view", "design.view"]); assert.equal((await sql`select name from roles where code = ${code}`)[0].name, "Site supervisor");
  await as("admin", (q) => q`update employees set role_code = ${code} where id = ${who.look}`); assert.equal((await as("look", (q) => q`select app.has_permission('core.projects.manage') as v`))[0].v, true);
  await no(as("boss", (q) => q`select app.remove_role(${code})`), /still have this role/); await no(as("boss", (q) => q`select app.remove_role('designer')`), /added here/); await no(as("admin", (q) => q`select app.remove_role(${code})`), /do not have permission/);
  await sql`update employees set role_code = 'viewer' where id = ${who.look}`; await as("boss", (q) => q`select app.remove_role(${code})`); assert.equal((await sql`select from roles where code = ${code}`).length, 0);
});
test("who collects supplier quotations is the same as before the change", async () => {
  const [r] = await sql`select count(*)::int as n from employees e left join departments d on d.id = e.department_id where app.is_purchasing(e.id) is distinct from (e.is_active and e.role_code <> 'viewer' and (e.role_code = 'procurement' or coalesce(d.name = 'Admin & Purchasing', false)))`; assert.equal(r.n, 0);
});
test("a photo is a small JPEG, belongs to one person, and goes when it is no longer used", async () => {
  const put = (t: string, b: Buffer) => as(t, async (q) => (await q`select app.save_my_photo(${b}) as pic`)[0].pic as string);
  await no(put("des", Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(200)])), /employee_photos/); await no(put("des", jpg(60001)), /employee_photos/);
  const one = await put("des", jpg(500)), two = await put("des", jpg(600)); assert.notEqual(one, two); assert.equal((await sql`select from employee_photos where employee_id = ${who.des}`).length, 1); assert.equal((await as("fin", (q) => q`select octet_length(image) as n from employee_photos where 'photo:' || id = ${two}`))[0].n, 600);
  await no(as("fin", (q) => q`select app.save_my_profile('R fin', null, ${two})`), /photo again/); await no(as("fin", (q) => q`delete from employee_photos`), /permission denied/);
  await as("des", (q) => q`select app.save_my_profile('R des', null, 'b03')`); assert.equal((await sql`select from employee_photos where employee_id = ${who.des}`).length, 0);
});

test("report periods and sentences", () => {
  assert.deepEqual(months("2026-02-10", 3), ["2026-02", "2026-01", "2025-12"]); assert.deepEqual(span("2026-02", "2026-02-10"), ["2026-02-01", "2026-02-10"]); assert.deepEqual(span("2025-12", "2026-02-10"), ["2025-12-01", "2025-12-31"]);
  const p = (x: Partial<ProjectRow>) => ({ status: "active", delayDays: 0, milestones: 3, undated: 0, planned: 50, progress: 50, target: null, lastOpenDue: null, lateDeliveries: 0, paymentOverdue: 0, ...x }) as ProjectRow;
  assert.equal(headline([p({}), p({ delayDays: 4 }), p({ paymentOverdue: 5 }), p({ status: "on_hold" })]), "3 projects are running. 1 is delayed and 1 is at risk. 1 on hold."); assert.equal(headline([p({})]), "1 project is running. It is on track."); assert.equal(headline([]), "No project is running.");
  assert.equal(pace(p({ progress: 40 })), "40% done, 10 points behind the plan of 50%"); assert.equal(pace(p({ progress: 40 }), true), "40% done, 50% planned by today"); assert.equal(pace(p({ progress: null })), "Not measured yet");
  const m = (from: string | null, to: string, cause: "client" | "weather") => ({ project: "", code: "", title: "", note: null, from, to, cause });
  assert.deepEqual(lostDays([m("2026-01-01", "2026-01-06", "client"), m("2026-01-01", "2026-01-03", "client"), m("2026-01-09", "2026-01-03", "weather"), m(null, "2026-01-03", "weather")]), [{ cause: "Client", days: 7, n: 2 }]);
});
test("Excel cells keep their type, and text can never run as a formula", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926); assert.equal(heading("invoice_no"), "Invoice no."); assert.equal(heading("client_sst"), "Client SST");
  assert.equal(cell("A2", "amount", "1250.50"), '<c r="A2" s="2"><v>1250.50</v></c>'); assert.equal(cell("A2", "due_on", "2026-12-27"), '<c r="A2" s="3"><v>46383</v></c>'); assert.match(cell("A2", "bill_no", "0012.50"), /inlineStr.*0012\.50/); assert.match(cell("A2", "name", '=1+1 <b>&"'), /t="inlineStr"><is><t xml:space="preserve">=1\+1 &lt;b&gt;&amp;&quot;/); assert.equal(cell("A2", "x", null), "");
  const f = workbook([{ name: "A/B", rows: [{ a: 1 }] }, { name: "Empty", rows: [] }]); assert.equal(Buffer.from(f.subarray(0, 4)).toString("hex"), "504b0304"); assert.match(Buffer.from(f).toString("latin1"), /name="A B"[\s\S]*No records/);
});
