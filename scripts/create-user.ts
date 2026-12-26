// node scripts/create-user.ts "Full Name" email role     (role: admin, management, designer, project_manager ...)
// Creates the account, or resets its password if the email exists. Prints a one-time password.
import { randomBytes } from "node:crypto";
import { hashPassword } from "../lib/password.ts";
import { sql } from "./env.ts";
const [name, email, role = "designer"] = process.argv.slice(2);
if (!name || !email) { console.error('Use: npm run user:create -- "Full Name" email role'); process.exit(1); }
const password = process.env.INITIAL_PASSWORD ?? randomBytes(9).toString("base64url");
const [e] = await sql`insert into employees (full_name, email, role_code) values (${name}, ${email.toLowerCase()}, ${role})
  on conflict (email) do update set full_name = excluded.full_name returning id`;
await sql`insert into app_private.credentials (employee_id, password_hash) values (${e.id}, ${await hashPassword(password)})
  on conflict (employee_id) do update set password_hash = excluded.password_hash, must_change = true, failed_attempts = 0, locked_until = null`;
console.log(`${email}  one-time password: ${password}`);
await sql.end();
