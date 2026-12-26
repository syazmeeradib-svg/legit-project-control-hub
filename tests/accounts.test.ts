// Sign-in limits, sessions, admin safety and the rights of the web login. Local database only.
import assert from "node:assert/strict"; import { after, before, test } from "node:test"; import postgres from "postgres"; import { reserveAttempt } from "../lib/attempts.ts";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 20, ssl: false, onnotice: () => {} }); const who: Record<string, string> = {};
const person = async (tag: string, role: string) => { const [e] = await sql`insert into employees (full_name, email, role_code) values (${"T " + tag}, ${`t.${tag}@test.local`}, ${role}) on conflict (email) do update set role_code = ${role}, is_active = true returning id`; who[tag] = e.id; };
const creds = () => sql`insert into app_private.credentials (employee_id, password_hash) values (${who.limit}, 'x') on conflict (employee_id) do update set failed_attempts = 0, locked_until = null`;
const row = async () => (await sql`select failed_attempts as n, locked_until > now() as locked from app_private.credentials where employee_id = ${who.limit}`)[0];
const switchActive = (me: string, id: string, on: boolean, wait = 0) => sql.begin(async (q) => { await q`select set_config('app.employee_id', ${me}, true)`; await q`set local role id_cos_app`; const r = await q`update employees set is_active = ${on} where id = ${id} returning id`; if (wait) await new Promise((ok) => setTimeout(ok, wait)); return r.length; });
before(async () => { await person("limit", "designer"); await person("boss1", "admin"); await person("boss2", "admin"); await creds(); });
after(async () => { await sql`delete from app_private.credentials where employee_id = ${who.limit}`; await sql`update employees set role_code = 'viewer', is_active = false where id in ${sql([who.limit, who.boss1, who.boss2])}`; await sql.end(); });

test("60 sign-in tries sent together get five password checks", async () => {
  const got = await Promise.all(Array.from({ length: 60 }, () => reserveAttempt(sql, "t.limit@test.local")));
  assert.equal(got.filter(Boolean).length, 5); assert.equal((await row()).locked, true);
});
test("after the pause the count starts again at one", async () => {
  await sql`update app_private.credentials set failed_attempts = 5, locked_until = now() - interval '1 second' where employee_id = ${who.limit}`;
  assert.ok(await reserveAttempt(sql, "t.limit@test.local")); const r = await row(); assert.equal(r.n, 1); assert.equal(r.locked, null);
});
test("unknown, inactive and demo accounts get no password check", async () => {
  await creds(); assert.equal(await reserveAttempt(sql, "nobody@test.local"), undefined); assert.equal(await reserveAttempt(sql, "demo.mei@demo.invalid"), undefined);
  await sql`update employees set is_active = false where id = ${who.limit}`; assert.equal(await reserveAttempt(sql, "t.limit@test.local"), undefined); await sql`update employees set is_active = true where id = ${who.limit}`;
});
test("deactivating ends every session, so reactivating revives none", async () => {
  const n = async () => (await sql`select count(*)::int n from app_private.sessions where employee_id = ${who.limit}`)[0].n;
  await sql`insert into app_private.sessions (token_hash, employee_id, expires_at) values ('t1', ${who.limit}, now() + interval '1 day'), ('t2', ${who.limit}, now() + interval '1 day')`; assert.equal(await n(), 2);
  await switchActive(who.boss1, who.limit, false); assert.equal(await n(), 0); await switchActive(who.boss1, who.limit, true); assert.equal(await n(), 0);
});
test("two admins removing each other at once: one succeeds, one is refused", async () => {
  const r = await Promise.allSettled([switchActive(who.boss1, who.boss2, false, 200), switchActive(who.boss2, who.boss1, false, 200)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1); assert.equal((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.code, "42501");
  assert.equal((await sql`select count(*)::int n from employees where id in ${sql([who.boss1, who.boss2])} and is_active`)[0].n, 1);
});
test("looking up who changed a record uses the index", async () => { const plan = await sql.begin(async (q) => { await q`set local enable_seqscan = off`; return q`explain select 1 from audit_log where record_id = 'x' order by id desc limit 1`; }); assert.match(JSON.stringify(plan), /audit_log_record_id_idx/); });
test("the web login owns nothing and has no direct access to business data", async (t) => {
  const [r] = await sql`select exists (select from pg_roles where rolname = 'hub_app') as there`; if (!r.there) return t.skip("run db/roles.sql first");
  const [x] = await sql`select pg_has_role('hub_app', 'id_cos_owner', 'member') as owner, pg_has_role('hub_app', 'id_cos_app', 'set') as app, pg_has_role('hub_app', 'id_cos_app', 'usage') as direct, has_table_privilege('hub_app', 'projects', 'select') as projects, has_table_privilege('hub_app', 'audit_log', 'select') as audit,
    has_any_column_privilege('hub_app', 'employees', 'insert, update') as staff, has_column_privilege('hub_app', 'employees', 'phone', 'select') as phone, has_schema_privilege('hub_app', 'app_private', 'create') as make, (select count(*)::int from pg_class where relowner = 'hub_app'::regrole) as owned`;
  assert.deepEqual({ ...x }, { owner: false, app: true, direct: false, projects: false, audit: false, staff: false, phone: false, make: false, owned: 0 });
});
