// Loads the db/demo-*.sql files in order: fictional projects, all flagged is_demo.
import { readFileSync } from "node:fs";
import { sql } from "./env.ts";
const [{ n }] = await sql`select count(*)::int n from projects where is_demo`;
if (n) console.log("Demo data already present.");
else { await sql.unsafe(readFileSync("db/demo-data.sql", "utf8")); console.log("Seeded 9 demo projects."); }
await sql.unsafe(readFileSync("db/demo-costs.sql", "utf8")); // adds nothing if already there
await sql.unsafe(readFileSync("db/demo-design.sql", "utf8"));
await sql.unsafe(readFileSync("db/demo-approval.sql", "utf8"));
await sql.unsafe(readFileSync("db/demo-site.sql", "utf8"));
await sql.unsafe(readFileSync("db/demo-sales.sql", "utf8"));
await sql.unsafe(readFileSync("db/demo-finance.sql", "utf8"));
await sql.end();
