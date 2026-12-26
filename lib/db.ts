import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import postgres from "postgres";

const g = globalThis as unknown as { __sql?: postgres.Sql };
// Dates stay as YYYY-MM-DD text so no timezone can shift them.
const types = { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } };

function connect() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. See .env.example.");
  // prepare: false works through Supabase poolers
  return postgres(process.env.DATABASE_URL, { max: 5, prepare: false, ssl: process.env.DATABASE_SSL === "disable" ? false : "require", types });
}

const onWorkers = () => typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
const perRequest = new WeakMap<object, postgres.Sql>();
/** Cloudflare forbids sharing a connection between requests. Hyperdrive keeps the real pool and the TLS link to the database. */
function connectOnWorkers() {
  const { env, ctx } = getCloudflareContext();
  const url = (env as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE?.connectionString;
  if (!url) throw new Error("The HYPERDRIVE binding is missing. See docs/DEPLOY-CLOUDFLARE.md.");
  let sql = perRequest.get(ctx);
  if (!sql) perRequest.set(ctx, (sql = postgres(url, { max: 3, types }))); // Hyperdrive needs prepared statements left on
  return sql;
}

/** Owner connection. Only for sign-in and sessions; it bypasses row-level security. */
export const ownerSql = () => (onWorkers() ? connectOnWorkers() : (g.__sql ??= connect()));

/** Every read and write of business data goes through here: restricted role plus the signed-in person's id. */
export function asUser<T>(employeeId: string, run: (sql: postgres.TransactionSql) => Promise<T>) {
  return ownerSql().begin(async (sql) => {
    await sql`select set_config('app.employee_id', ${employeeId}, true)`;
    await sql`set local role id_cos_app`;
    return run(sql);
  }) as Promise<T>;
}
export type Tx = postgres.TransactionSql;
