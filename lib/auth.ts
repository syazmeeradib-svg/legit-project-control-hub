import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { ownerSql } from "./db";
import { hashPassword, verifyPassword } from "./password";

const COOKIE = "lpch_session";
const WORKSPACE = "lpch_workspace";
const DAYS = 14;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
let dummy: Promise<string> | undefined;

export type SessionUser = {
  id: string; name: string; email: string; role: string; roleName: string; jobTitle: string | null;
  department: string | null; mustChange: boolean; canEdit: boolean; isAdmin: boolean;
};

export async function signIn(email: string, password: string): Promise<{ error: string } | { ok: true }> {
  const sql = ownerSql();
  const wrong = { error: "Email or password is incorrect." };
  const [row] = await sql`
    select e.id, c.password_hash, c.locked_until > now() as locked
    from public.employees e join app_private.credentials c on c.employee_id = e.id
    where e.email = ${email.trim().toLowerCase()} and e.is_active and not e.is_demo`;
  if (!row) {
    await verifyPassword(password, await (dummy ??= hashPassword("unused"))); // same time for unknown emails
    return wrong;
  }
  if (row.locked) return { error: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` };
  if (!(await verifyPassword(password, row.password_hash))) {
    await sql`update app_private.credentials set
      failed_attempts = case when failed_attempts + 1 >= ${MAX_ATTEMPTS} then 0 else failed_attempts + 1 end,
      locked_until = case when failed_attempts + 1 >= ${MAX_ATTEMPTS} then now() + make_interval(mins => ${LOCK_MINUTES}) end
      where employee_id = ${row.id}`;
    return wrong;
  }
  const token = randomBytes(32).toString("base64url");
  await sql`update app_private.credentials set failed_attempts = 0, locked_until = null where employee_id = ${row.id}`;
  await sql`delete from app_private.sessions where expires_at < now()`;
  await sql`insert into app_private.sessions (token_hash, employee_id, expires_at)
            values (${hashToken(token)}, ${row.id}, now() + make_interval(days => ${DAYS}))`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: DAYS * 86400,
  });
  return { ok: true };
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await ownerSql()`delete from app_private.sessions where token_hash = ${hashToken(token)}`;
  jar.delete(COOKIE);
}

export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [u] = await ownerSql()`
    select e.id, e.full_name as name, e.email, e.role_code as role, r.name as "roleName", e.job_title as "jobTitle",
      d.name as department, c.must_change as "mustChange",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'core.projects.manage') as "canEdit",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'core.team.manage') as "isAdmin"
    from app_private.sessions s join public.employees e on e.id = s.employee_id
    join app_private.credentials c on c.employee_id = e.id
    join public.roles r on r.code = e.role_code left join public.departments d on d.id = e.department_id
    where s.token_hash = ${hashToken(token)} and s.expires_at > now() and e.is_active`;
  return (u as SessionUser) ?? null;
});

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChange) redirect("/set-password");
  return user;
}

export async function changePassword(userId: string, current: string, next: string) {
  const sql = ownerSql();
  const [row] = await sql`select password_hash from app_private.credentials where employee_id = ${userId}`;
  if (!row || !(await verifyPassword(current, row.password_hash))) return { error: "Current password is incorrect." };
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const hash = await hashPassword(next);
  await sql.begin(async (q) => {
    await q`select set_config('app.employee_id', ${userId}, true)`;
    await q`update app_private.credentials set password_hash = ${hash}, must_change = false, updated_at = now() where employee_id = ${userId}`;
  });
  await sql`delete from app_private.sessions where employee_id = ${userId} and token_hash <> ${hashToken(token)}`;
  return { ok: true as const };
}

/** Caller must already have proved core.team.manage: this runs on the owner connection. Signs the person out everywhere. */
export async function setInitialPassword(actorId: string, employeeId: string, password: string) {
  const hash = await hashPassword(password);
  await ownerSql().begin(async (sql) => {
  await sql`select set_config('app.employee_id', ${actorId}, true)`; // names the person in the account history
  await sql`insert into app_private.credentials (employee_id, password_hash, must_change)
    values (${employeeId}, ${hash}, true)
    on conflict (employee_id) do update set password_hash = excluded.password_hash, must_change = true, failed_attempts = 0, locked_until = null, updated_at = now()`;
  await sql`delete from app_private.sessions where employee_id = ${employeeId}`;
  });
}

/** Live and demo records are never shown together: every query takes this flag. */
export const isDemoWorkspace = cache(async () => (await cookies()).get(WORKSPACE)?.value === "demo");
export async function setWorkspace(demo: boolean) {
  (await cookies()).set(WORKSPACE, demo ? "demo" : "live", { sameSite: "lax", httpOnly: true, path: "/", maxAge: 86400 * 90 });
}
