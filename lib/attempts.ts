import type postgres from "postgres";

const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
/** The same words for a wrong password, a paused account and an unknown email, so nobody can find out which emails have an account. */
export const REFUSED = `Email or password is incorrect. After ${MAX_ATTEMPTS} wrong tries, sign-in pauses for ${LOCK_MINUTES} minutes.`;

/** Counts the try before the password is checked, so many tries sent together cannot slip past the limit. No row: unknown, inactive or paused. */
export async function reserveAttempt(sql: postgres.Sql, email: string): Promise<{ id: string; password_hash: string } | undefined> {
  const [row] = await sql<{ id: string; password_hash: string }[]>`
    update app_private.credentials c set
      failed_attempts = case when c.locked_until is not null then 1 else c.failed_attempts + 1 end,
      locked_until = case when c.locked_until is null and c.failed_attempts + 1 >= ${MAX_ATTEMPTS} then now() + make_interval(mins => ${LOCK_MINUTES}) end
    from public.employees e
    where e.id = c.employee_id and e.email = ${email} and e.is_active and not e.is_demo and (c.locked_until is null or c.locked_until <= now())
    returning c.employee_id as id, c.password_hash`;
  return row;
}
