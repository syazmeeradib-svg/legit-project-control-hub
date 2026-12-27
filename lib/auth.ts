import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { REFUSED, reserveAttempt } from "./attempts";
import { ownerSql } from "./db";
import { hashPassword, verifyPassword } from "./password";

const COOKIE = "lpch_session";
const WORKSPACE = "lpch_workspace";
const ACT = "lpch_act";
const DAYS = 14;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
let dummy: Promise<string> | undefined;

export type SessionUser = {
  id: string; name: string; email: string; role: string; roleName: string; jobTitle: string | null;
  department: string | null; mustChange: boolean; canEdit: boolean; isAdmin: boolean; canSeeCost: boolean; canBuy: boolean; canLeadDesign: boolean; canDesign: boolean; canReview: boolean; canBill: boolean; canCheckDrawings: boolean; canPassDrawings: boolean; canApprove: boolean; canCover: boolean; canSell: boolean; canSeeQuotes: boolean; canApproveQuotes: boolean; canSetRoles: boolean; acting: string | null; phone: string | null; pic: string | null;
};

export async function signIn(email: string, password: string): Promise<{ error: string } | { ok: true }> {
  const sql = ownerSql();
  const row = await reserveAttempt(sql, email.replaceAll("\0", "").trim().toLowerCase());
  // Unknown and paused accounts still check a password, so every refusal takes the same time.
  const right = await verifyPassword(password, row?.password_hash ?? (await (dummy ??= hashPassword("unused"))));
  if (!row || !right) return { error: REFUSED };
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
  jar.delete(ACT);
}

const columns = (sql: ReturnType<typeof ownerSql>) => sql` e.id, e.full_name as name, e.email, e.role_code as role, r.name as "roleName", e.job_title as "jobTitle",
      d.name as department, c.must_change as "mustChange",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'core.projects.manage') as "canEdit",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'core.team.manage') as "isAdmin",
      e.role_code <> 'viewer' and (coalesce(d.name in ('Accounts','Admin & Purchasing'), false) or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'cost.view')) as "canSeeCost",
      e.role_code <> 'viewer' and (coalesce(d.name = 'Admin & Purchasing', false) or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'cost.manage')) as "canBuy",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'design.manage') as "canLeadDesign",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'design.contribute') as "canDesign",
      e.role_code <> 'viewer' and (coalesce(d.name = 'Accounts', false) or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.review')) as "canReview",
      e.role_code <> 'viewer' and (coalesce(d.name = 'Accounts', false) or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'finance.manage')) as "canBill",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'design.review') as "canCheckDrawings",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'design.approve') as "canPassDrawings",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.approve') as "canApprove",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'purchase.cover') as "canCover",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'sales.manage') as "canSell",
      e.role_code <> 'viewer' and (coalesce(d.name in ('Accounts','Admin & Purchasing'), false) or exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code in ('sales.manage','cost.view'))) as "canSeeQuotes",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'sales.approve') as "canApproveQuotes",
      exists (select from public.role_permissions p where p.role_code = e.role_code and p.permission_code = 'core.roles.manage') as "canSetRoles", e.phone, e.avatar as pic`;
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies(), token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const sql = ownerSql(), [u] = await sql`select ${columns(sql)}
    from app_private.sessions s join public.employees e on e.id = s.employee_id
    join app_private.credentials c on c.employee_id = e.id
    join public.roles r on r.code = e.role_code left join public.departments d on d.id = e.department_id
    where s.token_hash = ${hashToken(token)} and s.expires_at > now() and e.is_active`;
  if (!u) return null;
  // Demo data only: an admin may look through the eyes of a demo person, to show each step of a workflow with one login. The database treats
  // them as that person, and a demo person can never reach live records, accounts or the company profile (0013, check_actor and check_side).
  const as = jar.get(ACT)?.value ?? "";
  if (as && u.isAdmin && !u.mustChange && (await isDemoWorkspace()) && /^[0-9a-f-]{36}$/.test(as)) {
    const [a] = await sql`select ${columns(sql)} from public.employees e join public.roles r on r.code = e.role_code left join public.departments d on d.id = e.department_id left join app_private.credentials c on c.employee_id = e.id where e.id = ${as} and e.is_demo and e.is_active`;
    if (a) return { ...(a as SessionUser), mustChange: false, isAdmin: false, acting: u.name };
  }
  return { ...(u as SessionUser), acting: null };
});
/** Only a real admin in the demo workspace. An empty id returns to their own account. */
export async function actAs(id: string) {
  const jar = await cookies();
  if (!id) { jar.delete(ACT); return; }
  const me = await currentUser();
  if (me && (me.isAdmin || me.acting) && (await isDemoWorkspace())) jar.set(ACT, id, { sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 86400 });
}

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChange) redirect("/set-password");
  return user;
}

export async function changePassword(userId: string, current: string, next: string): Promise<{ ok: true } | { fields: Record<string, string> }> {
  const sql = ownerSql();
  const [row] = await sql`select password_hash from app_private.credentials where employee_id = ${userId}`;
  if (!row || !(await verifyPassword(current, row.password_hash))) return { fields: { current: "Current password is incorrect." } };
  // Otherwise a one-time password could be "replaced" by itself, and the admin would still know it.
  if (next === current) return { fields: { next: "Choose a password different from the current one." } };
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const hash = await hashPassword(next);
  await sql.begin(async (q) => {
    await q`select set_config('app.employee_id', ${userId}, true)`;
    await q`update app_private.credentials set password_hash = ${hash}, must_change = false, updated_at = now() where employee_id = ${userId}`;
    await q`delete from app_private.sessions where employee_id = ${userId} and token_hash <> ${hashToken(token)}`;
  });
  return { ok: true };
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
  if (!demo) (await cookies()).delete(ACT);
  (await cookies()).set(WORKSPACE, demo ? "demo" : "live", { sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 86400 * 90 });
}
